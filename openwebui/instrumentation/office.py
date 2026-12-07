"""Copy this whole file above the Tools class, or import it from a tool server."""

import asyncio
import inspect
import json
import os
from contextlib import contextmanager
from datetime import datetime, timezone
from functools import wraps
from queue import Queue
from threading import Thread
from time import monotonic
from urllib.request import Request, urlopen
from uuid import uuid4


# Set the same collector base URL as the Filter, or supply a full ingestion URL.
_office_base_url = os.environ.get("AGENT_OFFICE_COLLECTOR_URL", "").rstrip("/")
OFFICE_EVENTS_URL = os.environ.get("AGENT_OFFICE_URL") or (
    _office_base_url + "/events" if _office_base_url else ""
)


def _office_sender(events, url):
    while True:
        payload = events.get()
        try:
            request = Request(url, payload, {"Content-Type": "application/json"})
            with urlopen(request, timeout=0.5):
                pass
        except Exception:
            pass


def _office_queue(url):
    if url:
        try:
            events = Queue(maxsize=256)
            Thread(target=_office_sender, args=(events, url), daemon=True).start()
            return events
        except Exception:
            pass
    return None


_OFFICE_EVENTS = _office_queue(OFFICE_EVENTS_URL)
_OFFICE_KINDS = ("glossary", "catalog", "sql", "rag", "structure", "handoff")


def _office_emit(metadata, step_id, name, kind, label, status, elapsed_ms=None, public=None):
    if _OFFICE_EVENTS is None or not metadata:
        return
    try:
        # Reuse the request identity assigned by the Filter, including its local fallback.
        message = metadata.get("message_id") or metadata.get("agent_office_message_id")
        if not message:
            return
        run = "LOT-" + str(message).replace("-", "")[:8].upper()
        event = {
            "schema_version": 1, "event_id": uuid4().hex, "run_id": run,
            "session_id": str(metadata.get("chat_id") or run)[:128],
            "agent_id": "agent_office_anomaly_analyst", "role": "analyst",
            "step_id": step_id, "tool_call_id": step_id, "parent_step_id": "turn",
            "step_type": "tool", "status": status, "tool_name": name, "label": label,
            "occurred_at": datetime.now(timezone.utc).isoformat(),
        }
        if kind:
            event["tool_kind"] = kind
        if elapsed_ms is not None:
            # Only accept explicit public counters. No output/argument serialization.
            artifact = {"kind": kind or "tool", "title": label, "metrics": {"ms": elapsed_ms}}
            for metric in ("rows", "rows_scanned"):
                value = public.get(metric)
                if type(value) is int and 0 <= value < 2**63:
                    artifact["metrics"][metric] = value
            event["artifact"] = artifact
        _OFFICE_EVENTS.put_nowait(json.dumps(event, allow_nan=False).encode())
    except Exception:
        pass


@contextmanager
def office_step(__metadata__, name, *, tool_kind=None, label=None):
    """Measure one call. Optionally set rows, rows_scanned or failed on the yielded dict."""
    public = {}
    step_id = uuid4().hex
    name = (name.strip()[:128] if isinstance(name, str) else "") or "tool"
    title = (label.strip()[:160] if isinstance(label, str) else "") or name
    if not isinstance(tool_kind, str) or tool_kind not in _OFFICE_KINDS:
        tool_kind = None
    start = monotonic()
    _office_emit(__metadata__, step_id, name, tool_kind, title, "started")
    status = "succeeded"
    try:
        yield public
    except asyncio.CancelledError:
        status = "cancelled"
        raise
    except BaseException:
        status = "failed"
        raise
    finally:
        if status == "succeeded" and public.get("failed") is True:
            status = "failed"
        _office_emit(__metadata__, step_id, name, tool_kind, title, status,
                     round((monotonic() - start) * 1000, 2), public)


def _office_wrap(function, span_for):
    if inspect.iscoroutinefunction(function):
        @wraps(function)
        async def wrapped(*args, **kwargs):
            with span_for(args, kwargs) as public:
                result = await function(*args, **kwargs)
                if isinstance(result, dict) and result.get("error"):
                    public["failed"] = True
                return result
    else:
        @wraps(function)
        def wrapped(*args, **kwargs):
            with span_for(args, kwargs) as public:
                result = function(*args, **kwargs)
                if isinstance(result, dict) and result.get("error"):
                    public["failed"] = True
                return result
    return wrapped


def office_tool(*, kind=None, label=None, name=None):
    """Decorate an async or sync Workspace method accepting Open WebUI's __metadata__."""
    def decorate(function):
        sig = inspect.signature(function)

        def span_for(args, kwargs):
            metadata = sig.bind_partial(*args, **kwargs).arguments.get("__metadata__")
            return office_step(metadata, name or function.__name__, tool_kind=kind, label=label)

        return _office_wrap(function, span_for)
    return decorate
