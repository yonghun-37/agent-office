"""Best-effort metadata emission. Create one Emitter per server process."""

import json
from contextlib import contextmanager
from copy import copy
from datetime import datetime, timezone
from queue import Queue
from threading import Thread
from urllib.request import Request, urlopen
from uuid import NAMESPACE_URL, uuid4, uuid5


class Emitter:
    def __init__(self, events_url, session_id, agent_id, *, capacity=256, timeout=0.5):
        self._enabled = False
        try:
            self._url = events_url
            self._session_id = session_id
            self._agent_id = agent_id
            self._timeout = timeout
            self._queue = Queue(maxsize=max(1, capacity))
            Thread(target=self._send, name="agent-office-emitter", daemon=True).start()
            self._enabled = True
        except Exception:
            pass

    def step(
        self, run_id, step_type, status, *, tool_name=None, label=None,
        step_id=None, parent_step_id=None, tool_call_id=None,
        parent_run_id=None, target_zone=None, summary=None, role=None,
        tool_kind=None, artifact=None, stage=None,
    ):
        """Queue one event without waiting for queue space or network I/O."""
        if not self._enabled:
            return
        try:
            if step_id is None:
                identity = target_zone if step_type == "handoff" else tool_call_id or tool_name
                key = json.dumps([run_id, step_type, identity])
                step_id = uuid5(NAMESPACE_URL, key).hex
            event = {
                "schema_version": 1,
                "event_id": uuid4().hex,
                "session_id": self._session_id,
                "run_id": run_id,
                "step_id": step_id,
                "parent_step_id": parent_step_id,
                "agent_id": self._agent_id,
                "step_type": step_type,
                "status": status,
                "tool_name": tool_name,
                "tool_call_id": tool_call_id,
                "label": label,
                "occurred_at": datetime.now(timezone.utc).isoformat(),
            }
            event.update({key: value for key, value in (
                ("parent_run_id", parent_run_id), ("target_zone", target_zone),
                ("summary", summary), ("role", role),
                ("tool_kind", tool_kind), ("stage", stage),
            ) if value is not None})
            if isinstance(artifact, dict):
                try:
                    encoded = json.dumps(artifact, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
                    if len(encoded.encode("utf-8")) <= 2048:
                        event["artifact"] = json.loads(encoded)
                except (TypeError, ValueError):
                    pass
            self._queue.put_nowait(event)
        except Exception:
            pass

    @contextmanager
    def span(
        self, run_id, step_type, *, tool_name=None, label=None,
        step_id=None, parent_step_id=None, tool_call_id=None,
        parent_run_id=None, target_zone=None, summary=None, role=None,
        tool_kind=None, artifact=None, stage=None,
    ):
        """Emit a single step's lifecycle while preserving any caller exception."""
        try:
            step_id = step_id or uuid4().hex
        except Exception:
            pass
        fields = dict(step_id=step_id, parent_step_id=parent_step_id,
                      tool_name=tool_name, tool_call_id=tool_call_id, label=label,
                      parent_run_id=parent_run_id, target_zone=target_zone, summary=summary, role=role,
                      tool_kind=tool_kind, artifact=artifact, stage=stage)
        self.step(run_id, step_type, "started", **fields)
        try:
            yield step_id
        except BaseException:
            self.step(run_id, step_type, "failed", **fields)
            raise
        else:
            self.step(run_id, step_type, "succeeded", **fields)

    def handoff(self, run_id, target_zone, summary=None, *, artifact=None):
        """Queue a handoff to one process. Different targets get different step IDs."""
        evidence = {"artifact": artifact, "tool_kind": "handoff", "stage": 7} if artifact else {}
        self.step(run_id, "handoff", "succeeded", role="analyst",
                  target_zone=target_zone, summary=summary, label="공정 조사 요청",
                  **evidence)

    def child(self, parent_run_id, target_zone, *, run_id=None):
        """Bind an engineer run to this emitter's existing queue and worker."""
        scoped = copy(self)
        try:
            scoped._agent_id = f"eng-{target_zone}"
            run_id = run_id or uuid4().hex
        except Exception:
            scoped._enabled = False
        return ChildRun(scoped, run_id, parent_run_id, target_zone)

    def _send(self):
        while True:
            event = self._queue.get()
            try:
                request = Request(
                    self._url, data=json.dumps(event).encode(),
                    headers={"Content-Type": "application/json"}, method="POST",
                )
                with urlopen(request, timeout=self._timeout):
                    pass
            except Exception:
                # Telemetry cannot affect the application's work.
                pass


class ChildRun:
    def __init__(self, emitter, run_id, parent_run_id, target_zone):
        self.run_id = run_id
        self._emitter = emitter
        self._fields = {"role": "engineer", "parent_run_id": parent_run_id, "target_zone": target_zone}

    def step(self, step_type, status, **fields):
        self._emitter.step(self.run_id, step_type, status, **(fields | self._fields))

    def span(self, step_type, **fields):
        return self._emitter.span(self.run_id, step_type, **(fields | self._fields))

    def report(self, summary=None, *, confirmed=True, label=None, parent_step_id=None, artifact=None):
        self.step("report", "succeeded" if confirmed else "failed",
                  summary=summary, label=label, parent_step_id=parent_step_id, artifact=artifact)
