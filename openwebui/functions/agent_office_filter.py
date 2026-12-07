"""
title: Agent Office 이상감지 이벤트
id: agent_office_filter
version: 1.0.0
requirements:
"""

import asyncio
import json
from datetime import datetime, timezone
from queue import Queue
from threading import Thread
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
def _send_events(queue):
    while True:
        url, event = queue.get()
        try:
            request = Request(url, json.dumps(event).encode(), {"Content-Type": "application/json"})
            with urlopen(request, timeout=0.5):
                pass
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


class Filter:
    class Valves(BaseModel):
        COLLECTOR_URL: str = "http://127.0.0.1:8790"
        ENABLE_OFFICE_EVENTS: bool = True

    def __init__(self):
        self.valves = self.Valves()

    def _step(self, metadata, step_type, status, label):
        if not self.valves.ENABLE_OFFICE_EVENTS or _EVENTS is None:
            return
        try:
            run_id, session = office_identity(metadata)
            event = {
                "schema_version": 1, "event_id": uuid4().hex, "session_id": session,
                "run_id": run_id, "agent_id": "agent_office_anomaly_analyst", "role": "analyst",
                "step_id": step_type, "step_type": step_type, "status": status, "label": label,
                "occurred_at": datetime.now(timezone.utc).isoformat(),
            }
            if step_type != "turn":
                event["parent_step_id"] = "turn"
            _EVENTS.put_nowait((self.valves.COLLECTOR_URL.rstrip("/") + "/events", event))
        except Exception:
            pass

    def _finish(self, metadata, status):
        state = metadata.get("agent_office_filter_state")
        if state is None or state.get("done"):
            return
        state["done"] = True
        if state.get("thinking") and not state.get("thinking_done"):
            self._step(metadata, "thinking", status, "의심 공정 분석")
        if state.get("answer") or status == "succeeded":
            if not state.get("answer"):
                self._step(metadata, "answer", "started", "공정 리포트 취합")
            self._step(metadata, "answer", status, "공정 리포트 취합")
        self._step(metadata, "turn", status, "답변 전달" if status == "succeeded" else "분석 종료")

    async def inlet(self, body, __metadata__=None):
        metadata = {} if __metadata__ is None else __metadata__
        office_identity(metadata)
        metadata["agent_office_filter_state"] = {}
        self._step(metadata, "turn", "started", "후공정 이상감지 이력 분석")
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
            self._step(metadata, "thinking", "running", "의심 공정 분석")
        if not state.get("answer") and delta.get("content"):
            if state.get("thinking"):
                state["thinking_done"] = True
                self._step(metadata, "thinking", "succeeded", "의심 공정 분석")
            state["answer"] = True
            self._step(metadata, "answer", "started", "공정 리포트 취합")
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
        self._finish(metadata, status)
        return body
