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

from .team import fallback_model, roster
from .studio_runtime import allowed_directory, workspace_state

router = APIRouter()
logger = logging.getLogger(__name__)
# Allow an in-flight create to return its server-assigned ID even after cancellation.
CONTROL_TIMEOUT = 30


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid")
    directory: Annotated[str, StringConstraints(max_length=4096)] | None = None
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16000)]


@dataclass
class Ask:
    question: str
    agent: str
    directory: str | None = None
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
        # Without a token anyone who can open the page may ask (trusted internal network).
        self.enabled = bool(self.url)
        self.token_required = bool(self.token)
        self.agent_override = os.getenv("AGENT_OFFICE_OPENCODE_AGENT")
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

    @property
    def agent(self):
        # A launcher-selected roster belongs to this server. Explicit remote settings
        # can coexist with an unrelated local team's generated files.
        if self.agent_override and not os.getenv("AGENT_OFFICE_TEAM_ROSTER"):
            return self.agent_override
        return roster().default_agent or self.agent_override or "office-analyst"

    def authorize(self, token):
        if not self.enabled:
            raise HTTPException(503, "Asking is disabled")
        if self.token_required and not secrets.compare_digest(self.token, (token or "").encode()):
            raise HTTPException(401, "Invalid ask token")

    def submit(self, question, directory=None):
        if directory is not None:
            directory = allowed_directory(directory)
        else:
            recent = workspace_state()["recent"]
            directory = recent[0] if recent else None
        job = Ask(question, self.agent, directory)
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
            label = "조사 위임" if event["tool_name"] in ("subagent", "task") else "자료 조사"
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
            payload = {"title": "Agent Office", "agent": job.agent}
            if job.directory:
                payload["location"] = {"directory": allowed_directory(job.directory)}
            created = await client.post("api/session", json=payload)
            created.raise_for_status()
            session_id = created.json()["data"]["id"]
            if not isinstance(session_id, str) or not session_id:
                raise ValueError("Invalid session ID")
        status = "error"
        try:
            if not job.stopped:
                self.sessions[session_id] = job
                job.events.put_nowait(("started", {"id": job.id, "session_id": session_id}))
                job.prompt = asyncio.create_task(self.answer(client, session_id, job.question))
                answer = await job.prompt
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
            if status != "completed" and not await self.cleanup(client, session_id, interrupt=True):
                status = "error"
            if not self.keep_sessions and not await self.cleanup(client, session_id, interrupt=False):
                status = "error"
        return status

    @staticmethod
    def path(session_id):
        return "api/session/" + quote(session_id, safe="")

    @staticmethod
    async def tree(client, root):
        sessions = [root]
        for session_id in sessions:
            params = {"parentID": session_id}
            while True:
                response = await client.get("api/session", params=params)
                response.raise_for_status()
                page = response.json()
                sessions.extend(child["id"] for child in page["data"])
                cursor = page["cursor"].get("next")
                if not page["data"] or not cursor:
                    break
                params = {"cursor": cursor}
        return sessions

    async def working_sessions(self, client, root):
        # An admitted subagent job can be waiting to start its session.
        jobs = await client.get("api/experimental/job", params={
            "sessionID": root, "descendants": "true", "kind": "subagent",
        })
        jobs.raise_for_status()
        working = {job["childSessionID"] for job in jobs.json()["data"]}
        # Snapshot active drains before walking the tree. A child remains active until
        # it has admitted its report and woken the parent, including nested reports.
        snapshot = await client.get("api/session/active")
        snapshot.raise_for_status()
        active = snapshot.json()["data"]
        if active:
            working.update(sid for sid in await self.tree(client, root) if sid in active)
        return working

    async def wait(self, client, session_id):
        result = await client.post("api/experimental/session/" + quote(session_id, safe="") + "/wait")
        result.raise_for_status()

    async def answer(self, client, session_id, question, *, allow_fallback=True):
        path = self.path(session_id)
        admitted = await client.post(path + "/prompt", json={"text": question})
        admitted.raise_for_status()
        if admitted.json()["data"]["sessionID"] != session_id:
            raise ValueError("Invalid prompt acknowledgement")
        await self.wait(client, session_id)
        while working := await self.working_sessions(client, session_id):
            for sid in working:
                await self.wait(client, sid)
            # A job may still be queued or its completion notice awaiting delivery.
            await asyncio.sleep(.1)

        info = await client.get(path)
        info.raise_for_status()
        if info.json()["data"].get("outcome") != "succeeded":
            alternate = fallback_model() if allow_fallback else None
            if alternate and await self.initial_model_failure(client, path):
                provider, model_id = alternate.split("/", 1)
                switched = await client.post(path + "/model", json={"model": {"providerID": provider, "id": model_id}})
                switched.raise_for_status()
                return await self.answer(client, session_id, question, allow_fallback=False)
            raise ValueError("OpenCode execution failed")
        response = await client.get(path + "/message", params={"type": "assistant", "order": "desc", "limit": 1})
        response.raise_for_status()
        messages = response.json()["data"]
        if not messages or messages[0]["type"] != "assistant" or messages[0].get("error"):
            raise ValueError("Missing OpenCode assistant answer")
        answer = "\n\n".join(part["text"] for part in messages[0]["content"] if part["type"] == "text")
        if not answer.strip():
            raise ValueError("Empty OpenCode answer")
        return answer

    @staticmethod
    async def initial_model_failure(client, path):
        # Retrying after an observed tool/assistant step could repeat external operations.
        response = await client.get(path + "/message", params={"type": "assistant", "order": "desc", "limit": 2})
        response.raise_for_status()
        rows = response.json()["data"]
        return (len(rows) == 1 and not rows[0].get("content")
                and (rows[0].get("error") or {}).get("status") in {404, 408, 429, 500, 502, 503, 504})

    async def cleanup(self, client, session_id, *, interrupt):
        try:
            async with asyncio.timeout(CONTROL_TIMEOUT):
                if not interrupt:
                    # v2 recursively cancels jobs and deletes descendant sessions.
                    response = await client.delete(self.path(session_id))
                    if response.status_code not in (204, 404):
                        raise ValueError("OpenCode did not confirm deletion")
                    return True

                pending = [session_id]
                if self.keep_sessions:
                    pending = list(reversed(await self.tree(client, session_id)))
                while pending:
                    for sid in pending:
                        response = await client.post(self.path(sid) + "/interrupt")
                        if response.status_code == 404:
                            continue
                        response.raise_for_status()
                        if type(response.json()["interrupted"]) is not bool:
                            raise ValueError("OpenCode did not confirm interruption")
                        if self.keep_sessions:
                            await self.wait(client, sid)
                    if not self.keep_sessions:
                        break
                    # A retained child's interrupt can wake its parent with a report.
                    pending = await self.working_sessions(client, session_id)
                    if pending:
                        await asyncio.sleep(.1)
                return True
        except (httpx.HTTPError, TimeoutError, ValueError, TypeError, KeyError):
            logger.warning("OpenCode cleanup failed for session %s", session_id)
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
    service = request.app.state.ask
    return {"enabled": service.enabled, "token_required": service.enabled and service.token_required}


@router.post("/ask")
async def ask(request: Request, body: Question, x_ask_token: Annotated[str | None, Header()] = None):
    service = request.app.state.ask
    service.authorize(x_ask_token)
    return AskResponse(service, service.submit(body.question, body.directory))


@router.post("/ask/{ask_id}/cancel")
async def cancel(ask_id: str, request: Request, x_ask_token: Annotated[str | None, Header()] = None):
    service = request.app.state.ask
    service.authorize(x_ask_token)
    if ask_id not in service.jobs:
        raise HTTPException(404, "Unknown ask request")
    service.stop(ask_id)
    return {"ok": True}
