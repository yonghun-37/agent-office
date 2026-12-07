"""Play an anomaly investigation or the original back-end line scenario."""

import argparse
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from random import Random
from time import sleep
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4


# Support the documented direct script invocation both from the root and from poc/.
if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from agent_office_world import PROCESSES, SCENARIOS, TOOL_KINDS, World, artifact_for, make_artifact, tool_latency
from poc.collector.settings import setting

_ANALYSIS_FIELDS = {"tool_kind", "artifact", "stage"}
_LABELS = {
    "glossary_lookup": "표준 용어 확인", "catalog_search": "카탈로그 검색",
    "catalog_table": "스키마와 계보 확인", "clickhouse_query": "ClickHouse 조회",
    "doc_search": "4M 및 문서 근거 검색", "product_structure": "FBGA 구성품 분석",
}
_STAGES = {"glossary": 1, "catalog": 2, "sql": 3, "rag": 4, "structure": 5}


def post(url, payload):
    def send(event):
        request = Request(url, json.dumps(event).encode(), {"Content-Type": "application/json"})
        with urlopen(request, timeout=3) as response:
            response.read()

    try:
        send(payload)
    except HTTPError as error:
        with error:
            if error.code != 422 or not _ANALYSIS_FIELDS.intersection(payload):
                raise
            details = json.load(error).get("detail")
            if not isinstance(details, list) or not details or not all(
                field.get("type") == "extra_forbidden" and tuple(field.get("loc", [])[:-1]) == ("body",)
                and field["loc"][-1] in _ANALYSIS_FIELDS for field in details
            ):
                raise
        # A demo collector running the earlier v1 contract can keep showing legacy events.
        send({key: value for key, value in payload.items() if key not in _ANALYSIS_FIELDS})


def _extra_calls(send, names, speed):
    for name in names:
        step_id = uuid4().hex
        send(step_id, "tool", "started", name, tool_name=name)
        print(f"외부 도구 실행 · {name}", flush=True)
        sleep(8 / speed)
        send(step_id, "tool", "succeeded", name, tool_name=name)
        sleep(1 / speed)


def _tool_name(value):
    name = value.strip()
    if not 1 <= len(name) <= 128:
        raise argparse.ArgumentTypeError("tool names must be 1 to 128 characters")
    return name


def simulate_line(url, number, seed, speed, extra_tools=()):
    rng = Random(seed)
    session_id = uuid4().hex
    run_id = f"LOT-{number}{uuid4().hex[:4].upper()}"
    turn_id = uuid4().hex

    def pause(low, high):
        sleep(rng.uniform(low, high) / speed)

    def send(step_id, step_type, status, label, tool_name=None):
        payload = {
            "schema_version": 1,
            "event_id": uuid4().hex,
            "session_id": session_id,
            "run_id": run_id,
            "step_id": step_id,
            "parent_step_id": turn_id if step_type != "turn" else None,
            "agent_id": f"line-agent-{number}",
            "step_type": step_type,
            "status": status,
            "tool_name": tool_name,
            "tool_call_id": step_id if tool_name else None,
            "label": label,
            "occurred_at": datetime.now(timezone.utc).isoformat(),
        }
        post(url, payload)

    def work(step_type, label, outcome="succeeded"):
        step_id = uuid4().hex
        send(step_id, step_type, "started", label)
        pause(0.2, 0.5)
        send(step_id, step_type, "running", label)
        pause(1.7, 2.6)
        send(step_id, step_type, outcome, label)

    def tools():
        calls = [
            (uuid4().hex, "mcp:mes_query", "Query lot history"),
            (uuid4().hex, "equipment_status", "Read equipment status"),
            (uuid4().hex, "recipe_lookup", "Check process recipe"),
        ]
        for step_id, name, label in calls:
            send(step_id, "tool", "started", label, name)
            pause(0.22, 0.4)
        step_id, name, label = calls[0]
        send(step_id, "tool", "waiting", label, name)
        pause(1.0, 1.4)
        for step_id, name, label in calls[1:]:
            send(step_id, "tool", "succeeded", label, name)
            pause(0.25, 0.5)
        step_id, name, label = calls[0]
        pause(0.65, 1.0)
        send(step_id, "tool", "running", label, name)
        pause(0.65, 1.1)
        send(step_id, "tool", "succeeded", label, name)

    pause(0.3 + number * 0.4, 0.9 + number * 0.4)
    print(f"{run_id} started", flush=True)
    send(turn_id, "turn", "started", "Accept incoming lot")
    pause(1.1, 1.6)
    _extra_calls(send, extra_tools, speed)
    work("retrieval", "Inspect traveler and process limits")
    rework = rng.random() < 0.5
    for attempt in range(2 if rework else 1):
        tools()
        work("thinking", "Reconcile equipment and process limits")
        work("answer", "Prepare release disposition")
        failed = rework and attempt == 0
        work("verify", "Run final disposition checks", "failed" if failed else "succeeded")
        if failed:
            print(f"{run_id} verify failed, reworking", flush=True)
            pause(1.1, 1.6)

    send(turn_id, "turn", "succeeded", "Release lot to shipping")
    print(f"{run_id} shipped", flush=True)


def simulate_analysis(url, number, _seed, speed, scenario="auto", day=None, extra_tools=()):
    world = World(day, scenario)
    case = world.scenario
    session_id = uuid4().hex
    run_id = f"LOT-{uuid4().hex[:8].upper()}"

    def pause(seconds):
        sleep(seconds / speed)

    def send(step_id, step_type, status, label, **fields):
        event = {
            "schema_version": 1, "event_id": uuid4().hex, "session_id": session_id,
            "run_id": run_id, "step_id": step_id, "agent_id": f"analyst-{number}", "role": "analyst",
            "step_type": step_type, "status": status, "label": label,
            "occurred_at": datetime.now(timezone.utc).isoformat(),
        }
        if step_type != "turn":
            event["parent_step_id"] = "turn"
        if fields.get("tool_name"):
            event["tool_call_id"] = step_id
        post(url, event | fields)

    def tool(name, args, *, hold=0, minimum=0, label=None):
        kind = TOOL_KINDS[name]
        step_id = uuid4().hex
        label = label or _LABELS[name]
        fields = dict(tool_kind=kind, stage=_STAGES[kind], tool_name=name)
        result = getattr(world, name)(**args)
        artifact = artifact_for(name, result, args)
        opening_artifact = {"kind": artifact["kind"], "title": label}
        if artifact.get("sql"):
            opening_artifact["sql"] = artifact["sql"]
        send(step_id, "tool", "started", label, artifact=opening_artifact, **fields)
        pause(max(minimum, tool_latency(kind, result)))
        status = "failed" if result.get("error") else "succeeded"
        send(step_id, "tool", status, artifact["title"], artifact=artifact, **fields)
        if hold:
            pause(hold)
        return result

    pause(0.4 + (number - 1) * 3)
    print(f"{run_id} · {case['id']} · {world.day}", flush=True)
    send("turn", "turn", "started", f"{world.day} 후공정 이상 이력을 확인하고 원인을 알려 주세요.", stage=1)
    pause(1.8)
    _extra_calls(send, extra_tools, speed)
    tool("glossary_lookup", {"term": case["term"]}, minimum=2.8, hold=2.1)
    tool("catalog_search", {"query": "이상감지 집계 SPC FDC"}, minimum=2.6, hold=1.9)
    mart = tool("catalog_table", {"fqn": "fab.anomaly_mart"}, minimum=2.6, hold=2.7)

    if case["process"]:
        # The first SELECT uses an obsolete column alias. The next catalog visit
        # supplies the authoritative schema before resubmitting a corrected SELECT.
        obsolete = f"SELECT process, alarm_total FROM fab.anomaly_mart WHERE day = '{world.day}'"
        tool("clickhouse_query", {"sql": obsolete}, minimum=6.4, hold=0.8)
        mart = tool("catalog_table", {"fqn": "fab.anomaly_mart"}, hold=0.8)
    candidates = tool("clickhouse_query", {"sql": mart["suggested_sql"]}, minimum=6.4, hold=2,
                      label="컬럼 확인 후 SQL 재조회" if case["process"] else None)
    if case["id"] == "bond_lift":
        tool("clickhouse_query", {"sql": "SELECT equipment_id, signal FROM fab.fdc_trace_raw LIMIT 20"}, hold=1.2)
        tool("clickhouse_query",
             {"sql": "SELECT * FROM fab.mes_lot_hist WHERE lot_id = 'SYN-LOT-NOT-FOUND'"}, hold=1.7)
    fresh_rows = []
    if not case["process"]:
        tool("catalog_table", {"fqn": "fab.fdc_alarm_daily"}, hold=3.4)
        tool("catalog_table", {"fqn": "fab.fdc_trace_raw"}, hold=5)
        tool("catalog_table", {"fqn": "fab.spc_measure"}, hold=2)
        fresh_rows = tool("clickhouse_query", {"sql": mart["validation_sql"]}, minimum=6.4, hold=2)["rows"]
        tool("clickhouse_query",
             {"sql": f"SELECT table_fqn, source_day, loaded_at, state FROM fab.ingest_audit WHERE day = '{world.day}'"},
             hold=2)

    query = f"{case['term']} {case['suspect']}" if case["process"] else "FDC 적재 지연 카탈로그 신선도"
    structure_focus = {"failure_mode": candidates["rows"][0]["failure_mode"]} if case["process"] else {}
    tool("doc_search", {"query": query, "top_k": 4}, minimum=5.0)
    structure = tool("product_structure", structure_focus, minimum=5.0)
    pause(2.1)

    measurements = candidates["rows"]
    exceeded = [row for row in measurements if row["value"] > row["ucl"]]
    stale = any(item["freshness_hours"] > 24 for item in mart["upstreams"])
    if stale and measurements and fresh_rows and all(row["value"] <= row["ucl"] for row in fresh_rows):
        verdict = "데이터 이상"
        subject = "fab.fdc_trace_raw"
        summary = f"{case['cause']}. 최신 SPC는 관리 한계 이내."
    elif exceeded:
        verdict = "이상 확인"
        row = exceeded[0]
        subject = PROCESSES[structure.get("process") or row["process"]]["name"]
        summary = (f"{row['equipment_id']} · {row['lot_id']} · {row['value']:g}% / "
                   f"상한 {row['ucl']:g}%. {case['cause']}.")
    else:
        verdict = "이상 없음"
        subject = "특정 공정 없음"
        summary = "확인한 측정값이 SPC 관리 한계 이내."
    send("decision", "thinking", "started", "조회·문서·구조 근거 대조", stage=6)
    pause(3.2)
    send("decision", "thinking", "succeeded", "근거 검토 완료", stage=6, summary=subject)

    artifact = make_artifact("verdict", verdict, items=[subject, summary])
    send("answer", "answer", "started", "근거표와 최종 판정 정리", stage=7)
    pause(4.2)
    send("answer", "answer", "succeeded", verdict, stage=7, summary=f"{subject} · {summary}", artifact=artifact)
    send("turn", "turn", "succeeded", "답변 전달", stage=7)
    print(f"{run_id} · {verdict} · 답변 전달", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    collector = setting("AGENT_OFFICE_COLLECTOR_URL") or "http://127.0.0.1:8000"
    parser.add_argument("--url", default=collector.rstrip("/") + "/events")
    parser.add_argument("--scenario", choices=("auto", *SCENARIOS, "line", "anomaly"), default="auto")
    parser.add_argument("--runs", type=int, choices=(1, 2, 3),
                        help="Concurrent runs (default: 1 for anomaly, 3 for line)")
    parser.add_argument("--speed", type=float, default=1.0, help="Timing multiplier")
    parser.add_argument("--seed", type=int, help="Seed timings and rework for the legacy line scenario")
    parser.add_argument("--date", help="Synthetic date in YYYY-MM-DD (default: today in KST)")
    parser.add_argument("--extra-tool", action="append", type=_tool_name, default=[], metavar="NAME",
                        help="Simulate an external tool_name; repeat to add more calls")
    args = parser.parse_args()
    if args.speed <= 0:
        parser.error("--speed must be positive")

    rng = Random(args.seed)
    simulate = simulate_line if args.scenario == "line" else simulate_analysis
    scenario = "auto" if args.scenario == "anomaly" else args.scenario
    extra = (args.extra_tool,) if args.scenario == "line" else (scenario, args.date, args.extra_tool)
    runs = args.runs or (3 if args.scenario == "line" else 1)
    with ThreadPoolExecutor(max_workers=runs) as pool:
        jobs = [
            pool.submit(simulate, args.url, number, rng.getrandbits(32), args.speed, *extra)
            for number in range(1, runs + 1)
        ]
        for job in jobs:
            job.result()


if __name__ == "__main__":
    main()
