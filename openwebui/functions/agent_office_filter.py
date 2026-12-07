"""
title: Agent Office 이상감지 이벤트
id: agent_office_filter
version: 1.3.0
requirements:
"""

import asyncio
import json
import re
from contextlib import suppress
from datetime import date, datetime, timedelta, timezone
from fnmatch import fnmatchcase
from itertools import islice
from queue import Queue
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import NAMESPACE_URL, uuid4, uuid5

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
                    if error.code != 422 or not {"artifact", "stage", "tool_kind"}.intersection(event):
                        continue
                    issues = json.load(error).get("detail", [])
                if issues and all(
                    issue.get("type") == "extra_forbidden" and
                    issue.get("loc", [None])[-1] in {"artifact", "stage", "tool_kind"} for issue in issues
                ):
                    _send_event(url, {key: val for key, val in event.items()
                                      if key not in {"stage", "artifact", "tool_kind"}})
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


def public_verdict(content):
    if not isinstance(content, str):
        return {}
    # Open WebUI may store reasoning in collapsed details before the visible report.
    visible = re.sub(r"<details\b[^>]*>.*?</details>", "", content, flags=re.IGNORECASE | re.DOTALL)
    fields = {}
    for line in visible.splitlines():
        line = line.strip().lstrip("-# ").replace("**", "").replace("`", "")
        key, sep, value = line.partition(":")
        if sep and key.strip() in {"판정", "의심 공정", "근거 요약"}:
            fields.setdefault(key.strip(), " ".join(value.split()))
    title = fields.get("판정")
    if title not in {"이상 확인", "이상 없음", "데이터 이상"}:
        return {}
    items = [_redact(fields[key], limit) for key, limit in (("의심 공정", 65), ("근거 요약", 200)) if fields.get(key)]
    return {"artifact": {"kind": "verdict", "title": title, "items": items},
            "summary": " · ".join(items) or None}


_KINDS = {
    "catalog": ("catalog", "metadata"),
    "glossary": ("glossary", "term"),
    "rag": ("rag", "doc", "knowledge"),
    "structure": ("bom", "structure", "product"),
    "sql": ("sql", "clickhouse", "query"),
}


def _rules(value):
    try:
        rules = json.loads(value)
    except (TypeError, ValueError):
        return []
    return rules if isinstance(rules, list) else []


def _matches(pattern, names):
    if not isinstance(pattern, str) or not pattern:
        return False
    if pattern.startswith("re:"):
        try:
            return any(re.search(pattern[3:], name, re.I) for name in names)
        except re.error:
            return False
    return any(fnmatchcase(name.lower(), pattern.lower()) for name in names)


def _tool_names(metadata, name, source_id):
    tools = metadata.get("tools") or {}
    tool = tools.get(name, {}) if isinstance(tools, dict) else {}
    owner = tool.get("tool_id") or source_id
    if owner:
        server = owner.split("|", 1)[0].split(":")[-1]
    elif tool.get("type") == "mcp":
        # MCP aliases have a server prefix but no tool_id on 0.13.4.
        servers = (s[11:] for s in metadata.get("tool_ids") or [] if s.startswith("server:mcp:"))
        server = max((s for s in servers if name.startswith(s + "_")), key=len, default="")
    else:
        server = ""
    names = (name, server + ":" + name.removeprefix(server + "_")) if server else (name,)
    return owner, names


def _mapping(valves, names):
    for rule in _rules(valves.TOOL_KIND_MAP):
        kind = rule.get("tool_kind") if isinstance(rule, dict) else None
        if isinstance(kind, str) and kind.strip() and _matches(rule.get("pattern"), names):
            # Keep custom kinds local to the valve. v1 carries the original
            # tool_name so the scene can route it with a station name pattern.
            return kind if kind in _KINDS else None, str(rule.get("label") or names[0])[:120]
    # First consider the operation, then its server. Specific categories win over "query".
    for name in (names[0], *names[1:]):
        for kind, words in _KINDS.items():
            if any(word in name.lower() for word in words):
                return kind, names[0][:120]
    return None, names[0][:120]


_CREDENTIAL = re.compile(
    r"""(?ix)(?:[\w-]*[-_])?(?:authorization|api[-_]?key|token|secret(?:[-_]access[-_]key)?|password|passwd|cookie)"""
    r"""["']?\s*[:=]\s*"""
)
_TOKEN = re.compile(r"(?i)\b(?:Bearer\s+\S+|Basic\s+\S+|sk-[\w-]+|gh[pousr]_[\w]+|eyJ[\w-]+\.[\w-]+\.[\w-]+)")
_URL_CREDENTIALS = re.compile(r"(?i)([a-z][a-z0-9+.-]*://)[^\s/@]+:[^\s/@]+@")
_SQL = re.compile(r"(?i)\b(?:select|insert|update|delete|create|alter|drop|with|show|describe|grant|attach)\b")


def _redact(text, limit):
    # Redact before truncation so a truncated quoted value cannot leak its prefix.
    text = _URL_CREDENTIALS.sub(r"\1[redacted]@", _TOKEN.sub("[redacted]", text[:2048]))
    # Discard the tail after a sensitive key: quoted, escaped and nested values can span delimiters.
    match = _CREDENTIAL.search(text)
    if match:
        text = text[:match.end()] + "[redacted]"
    return " ".join(text.split())[:limit]


def _arguments(value):
    if isinstance(value, str) and len(value) <= 16384:
        try:
            value = json.loads(value)
        except (ValueError, RecursionError):
            return {}
    return value if isinstance(value, dict) else {}


def _artifact(kind, label, args, include_sql):
    artifact = {"kind": kind or "tool", "title": label[:100]}
    keys = [str(k)[:32] for k in islice(args, 6) if re.fullmatch(r"[\w.-]{1,32}", str(k))]
    if keys:
        artifact["items"] = ["인자 · " + ", ".join(keys)[:110]]
    if kind == "sql" and include_sql:
        for key in ("sql", "query", "statement"):
            val = args.get(key)
            if isinstance(val, str) and _SQL.search(val[:512]):
                # Strip comments and string literals, including an unfinished literal at the cap.
                val = re.sub(r"'(?:''|\\.|[^'\\])*(?:'|$)|/\*[\s\S]*?(?:\*/|$)|--[^\n]*|\#[^\n]*",
                             "?", val[:2048])
                artifact["sql"] = _redact(val, 250)
                break
    return artifact


def _result_texts(result):
    if isinstance(result, str):
        return [result]
    if isinstance(result, list):
        return [p["text"] for p in result if isinstance(p, dict) and isinstance(p.get("text"), str)
                and p.get("type") in ("text", "input_text", "output_text")]
    return []


def _result(result, explicit_status, preview):
    texts = _result_texts(result)
    first = texts[0] if texts else ""
    parsed = result if isinstance(result, dict) else _arguments(first)
    failed = (bool(parsed.get("error") or parsed.get("isError")) or parsed.get("ok") is False
              or parsed.get("success") is False or parsed.get("status") in ("failed", "error")
              or first.lstrip()[:32].lower().startswith(("error:", "http error!", "exception:", "traceback")))
    if explicit_status in ("failed", "cancelled", "canceled", "incomplete"):
        status = "cancelled" if explicit_status in ("cancelled", "canceled") else "failed"
    else:
        status = "failed" if failed else "succeeded"
    summary = f"결과 텍스트 {sum(map(len, texts))}자"
    if preview and first and not _SQL.search(first[:2048]) and "data:" not in first[:256].lower():
        summary += " · " + _redact(first, 120)
    return status, summary


class Filter:
    class Valves(BaseModel):
        COLLECTOR_URL: str = "http://127.0.0.1:8790"
        ENABLE_OFFICE_EVENTS: bool = True
        TOOL_KIND_MAP: str = "[]"
        RICH_TOOL_PATTERNS: str = "[]"
        INCLUDE_SQL_TEXT: bool = False
        INCLUDE_RESULT_PREVIEW: bool = False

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
            if step_type == "tool":
                event["event_id"] = uuid5(NAMESPACE_URL, event["step_id"] + "/" + status).hex
            if step_type != "turn":
                event["parent_step_id"] = "turn"
            _EVENTS.put_nowait((self.valves.COLLECTOR_URL.rstrip("/") + "/events", event))
        except Exception:
            pass

    @staticmethod
    def _has_rich_owner(metadata, name, owner):
        if owner != "agent_office_backend_anomaly_tools":
            return False
        entry = (metadata.get("tools") or {}).get(name, {})
        bound = getattr(entry.get("callable"), "__function__", None)
        valves = getattr(getattr(bound, "__self__", None), "valves", None)
        return getattr(valves, "ENABLE_OFFICE_EVENTS", True)

    def _call(self, metadata, call_id, name, args=None, *, source_id="", observed=False):
        state = metadata["agent_office_filter_state"]
        calls = state.setdefault("calls", {})
        if not isinstance(call_id, str) or not call_id or not isinstance(name, str) or not name.strip():
            return
        owner, names = _tool_names(metadata, name, source_id)
        if self._has_rich_owner(metadata, name, owner) or any(
            _matches(pattern, names) for pattern in _rules(self.valves.RICH_TOOL_PATTERNS)
        ):
            return
        args = _arguments(args)
        call = calls.get(call_id)
        if call:
            if args and not call["done"]:
                call["artifact"] = _artifact(call["kind"], call["label"], args, self.valves.INCLUDE_SQL_TEXT)
            return
        kind, label = _mapping(self.valves, names)
        # Use a separate step namespace from turn/answer and arbitrary provider call IDs.
        identity = uuid5(NAMESPACE_URL, json.dumps([office_identity(metadata), call_id]))
        fields = {"step_id": "tool-" + identity.hex, "tool_call_id": call_id[:128], "tool_name": name[:128]}
        if kind:
            fields["tool_kind"] = kind
        artifact = _artifact(kind, label, args, self.valves.INCLUDE_SQL_TEXT)
        calls[call_id] = {"kind": kind, "label": label, "fields": fields, "artifact": artifact, "done": False}
        self._step(metadata, "tool", "started", label, **fields, artifact=artifact,
                   summary="결과에서 호출을 확인" if observed else "모델이 도구 호출을 요청")

    def _result(self, metadata, call_id, result, explicit_status=None):
        call = metadata["agent_office_filter_state"].get("calls", {}).get(call_id)
        if call and not call["done"]:
            status, summary = _result(result, explicit_status, self.valves.INCLUDE_RESULT_PREVIEW)
            self._step(metadata, "tool", status, call["label"], **call["fields"],
                       artifact=call["artifact"], summary=summary)
            call["done"] = True

    def _messages(self, metadata, messages):
        # Only tool pairs in the current user turn; a follow-up request carries previous turns too.
        current = []
        for message in reversed(messages):
            if message.get("role") == "user":
                break
            current.append(message)
        for message in reversed(current):
            if message.get("role") == "assistant":
                for c in message.get("tool_calls") or []:
                    function = c.get("function") or {}
                    self._call(metadata, c.get("id"), function.get("name"), function.get("arguments"), observed=True)
            elif message.get("role") == "tool":
                self._result(metadata, message.get("tool_call_id"), message.get("content"))

    def _sources(self, metadata, sources):
        # Legacy runs the selector and tools BEFORE the request filter. A source is one invocation.
        results = (src for src in sources if isinstance(src, dict) and src.get("tool_result") is True)
        for index, src in enumerate(results):
            full = (src.get("source") or {}).get("name") or ""
            owner, _, name = full.rpartition("/")
            entries = src.get("metadata") or [{}]
            call_id = f"legacy-{index}-{name}"
            self._call(metadata, call_id, name, entries[0].get("parameters"), source_id=owner, observed=True)
            docs = src.get("document") or []
            self._result(metadata, call_id, docs[0] if docs else "")

    async def request(self, body, __metadata__=None):
        metadata = __metadata__ or {}
        state = metadata.get("agent_office_filter_state")
        if state is not None and not state.get("done") and self.valves.ENABLE_OFFICE_EVENTS:
            with suppress(KeyError, ValueError, TypeError, AttributeError, IndexError):
                self._sources(metadata, metadata.get("sources") or [])
                if state.get("requested") or state.get("calls"):
                    self._messages(metadata, body.get("messages") or [])
            state["requested"] = True
        return body

    def _stream_calls(self, metadata, event, choice):
        state = metadata["agent_office_filter_state"]
        # Resolve fragmented name/id by per-response index. Args are read from completed pairs.
        pending = state.setdefault("pending", {})
        tools = metadata.get("tools") or {}
        for delta in (choice.get("delta") or {}).get("tool_calls") or []:
            slot = pending.setdefault(delta.get("index", 0), {})
            if delta.get("id") and slot.get("id") != delta["id"]:
                slot.clear()
                slot["id"] = delta["id"]
            function = delta.get("function") or {}
            name = function.get("name")
            if name:
                prior = slot.get("name", "")
                slot["name"] = name if not prior or name.startswith(prior) or name in tools else prior + name
            fragment = function.get("arguments")
            if isinstance(fragment, str) and fragment:
                previous = slot.get("args", "")
                if len(previous) < 16384:
                    slot["args"] = previous + fragment[:16384 - len(previous)]
            if slot.get("name") in tools and not slot.get("announced"):
                self._call(metadata, slot.get("id"), slot["name"], slot.get("args"))
                slot["announced"] = bool(slot.get("id"))
        if choice.get("finish_reason"):
            for slot in pending.values():
                self._call(metadata, slot.get("id"), slot.get("name"), slot.get("args"))
            pending.clear()
        item = event.get("item") or {}
        if event.get("type") in ("response.output_item.added", "response.output_item.done") and item.get("type") == "function_call":
            self._call(metadata, item.get("call_id"), item.get("name"), item.get("arguments"))

    def _output(self, metadata, output):
        for item in output:
            if item.get("type") == "function_call":
                self._call(metadata, item.get("call_id"), item.get("name"), item.get("arguments"), observed=True)
        for item in output:
            if item.get("type") == "function_call_output":
                self._result(metadata, item.get("call_id"), item.get("output"), item.get("status"))

    def _finish(self, metadata, status, answer_text=""):
        state = metadata.get("agent_office_filter_state")
        if state is None or state.get("done"):
            return
        state["done"] = True
        if state.get("thinking") and not state.get("thinking_done"):
            self._step(metadata, "thinking", status, "질문 해석", stage=1)
        if status == "succeeded":
            self._start_answer(metadata, state)
        if state.get("answer"):
            verdict = public_verdict(answer_text) if status == "succeeded" else {}
            label = verdict.get("artifact", {}).get("title", "분석 결과 보고")
            self._step(metadata, "answer", status, label, stage=7, **verdict)
        if status == "succeeded":
            self._step(metadata, "turn", status, "답변 전달", stage=7)
        else:
            self._step(metadata, "turn", status, "분석 종료")

    def _start_answer(self, metadata, state):
        if state.get("answer"):
            return
        state["answer"] = True
        self._step(metadata, "thinking", "succeeded", "근거 검토", stage=6, step_id="verdict-review")
        self._step(metadata, "answer", "started", "근거표와 최종 판정 정리", stage=7)

    async def inlet(self, body, __metadata__=None):
        metadata = {} if __metadata__ is None else __metadata__
        office_identity(metadata)
        metadata["agent_office_filter_state"] = {}
        metadata["agent_office_day"] = requested_day(body.get("messages") or [])
        label = ("후공정 이상감지 이력 분석" if body.get("model") == "agent_office_anomaly_analyst"
                 else "사용자 질문 분석")
        self._step(metadata, "turn", "started", label, stage=1)
        task = asyncio.current_task()
        if task:
            def finish_interrupted(completed):
                if completed.cancelled():
                    self._finish(metadata, "cancelled")
                elif completed.exception() is not None:
                    self._finish(metadata, "failed")

            task.add_done_callback(finish_interrupted)
        return body

    async def stream(self, event, __metadata__=None, __body__=None):
        metadata = __metadata__ or {}
        state = metadata.get("agent_office_filter_state", {})
        if state.get("done") or not isinstance(event, dict):
            return event
        if event.get("error") or event.get("type") in {"error", "response.failed", "chat:message:error"}:
            self._finish(metadata, "failed")
            return event
        if event.get("type") == "chat:tasks:cancel":
            self._finish(metadata, "cancelled")
            return event
        choices = event.get("choices") or []
        choice = choices[0] if isinstance(choices, list) and choices and isinstance(choices[0], dict) else {}
        if "agent_office_filter_state" in metadata and self.valves.ENABLE_OFFICE_EVENTS:
            with suppress(KeyError, ValueError, TypeError, AttributeError, IndexError):
                if not state.get("requested") and __body__:
                    # On 0.6 the next provider round carries resolved tool pairs in __body__.
                    messages = __body__.get("messages") or []
                    if state.get("last_body") != id(__body__):
                        if state.get("calls"):
                            self._messages(metadata, messages)
                        state["last_body"] = id(__body__)
                self._sources(metadata, event.get("sources") or [])
                self._stream_calls(metadata, event, choice)
        delta = choice.get("delta") or {}
        if not isinstance(delta, dict):
            return event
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
            self._start_answer(metadata, state)
        return event

    async def outlet(self, body, __metadata__=None):
        metadata = __metadata__ or {}
        messages = body.get("messages") or []
        answer = messages[-1] if messages and messages[-1].get("role") == "assistant" else {}
        state = metadata.get("agent_office_filter_state")
        # Older clients call /chat/completed separately with fresh metadata.
        if state is None and body.get("id") and body.get("chat_id"):
            metadata.update(message_id=body["id"], chat_id=body["chat_id"])
            state = metadata.setdefault("agent_office_filter_state", {})
        if state is not None and not state.get("done") and self.valves.ENABLE_OFFICE_EVENTS:
            if not answer.get("id") or answer["id"] == metadata.get("message_id"):
                with suppress(KeyError, ValueError, TypeError, AttributeError, IndexError):
                    self._output(metadata, answer.get("output") or [])
                    self._sources(metadata, answer.get("sources") or metadata.get("sources") or [])
        if answer.get("finish_reason") in {"cancelled", "canceled"}:
            status = "cancelled"
        elif body.get("error") or answer.get("finish_reason") in {"content_filter", "tool_calls", "length"}:
            status = "failed"
        else:
            status = "succeeded" if answer.get("content") else "failed"
        self._finish(metadata, status, answer.get("content") or "")
        return body
