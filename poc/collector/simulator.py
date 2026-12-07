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

_ANALYSIS_FIELDS = {"tool_kind", "artifact", "stage"}
_LABELS = {
    "glossary_lookup": "표준 용어 확인", "catalog_search": "카탈로그 검색",
    "catalog_table": "스키마와 계보 확인", "clickhouse_query": "ClickHouse 조회",
    "doc_search": "4M 및 문서 근거 검색", "product_structure": "FBGA 구성품 분석",
    "handoff_to_engineer": "공정 조사 인계",
}
_STAGES = {"glossary": 1, "catalog": 2, "sql": 3, "rag": 4, "structure": 5, "handoff": 7}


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


def simulate_line(url, number, seed, speed):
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


def simulate_analysis(url, number, _seed, speed, scenario="auto", day=None):
    world = World(day, scenario)
    case = world.scenario
    session_id = uuid4().hex
    run_id = f"LOT-{uuid4().hex[:8].upper()}"

    def pause(seconds):
        sleep(seconds / speed)

    def sender(agent, scoped_run, role, *, target=None, parent_run=None):
        def send(step_id, step_type, status, label, **fields):
            event = {
                "schema_version": 1, "event_id": uuid4().hex, "session_id": session_id,
                "run_id": scoped_run, "step_id": step_id, "agent_id": agent, "role": role,
                "step_type": step_type, "status": status, "label": label,
                "occurred_at": datetime.now(timezone.utc).isoformat(),
            }
            if step_type != "turn":
                event["parent_step_id"] = "turn"
            if target:
                event["target_zone"] = target
                event["parent_run_id"] = parent_run
            post(url, event | fields)
        return send

    def tool(send, name, args, *, hold=0, minimum=0, result=None):
        kind = TOOL_KINDS[name]
        step_id = uuid4().hex
        label = _LABELS[name]
        fields = dict(tool_kind=kind, stage=_STAGES[kind], tool_name=name, tool_call_id=step_id)
        if kind == "handoff":
            fields["target_zone"] = args["process"]
        if result is None:
            result = getattr(world, name)(**args)
        artifact = artifact_for(name, result, args)
        opening_artifact = {"kind": artifact["kind"], "title": label}
        if artifact.get("sql"):
            opening_artifact["sql"] = artifact["sql"]
        send(step_id, "tool", "started", label, artifact=opening_artifact, **fields)
        pause(max(minimum, tool_latency(kind, result)))
        if kind == "structure" and result.get("process"):
            fields["target_zone"] = result["process"]
        status = "failed" if result.get("error") else "succeeded"
        send(step_id, "tool", status, artifact["title"], artifact=artifact, **fields)
        if hold:
            pause(hold)
        return result

    analyst = sender(f"analyst-{number}", run_id, "analyst")
    pause(0.4 + (number - 1) * 3)
    print(f"{run_id} · {case['id']} · {world.day}", flush=True)
    analyst("turn", "turn", "started", "후공정 이상감지 이력 분석", stage=1)
    pause(1.8)
    tool(analyst, "glossary_lookup", {"term": case["term"]}, minimum=2.8, hold=2.1)
    tool(analyst, "catalog_search", {"query": "이상감지 집계 SPC FDC"}, minimum=2.6, hold=1.9)
    mart = tool(analyst, "catalog_table", {"fqn": "fab.anomaly_mart"}, minimum=2.6, hold=2.7)

    if case["process"]:
        # The first SELECT uses an obsolete column alias. The next catalog visit
        # supplies the authoritative schema before resubmitting a corrected SELECT.
        obsolete = f"SELECT process, alarm_total FROM fab.anomaly_mart WHERE day = '{world.day}'"
        tool(analyst, "clickhouse_query", {"sql": obsolete}, minimum=6.4, hold=0.8)
        mart = tool(analyst, "catalog_table", {"fqn": "fab.anomaly_mart"}, hold=0.8)
    candidates = tool(analyst, "clickhouse_query", {"sql": mart["suggested_sql"]}, minimum=6.4, hold=2)
    if case["id"] == "bond_lift":
        tool(analyst, "clickhouse_query", {"sql": "SELECT equipment_id, signal FROM fab.fdc_trace_raw LIMIT 20"}, hold=1.2)
        tool(analyst, "clickhouse_query",
             {"sql": "SELECT * FROM fab.mes_lot_hist WHERE lot_id = 'SYN-LOT-NOT-FOUND'"}, hold=1.7)
    if not case["process"]:
        tool(analyst, "catalog_table", {"fqn": "fab.fdc_alarm_daily"}, hold=3.4)
        tool(analyst, "catalog_table", {"fqn": "fab.fdc_trace_raw"}, hold=5)
        tool(analyst, "catalog_table", {"fqn": "fab.spc_measure"}, hold=2)
        tool(analyst, "clickhouse_query", {"sql": mart["validation_sql"]}, minimum=6.4, hold=2)
        tool(analyst, "clickhouse_query",
             {"sql": f"SELECT table_fqn, source_day, loaded_at, state FROM fab.ingest_audit WHERE day = '{world.day}'"},
             hold=2)

    query = f"{case['term']} {case['suspect']}" if case["process"] else "FDC 적재 지연 카탈로그 신선도"
    structure_focus = {"failure_mode": candidates["rows"][0]["failure_mode"]} if case["process"] else {}
    # Independent lookups overlap so both specialists can be seen at work.
    with ThreadPoolExecutor(max_workers=2) as pool:
        documents = pool.submit(tool, analyst, "doc_search", {"query": query, "top_k": 4}, minimum=5.0)
        pause(0.26)
        structure = pool.submit(tool, analyst, "product_structure", structure_focus, minimum=5.0)
        documents.result()
        structure.result()
    pause(2.1)

    title = PROCESSES[case["process"]]["name"] if case["process"] else case["verdict"]
    analyst("decision", "thinking", "succeeded", "의심 공정 판단", stage=6,
            summary=f"{title} · {case['cause']}")
    pause(3.2)

    def investigate(candidate):
        process = candidate["process"]
        spec = PROCESSES[process]
        engineer = sender(f"eng-{process}", f"{run_id}-{process}-{uuid4().hex[:8]}",
                          "engineer", target=process, parent_run=run_id)
        handoff_id = uuid4().hex
        artifact = make_artifact("handoff", "LOT 공정 조사 요청", items=[spec["name"], candidate["lot_id"]])
        handoff = dict(tool_kind="handoff", stage=7, target_zone=process, artifact=artifact)
        analyst(handoff_id, "handoff", "started", "LOT 공정 조사 요청", **handoff)
        tool(analyst, "handoff_to_engineer", {"process": process}, result={"process": process}, minimum=2.4)
        analyst(handoff_id, "handoff", "succeeded", "공정 엔지니어에게 인계", **handoff)
        engineer("turn", "turn", "started", f"{spec['name']} 공정 조사", stage=7)
        table = tool(engineer, "catalog_table", {"fqn": f"fab.{spec['table']}", "process": process})
        # Keep parallel scoped queries visible while the engineers share the air shower and load port.
        evidence = tool(engineer, "clickhouse_query", {"sql": table["suggested_sql"], "process": process},
                        minimum=6.6, hold=0.7)
        tool(engineer, "doc_search", {"query": f"{candidate['term']} 단발 센서 경보", "top_k": 3, "process": process})
        peak = max(row["value"] for row in evidence["rows"])
        confirmed = peak > spec["ucl"]
        verdict = "이상 확인" if confirmed else "이상 없음"
        cause = case["cause"] if confirmed else "단발 센서 경보 후 정상. SPC 관리 한계 이내"
        summary = f"{spec['equipment']} · {candidate['lot_id']} · {peak:g}% / 상한 {spec['ucl']:g}%. {cause}."
        report_artifact = make_artifact("report", verdict, items=[spec["name"], summary])
        engineer("report", "report", "succeeded" if confirmed else "failed", verdict, stage=8,
                 summary=summary, artifact=report_artifact)
        engineer("turn", "turn", "succeeded", "공정 조사 완료", stage=8)
        return spec["name"], verdict

    results = []
    if case["process"]:
        suspects = candidates["rows"][:2]
        with ThreadPoolExecutor(max_workers=len(suspects)) as pool:
            results = list(pool.map(investigate, suspects))

    evidence = [f"{process} · {verdict}" for process, verdict in results] or [case["suspect"]]
    report = make_artifact("verdict", case["verdict"], items=[*evidence, case["cause"]])
    analyst("answer", "answer", "started", "근거표와 최종 판정 정리", stage=8)
    pause(4.2 if case["process"] else 8)
    analyst("answer", "answer", "succeeded", case["verdict"], stage=8, summary=case["cause"], artifact=report)
    analyst("turn", "turn", "succeeded", "답변 전달", stage=8, artifact=report)
    print(f"{run_id} · {case['verdict']} · 답변 전달", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8000/events")
    parser.add_argument("--scenario", choices=("auto", *SCENARIOS, "line", "anomaly"), default="auto")
    parser.add_argument("--runs", type=int, choices=(1, 2, 3),
                        help="Concurrent runs (default: 1 for anomaly, 3 for line)")
    parser.add_argument("--speed", type=float, default=1.0, help="Timing multiplier")
    parser.add_argument("--seed", type=int, help="Seed timings and rework for the legacy line scenario")
    parser.add_argument("--date", help="Synthetic date in YYYY-MM-DD (default: today in KST)")
    args = parser.parse_args()
    if args.speed <= 0:
        parser.error("--speed must be positive")

    rng = Random(args.seed)
    simulate = simulate_line if args.scenario == "line" else simulate_analysis
    scenario = "auto" if args.scenario == "anomaly" else args.scenario
    extra = () if args.scenario == "line" else (scenario, args.date)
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
