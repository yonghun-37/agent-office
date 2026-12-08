"""Private, per-request OpenCode sessions. Office events stay on the plugin's public stream."""

import asyncio
import json
import logging
import math
import os
import secrets
from collections import deque
from dataclasses import dataclass, field
from typing import Annotated
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Header, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, StringConstraints

router = APIRouter()
logger = logging.getLogger(__name__)
# Allow an in-flight create to return its server-assigned ID even after cancellation.
CONTROL_TIMEOUT = 30


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16000)]


@dataclass
class Ask:
    question: str
    id: str = field(default_factory=lambda: secrets.token_urlsafe(24))
    events: asyncio.Queue = field(default_factory=asyncio.Queue)
    reported: set[str] = field(default_factory=set)
    position: int | None = None
    stopped: str | None = None
    prompt: asyncio.Task | None = None
    deadline: asyncio.TimerHandle | None = None


class AskService:
    """Queue mutations have no await points and run on the collector's single event loop."""

    def __init__(self):
        self.url = os.getenv("AGENT_OFFICE_OPENCODE_URL", "").strip().rstrip("/")
        self.token = os.getenv("AGENT_OFFICE_ASK_TOKEN", "").encode()
        self.enabled = bool(self.url and self.token)
        self.agent = os.getenv("AGENT_OFFICE_OPENCODE_AGENT") or "office-analyst"
        self.concurrency = int(os.getenv("AGENT_OFFICE_ASK_CONCURRENCY") or 1)
        self.timeout = float(os.getenv("AGENT_OFFICE_ASK_TIMEOUT") or 600)
        if self.concurrency < 1 or not math.isfinite(self.timeout) or self.timeout <= 0:
            raise ValueError("Ask concurrency and timeout must be positive")
        self.keep_sessions = os.getenv("AGENT_OFFICE_ASK_KEEP_SESSIONS") == "1"
        credentials = os.getenv("AGENT_OFFICE_OPENCODE_AUTH", "")
        if credentials and ":" not in credentials:
            raise ValueError("AGENT_OFFICE_OPENCODE_AUTH requires username:password")
        self.auth = tuple(credentials.split(":", 1)) if credentials else None
        self.jobs = {}
        self.waiting = deque()
        self.active = {}
        self.sessions = {}

    def authorize(self, token):
        if not self.enabled:
            raise HTTPException(503, "Asking is disabled")
        if not secrets.compare_digest(self.token, (token or "").encode()):
            raise HTTPException(401, "Invalid ask token")

    def submit(self, question):
        job = Ask(question)
        self.jobs[job.id] = job
        job.deadline = asyncio.get_running_loop().call_later(self.timeout, self.stop, job.id, "timeout")
        if len(self.active) < self.concurrency:
            job.events.put_nowait(("queued", {"id": job.id, "position": 0}))
            self.start(job)
        else:
            self.waiting.append(job)
            self.positions()
        return job

    def positions(self):
        for position, job in enumerate(self.waiting, start=1):
            if job.position != position:
                job.position = position
                job.events.put_nowait(("queued", {"id": job.id, "position": position}))

    def progress(self, event):
        job = self.sessions.get(event["session_id"])
        if not job or job.stopped or event["agent_id"] != "opencode":
            return
        step = event["step_type"]
        if step == "tool":
            label = "조사 위임" if event["tool_name"] == "task" else "자료 조사"
        elif step == "thinking":
            label = "근거 검토" if event["stage"] == 6 else "질문 해석"
        elif step == "answer":
            label = "답변 정리"
        else:
            return
        if label not in job.reported:
            job.reported.add(label)
            job.events.put_nowait(("progress", {"label": label}))

    def start(self, job):
        self.active[job.id] = asyncio.create_task(self.run(job))

    def stop(self, ask_id, status="cancelled"):
        job = self.jobs.get(ask_id)
        if job is None or job.stopped:
            return
        job.stopped = status
        if ask_id not in self.active:
            self.waiting.remove(job)
            self.finish(job, status)
            self.positions()
        elif job.prompt is not None:
            job.prompt.cancel()

    def finish(self, job, status):
        job.deadline.cancel()
        del self.jobs[job.id]
        job.events.put_nowait(("done", {"status": status}))

    async def shutdown(self):
        for job in list(self.waiting):
            self.stop(job.id)
        for ask_id in self.active:
            self.stop(ask_id)
        await asyncio.gather(*self.active.values())

    async def run(self, job):
        status = "error"
        try:
            async with httpx.AsyncClient(base_url=self.url + "/", auth=self.auth, trust_env=False,
                                         timeout=httpx.Timeout(None, connect=CONTROL_TIMEOUT)) as client:
                if not job.stopped:
                    status = await self.session(client, job)
                else:
                    status = job.stopped
        except (httpx.HTTPError, TimeoutError, ValueError, KeyError, TypeError, AttributeError):
            logger.warning("OpenCode ask failed before session completion")
        finally:
            self.finish(job, status)
            del self.active[job.id]
            if self.waiting:
                self.start(self.waiting.popleft())
                self.positions()

    async def session(self, client, job):
        async with asyncio.timeout(CONTROL_TIMEOUT):
            created = await client.post("session", json={"title": "Agent Office"})
            created.raise_for_status()
            session_id = created.json()["id"]
            if not isinstance(session_id, str) or not session_id:
                raise ValueError("Invalid session ID")
        path = "session/" + quote(session_id, safe="")
        status = "error"
        try:
            if not job.stopped:
                self.sessions[session_id] = job
                job.events.put_nowait(("started", {"id": job.id, "session_id": session_id}))
                job.prompt = asyncio.create_task(client.post(path + "/message", json={
                    "agent": self.agent, "parts": [{"type": "text", "text": job.question}],
                }))
                result = await job.prompt
                result.raise_for_status()
                message = result.json()
                if message["info"].get("error") or message["info"].get("role") != "assistant":
                    raise ValueError("OpenCode assistant error")
                answer = "\n\n".join(part["text"] for part in message["parts"]
                                      if part["type"] == "text" and not part.get("ignored") and not part.get("synthetic"))
                if not answer.strip():
                    raise ValueError("Empty OpenCode answer")
                if not job.stopped:
                    job.events.put_nowait(("answer", {"text": answer}))
                    status = "completed"
        except asyncio.CancelledError:
            if not job.stopped:
                raise
        except (httpx.HTTPError, ValueError, TypeError, AttributeError, KeyError):
            logger.warning("OpenCode prompt failed for session %s", session_id)
        finally:
            self.sessions.pop(session_id, None)
            job.prompt = None
            job.deadline.cancel()
            status = job.stopped or status
            if status != "completed":
                if not await self.cleanup(client, "POST", path + "/abort"):
                    status = "error"
            if not self.keep_sessions:
                if not await self.cleanup(client, "DELETE", path):
                    status = "error"
        return status

    @staticmethod
    async def cleanup(client, method, path):
        try:
            async with asyncio.timeout(CONTROL_TIMEOUT):
                result = await client.request(method, path)
                if result.status_code == 404:
                    return True
                result.raise_for_status()
                if result.json() is not True:
                    raise ValueError("OpenCode did not confirm cleanup")
                return True
        except (httpx.HTTPError, TimeoutError, ValueError):
            logger.warning("OpenCode cleanup failed for %s %s", method, path)
            return False


class AskResponse(StreamingResponse):
    def __init__(self, service, job):
        self.service = service
        self.job = job
        super().__init__(self.events(), media_type="text/event-stream", headers={
            "Cache-Control": "no-store", "X-Accel-Buffering": "no",
        })

    async def events(self):
        while True:
            try:
                kind, payload = await asyncio.wait_for(self.job.events.get(), 10)
            except TimeoutError:
                yield ": ping\n\n"
                continue
            yield f"event: {kind}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"
            if kind == "done":
                return

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            # Runs even if the connection closes before the first frame is sent.
            self.service.stop(self.job.id)


@router.get("/ask/config")
async def config(request: Request):
    return {"enabled": request.app.state.ask.enabled}


@router.post("/ask")
async def ask(request: Request, body: Question, x_ask_token: Annotated[str | None, Header()] = None):
    service = request.app.state.ask
    service.authorize(x_ask_token)
    return AskResponse(service, service.submit(body.question))


@router.post("/ask/{ask_id}/cancel")
async def cancel(ask_id: str, request: Request, x_ask_token: Annotated[str | None, Header()] = None):
    service = request.app.state.ask
    service.authorize(x_ask_token)
    if ask_id not in service.jobs:
        raise HTTPException(404, "Unknown ask request")
    service.stop(ask_id)
    return {"ok": True}
