"""
title: Agent Office 이상감지 이벤트
id: agent_office_filter
version: 1.1.0
requirements:
"""

import asyncio
import json
import re
from datetime import date, datetime, timedelta, timezone
from queue import Queue
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from pydantic import BaseModel


def office_identity(metadata):
    # Filter and Tool are installed as separate standalone modules.
    message_id = metadata.get("message_id")
    if not message_id:
        message_id = metadata.setdefault("agent_office_message_id", uuid4().hex)
    run_id = "LOT-" + str(message_id).replace("-", "")[:8].upper()
    return run_id, str(metadata.get("chat_id") or run_id)[:128]


# Minimal bounded, best-effort transport adapted from poc/sdk/emitter.py.
def _send_event(url, event):
    request = Request(url, json.dumps(event).encode(), {"Content-Type": "application/json"})
    with urlopen(request, timeout=0.5):
        pass


def _send_events(queue):
    while True:
        url, event = queue.get()
        try:
            try:
                _send_event(url, event)
            except HTTPError as error:
                with error:
                    if error.code != 422 or not {"artifact", "stage"}.intersection(event):
                        continue
                    issues = json.load(error).get("detail", [])
                if issues and all(
                    issue.get("type") == "extra_forbidden" and
                    issue.get("loc", [None])[-1] in {"artifact", "stage"} for issue in issues
                ):
                    _send_event(url, {key: val for key, val in event.items()
                                      if key not in {"stage", "artifact"}})
        except Exception:
            pass


def _event_queue():
    try:
        queue = Queue(maxsize=256)
        Thread(target=_send_events, args=(queue,), daemon=True).start()
        return queue
    except Exception:
        return None


_EVENTS = _event_queue()


def requested_day(messages):
    for message in reversed(messages):
        if message.get("role") != "user":
            continue
        content = message.get("content")
        if isinstance(content, list):
            content = " ".join(part.get("text", "") for part in content if part.get("type") == "text")
        candidates = re.findall(r"(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)", content or "")
        for candidate in candidates:
            try:
                return date.fromisoformat(candidate).isoformat()
            except ValueError:
                pass
        break
    return datetime.now(timezone(timedelta(hours=9))).date().isoformat()


class Filter:
    class Valves(BaseModel):
        COLLECTOR_URL: str = "http://127.0.0.1:8790"
        ENABLE_OFFICE_EVENTS: bool = True

    def __init__(self):
        self.valves = self.Valves()

    def _step(self, metadata, step_type, status, label, **fields):
        if not self.valves.ENABLE_OFFICE_EVENTS or _EVENTS is None:
            return
        try:
            run_id, session = office_identity(metadata)
            event = {
                "schema_version": 1, "event_id": uuid4().hex, "session_id": session,
                "run_id": run_id, "agent_id": "agent_office_anomaly_analyst", "role": "analyst",
                "step_id": step_type, "step_type": step_type, "status": status, "label": label,
                "occurred_at": datetime.now(timezone.utc).isoformat(), **fields,
            }
            if step_type != "turn":
                event["parent_step_id"] = "turn"
            _EVENTS.put_nowait((self.valves.COLLECTOR_URL.rstrip("/") + "/events", event))
        except Exception:
            pass

    def _finish(self, metadata, status, answer_text=""):
        state = metadata.get("agent_office_filter_state")
        if state is None or state.get("done"):
            return
        state["done"] = True
        if state.get("thinking") and not state.get("thinking_done"):
            self._step(metadata, "thinking", status, "질문 해석", stage=1)
        evidence = metadata.get("agent_office_stale_upstream")
        data_issue = status == "succeeded" and evidence and "데이터 이상" in answer_text
        if data_issue:
            self._step(metadata, "thinking", "succeeded", "상류 데이터 신선도 판정", stage=6,
                       step_id="data-verdict")
        if state.get("answer") or status == "succeeded":
            if not state.get("answer"):
                self._step(metadata, "answer", "started", "분석 리포트 취합", stage=8)
            verdict = {"artifact": {"kind": "verdict", "title": "데이터 이상", "items": [evidence]}} if data_issue else {}
            self._step(metadata, "answer", status, "분석 리포트 취합", stage=8, **verdict)
        if status == "succeeded":
            self._step(metadata, "turn", status, "답변 전달", stage=8)
        else:
            self._step(metadata, "turn", status, "분석 종료")

    async def inlet(self, body, __metadata__=None):
        metadata = {} if __metadata__ is None else __metadata__
        office_identity(metadata)
        metadata["agent_office_filter_state"] = {}
        metadata["agent_office_day"] = requested_day(body.get("messages") or [])
        metadata.pop("agent_office_stale_upstream", None)
        self._step(metadata, "turn", "started", "후공정 이상감지 이력 분석", stage=1)
        task = asyncio.current_task()
        if task:
            def finish_interrupted(completed):
                if completed.cancelled():
                    self._finish(metadata, "cancelled")
                elif completed.exception() is not None:
                    self._finish(metadata, "failed")

            task.add_done_callback(finish_interrupted)
        return body

    async def stream(self, event, __metadata__=None):
        metadata = __metadata__ or {}
        state = metadata.get("agent_office_filter_state", {})
        if state.get("done"):
            return event
        if event.get("error") or event.get("type") in {"error", "response.failed", "chat:message:error"}:
            self._finish(metadata, "failed")
            return event
        if event.get("type") == "chat:tasks:cancel":
            self._finish(metadata, "cancelled")
            return event
        choices = event.get("choices") or []
        choice = choices[0] if choices else {}
        delta = choice.get("delta") or {}
        if choice.get("finish_reason") == "content_filter":
            self._finish(metadata, "failed")
            return event
        if not state.get("thinking") and any(delta.get(key) for key in (
            "reasoning_content", "reasoning", "thinking", "reasoning_details",
        )):
            state["thinking"] = True
            self._step(metadata, "thinking", "running", "질문 해석", stage=1)
        if not state.get("answer") and delta.get("content"):
            if state.get("thinking"):
                state["thinking_done"] = True
                self._step(metadata, "thinking", "succeeded", "질문 해석", stage=1)
            state["answer"] = True
            self._step(metadata, "answer", "started", "분석 리포트 취합", stage=8)
        return event

    async def outlet(self, body, __metadata__=None):
        metadata = __metadata__ or {}
        messages = body.get("messages") or []
        answer = messages[-1] if messages and messages[-1].get("role") == "assistant" else {}
        if answer.get("finish_reason") in {"cancelled", "canceled"}:
            status = "cancelled"
        elif body.get("error") or answer.get("finish_reason") in {"content_filter", "tool_calls", "length"}:
            status = "failed"
        else:
            status = "succeeded" if answer.get("content") else "failed"
        self._finish(metadata, status, answer.get("content") or "")
        return body
