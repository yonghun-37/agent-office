"""Run a real Open WebUI chat and verify one Agent Office lot on the collector SSE."""

import argparse
import json
import socket
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, nullcontext
from http.client import HTTPConnection, HTTPException, HTTPSConnection
from queue import Empty, Queue
from threading import Thread
from urllib.parse import urlsplit
from uuid import uuid4

from provision import Api, DEFAULT_COLLECTOR, MODEL_ID, TOOL_ID, plugin_paths, require_managed, webui_settings

QUESTION = "오늘 이상감지 이력 분석해줘"
ANALYST_TOOLS = {"fdc_alarm_history", "spc_ooc_query", "mes_lot_history", "handoff_to_engineer"}
ENGINEER_TOOLS = {"equipment_log", "recipe_diff", "spc_chart"}


def sse(response):
    event = None
    for raw in response:
        line = raw.decode(errors="replace").rstrip("\r\n")
        if line.startswith("event:"):
            event = line[6:].strip()
        elif line.startswith("data:"):
            data = line[5:].strip()
            if data == "[DONE]":
                return
            yield event, json.loads(data)
        elif not line:
            event = None


@contextmanager
def collector_events(base_url):
    url = urlsplit(base_url.rstrip("/"))
    if url.scheme not in {"http", "https"} or not url.hostname:
        raise RuntimeError("수집기 URL은 http 또는 https 주소를 사용하세요.")
    client = HTTPSConnection if url.scheme == "https" else HTTPConnection
    connection = client(url.hostname, url.port, timeout=30)
    try:
        connection.request("GET", url.path + "/stream")
        response = connection.getresponse()
        if response.status != 200:
            raise RuntimeError(f"수집기 SSE 연결 실패 (HTTP {response.status})")
    except (OSError, HTTPException):
        connection.close()
        raise RuntimeError("수집기 SSE에 연결할 수 없습니다.") from None
    except RuntimeError:
        connection.close()
        raise
    events = Queue()

    def read():
        with response:
            try:
                for kind, frame in sse(response):
                    if kind == "delta" and not frame.get("replay"):
                        events.put(frame["event"])
            except (OSError, HTTPException, ValueError):
                pass

    reader = Thread(target=read, daemon=True)
    reader.start()
    try:
        yield events
    finally:
        # Interrupt the socket before joining. Only the reader closes its buffered response.
        if connection.sock is not None:
            try:
                connection.sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
        reader.join(timeout=1)
        connection.close()


@contextmanager
def temporary_collector(api, base_url):
    paths = plugin_paths()
    for plugin_path in paths:
        require_managed(api.json(plugin_path), plugin_path.rsplit("/", 1)[-1])
    restore = []
    try:
        for plugin_path in paths:
            path = plugin_path + "/valves"
            original = api.json(path) or {}
            restore.append((path, original))
            api.json(path + "/update", original | {"COLLECTOR_URL": base_url})
        yield
    finally:
        failures = []
        for path, original in reversed(restore):
            try:
                api.json(path + "/update", original)
            except RuntimeError:
                failures.append(path)
        if failures:
            raise RuntimeError("COLLECTOR_URL 복원 실패 · " + ", ".join(failures))


def _assistant_text(message):
    if message.get("output"):
        # Only visible assistant text. Reasoning and tool output are separate items.
        output = message["output"]
        last_tool = next((index for index in range(len(output) - 1, -1, -1)
                          if output[index].get("type") == "function_call_output"), -1)
        if last_tool < 0 and not message.get("done"):
            return ""
        return "".join(
            part.get("text", "")
            for item in output[last_tool + 1:] if item.get("type") == "message" and item.get("role") == "assistant"
            for part in item.get("content", []) if part.get("type") == "output_text"
        )
    return message.get("content") or ""


def _print_delta(previous, current):
    if current.startswith(previous):
        print(current[len(previous):], end="", flush=True)
        return current
    return previous


def _request_completion(api, payload, deltas):
    with api.open("/api/chat/completions", payload, timeout=220) as response:
        if response.headers.get_content_type() == "text/event-stream":
            result = ""
            for _, frame in sse(response):
                if frame.get("error"):
                    raise RuntimeError("Open WebUI 응답 스트림 오류")
                choices = frame.get("choices") or []
                if choices:
                    delta = (choices[0].get("delta") or {}).get("content") or ""
                    if delta:
                        result += delta
                        deltas.put(result)
            return result
        if response.status != 204:
            raw = response.read()
            if raw:
                result = json.loads(raw)
                if isinstance(result, dict) and result.get("error"):
                    raise RuntimeError("Open WebUI 완료 요청 실패")
        return ""


def run_chat(api, chat_id, message_id):
    user_message = {
        "id": str(uuid4()), "role": "user", "content": QUESTION, "parentId": None, "models": [MODEL_ID],
    }
    payload = {
        "model": MODEL_ID, "messages": [{"role": "user", "content": QUESTION}], "stream": True,
        "chat_id": chat_id, "id": message_id, "user_message": user_message,
        "tool_ids": [TOOL_ID], "params": {"function_calling": "native", "tool_approval_mode": "full"},
    }
    # Native turns with chat_id/id can publish through the chat emitter instead of HTTP SSE.
    # The chat GET overlays live output when response-stream storage is configured.
    printed = ""
    deltas = Queue()
    deadline = time.monotonic() + 225
    with ThreadPoolExecutor(max_workers=1) as pool:
        completion = pool.submit(_request_completion, api, payload, deltas)
        while time.monotonic() < deadline:
            while not deltas.empty():
                printed = _print_delta(printed, deltas.get_nowait())
            streamed = completion.result() if completion.done() else ""
            chat = api.json(f"/api/v1/chats/{chat_id}")["chat"]
            message = chat.get("history", {}).get("messages", {}).get(message_id, {})
            if message.get("error"):
                raise RuntimeError("Open WebUI가 채팅에 모델 오류를 기록했습니다.")
            text = _assistant_text(message) or streamed
            if text:
                printed = _print_delta(printed, text)
            if message.get("done") and completion.done():
                if not text:
                    raise RuntimeError("Open WebUI가 최종 답변을 반환하지 않았습니다.")
                if text != printed:
                    print("\n" + text, end="", flush=True)
                print()
                return
            time.sleep(0.4)
    raise RuntimeError("Open WebUI 응답을 기다리는 중 제한 시간을 초과했습니다.")


def verify_events(events, run_id, chat_id):
    observed = []
    parent_terminal = False
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        try:
            event = events.get(timeout=0.4)
        except Empty:
            if parent_terminal:
                break
            continue
        if event["session_id"] != chat_id or (
            event["run_id"] != run_id and event.get("parent_run_id") != run_id
        ):
            continue
        observed.append(event)
        if event["run_id"] == run_id and event["step_type"] == "turn" and event["status"] == "succeeded":
            parent_terminal = True

    def require(condition, description):
        if not condition:
            raise RuntimeError(f"{run_id} SSE 검증 실패 · {description}")

    parent = [event for event in observed if event["run_id"] == run_id and event["role"] == "analyst"]
    for step in ("turn", "answer"):
        require({"started", "succeeded"} <= {e["status"] for e in parent if e["step_type"] == step}, step)
    for name in sorted(ANALYST_TOOLS):
        require({"started", "succeeded"} <= {
            e["status"] for e in parent if e["step_type"] == "tool" and e["tool_name"] == name
        }, name)
    zones = {e["target_zone"] for e in parent if e["step_type"] == "handoff" and e["status"] == "succeeded"}
    require(1 <= len(zones) <= 2, "공정 인계 1~2건")
    reports = [e for e in observed if e["role"] == "engineer" and e["step_type"] == "report"]
    require({e["target_zone"] for e in reports} == zones, "인계 공정별 리포트")
    require(any(e["status"] == "succeeded" for e in reports), "이상 확인 리포트")
    for report in reports:
        child = [e for e in observed if e["run_id"] == report["run_id"]]
        require(report["summary"] and report["status"] in {"succeeded", "failed"}, "공개 리포트")
        require(any(e["step_type"] == "tool" and e["tool_name"] in ENGINEER_TOOLS and e["status"] == "succeeded"
                    for e in child), "엔지니어 도구 조회")
        require(any(e["step_type"] == "turn" and e["status"] == "succeeded" for e in child), "엔지니어 조사 완료")
    print(f"{run_id} SSE 확인 · 이벤트 {len(observed)}건, 공정 리포트 {len(reports)}건")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--collector-url", default=DEFAULT_COLLECTOR)
    parser.add_argument("--temporary-collector", action="store_true",
                        help="Temporarily point the Agent Office Tool and Filter at --collector-url.")
    args = parser.parse_args()
    url, key = webui_settings()
    if not key:
        print("Open WebUI E2E에는 OPENWEBUI_API_KEY가 필요합니다.", file=sys.stderr)
        return 1
    api = Api(url, key)
    try:
        with collector_events(args.collector_url) as events:
            context = temporary_collector(api, args.collector_url) if args.temporary_collector else nullcontext()
            with context:
                chat = api.json("/api/v1/chats/new", {"chat": {
                    "title": "Agent Office E2E", "models": [MODEL_ID],
                    "history": {"messages": {}, "currentId": None},
                }})
                chat_id, message_id = chat["id"], str(uuid4())
                run_id = "LOT-" + message_id[:8].upper()
                print(f"{run_id} · {QUESTION}", flush=True)
                run_chat(api, chat_id, message_id)
                verify_events(events, run_id, chat_id)
    except (RuntimeError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
