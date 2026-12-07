"""Local v0.13.4 fixture. Run from the repository root with poc/.venv/bin/python."""

import argparse
from contextlib import ExitStack, contextmanager
import json
from pathlib import Path
from queue import Queue
import subprocess
import sys
import time
from urllib.request import Request, urlopen
from uuid import uuid4

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(ROOT))
from openwebui.e2e import _request_completion, collector_events, temporary_collector
from openwebui.provision import Api, FILTER_ID, MARKER, MODEL_ID, TOOL_ID, plugin_paths, provision_filter, require_managed, update_valves, webui_settings

TEST = "agent_office_kit_test"
TRACE = "agent_office_kit_trace"
OPENAPI = "agent_office_kit_openapi"
MCP = "agent_office_kit_mcp"
NAMES = {"glossary_lookup", "kit_catalog_search", MCP + "_clickhouse_query"}
TOOL_IDS = [TOOL_ID, "server:" + OPENAPI, "server:mcp:" + MCP]
COLLECTOR = "http://127.0.0.1:8930"
SERVER = "http://127.0.0.1:8931"
REGISTRY = "/api/v1/configs/tool_servers"
MODEL_PATH = "/api/v1/models/model?id="
PROMPT = ("가상 연동 시험입니다. glossary_lookup(term='OOC'), kit_catalog_search(query='yield'), "
          + MCP + "_clickhouse_query(sql='SELECT count(*) FROM fab.anomaly_mart') 세 도구를 각각 한 번 호출하고 "
          "도구 결과를 간단히 한국어로 요약하세요. 다른 도구는 쓰지 마세요.")
ASK = PROMPT + " 최종 답은 판정: 이상 없음, 의심 공정: 특정 공정 없음, 근거 요약: 가상 자료 연동 확인을 각각 독립된 세 줄로 씁니다."


def need(condition, message):
    if not condition:
        raise RuntimeError(message)


def get(url):
    with urlopen(url, timeout=2) as response:
        return json.load(response)


def delete(api, path):
    request = Request(api.base_url + path, headers={"Authorization": "Bearer " + api.key}, method="DELETE")
    with api.opener.open(request, timeout=15) as response:
        need(json.load(response) is True, "Fixture deletion failed: " + path)


@contextmanager
def server(module, folder, port, health):
    process = subprocess.Popen([sys.executable, "-m", "uvicorn", module, "--host", "127.0.0.1",
                                "--port", str(port), "--no-access-log"], cwd=folder)
    try:
        for _ in range(100):
            need(process.poll() is None, "Fixture service exited")
            try:
                get(health)
                break
            except OSError:
                time.sleep(.1)
        else:
            raise RuntimeError("Fixture startup timed out")
        yield
    finally:
        process.terminate()
        process.wait(timeout=10)


def connections(api):
    return api.json(REGISTRY)["TOOL_SERVER_CONNECTIONS"]


def server_id(row):
    return (row.get("info") or {}).get("id")


@contextmanager
def registration(api):
    current = connections(api)
    ours = {MCP, OPENAPI}
    need(not any(server_id(row) in ours for row in current), "Fixture server ID already exists")
    additions = [{"url": SERVER + ("/mcp" if kind == "mcp" else ""), "type": kind,
                  "path": "/openapi.json" if kind == "openapi" else "", "auth_type": "none", "key": "",
                  "headers": {"X-Kit-Chat": "{{CHAT_ID}}", "X-Kit-Message": "{{MESSAGE_ID}}"},
                  "config": {"enable": True}, "info": {"id": name, "name": name}}
                 for kind, name in (("openapi", OPENAPI), ("mcp", MCP))]
    try:
        api.json(REGISTRY, {"TOOL_SERVER_CONNECTIONS": current + additions})
        need(ours <= {server_id(row) for row in connections(api)}, "Server registration incomplete")
        yield
    finally:
        now = connections(api)
        preserved = [row for row in now if server_id(row) not in ours]
        if preserved != now:
            api.json(REGISTRY, {"TOOL_SERVER_CONNECTIONS": preserved})
        need(connections(api) == preserved, "Server registry restoration failed")


@contextmanager
def test_model(api, trace_only):
    trace_path = "/api/v1/functions/id/" + TRACE
    need(not any(f["id"] == TRACE for f in api.json("/api/v1/functions/list")), "Trace fixture exists")
    need(api.json(MODEL_PATH + TEST, missing_ok=True) is None, "Model fixture exists")
    analyst = api.json(MODEL_PATH + MODEL_ID)
    require_managed(analyst, MODEL_ID)
    with ExitStack() as cleanup:
        api.json("/api/v1/functions/create", {"id": TRACE, "name": TRACE, "meta": {MARKER: True},
                                               "content": (HERE / "trace_filter.py").read_text()})
        cleanup.callback(delete, api, trace_path + "/delete")
        if not api.json(trace_path)["is_active"]:
            api.json(trace_path + "/toggle", {})
        config = {k: analyst[k] for k in ("params", "meta", "base_model_id", "is_active")}
        config.update(id=TEST, name=TEST, params=analyst["params"] | {"system": PROMPT},
                      meta=analyst["meta"] | {"toolIds": TOOL_IDS, "filterIds": [FILTER_ID, TRACE] if trace_only else [TRACE]})
        saved = api.json("/api/v1/models/create", config)
        cleanup.callback(api.json, "/api/v1/models/model/delete", {"id": TEST})
        need(any(row["id"] == TEST for row in api.json("/api/models")["data"]), "Model missing")
        yield saved["user_id"]
    need(api.json(MODEL_PATH + TEST, missing_ok=True) is None, "Test model remains")
    active_ids = {row["id"] for row in api.json("/api/models")["data"]}
    need(TEST not in active_ids and MODEL_ID in active_ids, "Runtime model list restoration failed")
    need(not any(f["id"] == TRACE for f in api.json("/api/v1/functions/list")), "Trace remains")


@contextmanager
def chat(api, owner, model, mode):
    # v0.13.4 /chats/new and /import force UUIDs. Seed a uniquely prefixed fixture with the
    # application model, then use the normal authenticated chat and delete APIs for the entire turn.
    chat_id = "agent_office_kit_" + mode + "_" + uuid4().hex
    create = """import asyncio,sys
from open_webui.models.chats import Chats, ChatForm
async def main():
    chat_id,owner,model=sys.argv[1:]
    assert chat_id.startswith('agent_office_kit_') and await Chats.get_chat_by_id(chat_id) is None
    await Chats.insert_new_chat(chat_id,owner,ChatForm(chat={'title':chat_id,'models':[model],
        'history':{'messages':{},'currentId':None}}))
asyncio.run(main())"""
    subprocess.run(["docker", "exec", "-e", "ENABLE_DB_MIGRATIONS=False", "-w", "/app/backend", "open-webui-strata", "python", "-c",
                    create, chat_id, owner, model], check=True, stdout=subprocess.DEVNULL)
    try:
        row = api.json("/api/v1/chats/" + chat_id)
        need(row["user_id"] == owner and row["chat"]["title"] == chat_id, "Fixture ownership mismatch")
        yield chat_id
    finally:
        delete(api, "/api/v1/chats/" + chat_id)


def completion(api, chat_id, model, mode, question):
    mid = str(uuid4())
    payload = {"model": model, "messages": [{"role": "user", "content": question}], "stream": True,
               "chat_id": chat_id, "id": mid,
               "user_message": {"id": "agent_office_user_" + uuid4().hex, "role": "user",
                                "content": question, "models": [model], "parentId": None},
               "tool_ids": TOOL_IDS if model == TEST else [TOOL_ID],
               "params": {"function_calling": mode, "tool_approval_mode": "full"}}
    _request_completion(api, payload, Queue())
    for _ in range(480):
        history = api.json("/api/v1/chats/" + chat_id)["chat"].get("history", {}).get("messages", {})
        row = history.get(mid, {})
        need(not row.get("error"), "Provider reported an error in the fixture turn")
        if row.get("done"):
            return mid, row
        time.sleep(.5)
    raise RuntimeError("Fixture chat timed out")


def mixed_turn(api, owner, mode, require_events, screenshot, rich_python=True, fail=False):
    with chat(api, owner, TEST, "failure" if fail else mode) as cid, collector_events(COLLECTOR) as events:
        question = ASK + " 이 합성 검증에서는 실패한 도구도 재시도하지 마세요." if fail else ASK
        mid, row = completion(api, cid, TEST, mode, question)
        for _ in range(100):
            obs = get(SERVER + "/observations/" + cid)
            if obs["hooks"]:
                break
            time.sleep(.1)
        need(obs["hooks"], "Trace filter outlet was not called")
        time.sleep(.4)
        emitted = []
        while not events.empty():
            e = events.get_nowait()
            if e["session_id"] == cid:
                need(e["run_id"] == "LOT-" + mid[:8].upper(), "Wrong lot")
                emitted.append(e)
        tools = [e for e in emitted if e["step_type"] == "tool"]
        result = {"mode": mode, "rich_python": rich_python, "fixture_failure": fail, "lot": "LOT-" + mid[:8].upper(), "hooks": obs["hooks"],
                  "steps": [[e["step_type"], e["status"]] for e in emitted if e["step_type"] != "tool"],
                  "server_calls": [{"tool": x["tool"], "custom_ids_match": x["custom_message"] == mid,
                                    "standard_ids_match": x["standard_chat_matches"] and x["standard_message_matches"]}
                                   for x in obs["calls"]],
                  "events": [[e["tool_name"], e["tool_kind"], e["status"]] for e in tools]}
        print(json.dumps(result, ensure_ascii=False), flush=True)
        need({x["tool"] for x in obs["calls"]} == {"kit_catalog_search", "clickhouse_query"}, "Server execution missing")
        need(all(x["fixture_failure"] == fail for x in obs["calls"]), "Fixture return modes disagree")
        need(all(x["custom_ids_match"] for x in result["server_calls"]), "Per-connection header IDs mismatch")
        need(any(e["tool_name"] == "glossary_lookup" for e in tools), "Python tool execution missing")
        if require_events:
            for name in NAMES:
                spans = [e for e in tools if e["tool_name"] == name]
                terminal = "failed" if fail and name != "glossary_lookup" else "succeeded"
                need([e["status"] for e in spans] == ["started", terminal], "Missing, duplicate or wrong span: " + name)
                if fail and terminal == "failed":
                    call = next(x for x in row["output"] if x.get("type") == "function_call" and x.get("name") == name)
                    need(call["status"] == terminal and call["call_id"] == spans[-1]["tool_call_id"],
                         "WebUI and collector disagree on failed external call")
                need(len({e["step_id"] for e in spans}) == 1, "Mismatched span IDs")
            python_end = next(e for e in tools if e["tool_name"] == "glossary_lookup" and e["status"] == "succeeded")
            if not rich_python:
                need(python_end["summary"].startswith("결과 텍스트"), "Expected a generic Python result")
            need(any(e["step_type"] == "turn" and e["status"] == "succeeded" for e in emitted), "Turn incomplete")
        if screenshot and mode == "native":
            subprocess.run(["node", str(HERE / "screenshot.cjs"), result["lot"]], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trace-only", action="store_true", help="Measure hook visibility with the installed filter.")
    parser.add_argument("--screenshot", action="store_true")
    args = parser.parse_args()
    url, key = webui_settings()
    need(url.rstrip("/") == "http://127.0.0.1:3010" and key, "Requires the local 3010 fixture instance and key")
    api = Api(url, key)
    with ExitStack() as services:
        services.enter_context(server("collector.app:app", ROOT / "poc", 8930, COLLECTOR + "/healthz"))
        services.enter_context(server("servers:app", HERE, 8931, SERVER + "/openapi.json"))
        with registration(api), test_model(api, args.trace_only) as owner, temporary_collector(api, COLLECTOR):
            if not args.trace_only:
                provision_filter(api, TEST, COLLECTOR)
                rules = [{"pattern": OPENAPI + ":kit_catalog_search", "tool_kind": "catalog", "label": "OpenAPI 카탈로그 검색"},
                         {"pattern": MCP + ":clickhouse_query", "tool_kind": "sql", "label": "MCP ClickHouse 조회"}]
                update_valves(api, plugin_paths()[1], {"TOOL_KIND_MAP": json.dumps(rules, ensure_ascii=False)})
                mixed_turn(api, owner, "native", True, False, fail=True)
                tool_path = plugin_paths()[0]
                previous = update_valves(api, tool_path, {"ENABLE_OFFICE_EVENTS": False})
                try:
                    mixed_turn(api, owner, "native", True, False, rich_python=False)
                finally:
                    api.json(tool_path + "/valves/update", previous)
            for mode in ("legacy", "native"):
                mixed_turn(api, owner, mode, not args.trace_only, args.screenshot)
        need(all(api.json(path + "/valves")["COLLECTOR_URL"] == "http://127.0.0.1:8790"
                 for path in plugin_paths()), "Valve restoration failed")
        if not args.trace_only:
            with chat(api, owner, MODEL_ID, "analyst") as cid:
                _, row = completion(api, cid, MODEL_ID, "native", "2026-12-07 후공정 이상감지 이력을 분석해줘.")
                called = {x.get("name") for x in row.get("output", [])
                          if x.get("type") == "function_call" and x.get("status") == "completed"}
                need({"glossary_lookup", "clickhouse_query", "product_structure"} <= called and "판정" in row["content"],
                     "Restored analyst failed")
                print("Restored analyst verified through a separate chat; temporary fixtures deleted.", flush=True)


if __name__ == "__main__":
    main()
