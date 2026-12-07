"""Best-effort metadata emission. Create one Emitter per server process."""

import json
from contextlib import contextmanager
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
    ):
        """Queue one event without waiting for queue space or network I/O."""
        if not self._enabled:
            return
        try:
            if step_id is None:
                key = json.dumps([run_id, step_type, tool_call_id or tool_name])
                step_id = uuid5(NAMESPACE_URL, key).hex
            self._queue.put_nowait({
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
            })
        except Exception:
            pass

    @contextmanager
    def span(
        self, run_id, step_type, *, tool_name=None, label=None,
        step_id=None, parent_step_id=None, tool_call_id=None,
    ):
        """Emit a single step's lifecycle while preserving any caller exception."""
        try:
            step_id = step_id or uuid4().hex
        except Exception:
            pass
        fields = dict(step_id=step_id, parent_step_id=parent_step_id,
                      tool_name=tool_name, tool_call_id=tool_call_id, label=label)
        self.step(run_id, step_type, "started", **fields)
        try:
            yield step_id
        except BaseException:
            self.step(run_id, step_type, "failed", **fields)
            raise
        else:
            self.step(run_id, step_type, "succeeded", **fields)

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
