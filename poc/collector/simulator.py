"""Play an anomaly investigation or the original back-end line scenario."""

import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from random import Random
from time import sleep
from urllib.request import Request, urlopen
from uuid import uuid4


def post(url, payload):
    request = Request(url, json.dumps(payload).encode(), {"Content-Type": "application/json"})
    with urlopen(request, timeout=3) as response:
        response.read()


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


def simulate_analysis(url, number, seed, speed):
    rng = Random(seed)
    session_id = uuid4().hex
    run_id = f"LOT-{number}{uuid4().hex[:4].upper()}"
    turn_id = uuid4().hex

    # All equipment identifiers, confidence scores and report summaries are simulated.
    processes = {
        "wire_bond": ("WIRE BOND", "WB", 62, "본드 리프트 증가",
                      "WB-03 캐필러리 교체 직후 본드 리프트가 관리 상한을 초과했습니다.",
                      "WB-03 교체 전후 본드 리프트가 모두 관리 범위에 있습니다."),
        "mold": ("MOLD", "MD", 21, "경화 온도 편차",
                 "MD-02 금형의 경화 온도가 이번 LOT에서 관리 하한을 벗어났습니다.",
                 "MD-02 경화 온도와 압력이 모두 관리 범위에 있습니다."),
        "final_test": ("FINAL TEST", "FT", 57, "접촉 저항 상승",
                       "FT-04 소켓 교체 직전 접촉 저항과 재검률이 함께 상승했습니다.",
                       "FT-04 소켓별 접촉 저항과 재검률에 유의한 변화가 없습니다."),
    }
    suspects = ["wire_bond", "mold"] if rng.random() < 0.7 else ["final_test", "mold"]
    if rng.random() >= 0.66:
        suspects.pop()
    clear_second = rng.random() < 0.72

    def sleep_for(seconds):
        sleep(seconds / speed)

    def sender(agent_id, scoped_run, role, parent_run_id=None, zone=None):
        def send(step_id, step_type, status, label, *, parent=None, tool=None, target=zone, summary=None):
            post(url, {
                "schema_version": 1,
                "event_id": uuid4().hex,
                "session_id": session_id,
                "run_id": scoped_run,
                "step_id": step_id,
                "parent_step_id": parent,
                "parent_run_id": parent_run_id,
                "agent_id": agent_id,
                "role": role,
                "target_zone": target,
                "step_type": step_type,
                "status": status,
                "tool_name": tool,
                "tool_call_id": step_id if tool else None,
                "label": label,
                "summary": summary,
                "occurred_at": datetime.now(timezone.utc).isoformat(),
            })
        return send

    def work(send, parent, step_type, label, seconds, *, tool=None, summary=None):
        step_id = uuid4().hex
        send(step_id, step_type, "started", label, parent=parent, tool=tool)
        sleep_for(seconds)
        send(step_id, step_type, "succeeded", label, parent=parent, tool=tool, summary=summary)

    analyst = sender(f"analyst-{number}", run_id, "analyst")
    sleep_for(0.4 + (number - 1) * 4)
    print(f"{run_id} analysis started", flush=True)
    analyst(turn_id, "turn", "started", "오늘 이상감지 이력 분석해줘")
    sleep_for(2.8)
    work(analyst, turn_id, "tool", "FDC 경보 조회", 5.4, tool="fdc_alarm_history")
    work(analyst, turn_id, "tool", "SPC 관리한계 이탈 조회", 4.4, tool="spc_ooc_query")
    work(analyst, turn_id, "tool", "MES LOT 이력 조회", 4.8, tool="mes_lot_history")
    finding = "\n".join(
        f"{rank}. {processes[zone][0]} {processes[zone][2]}%"
        for rank, zone in enumerate(suspects, 1)
    )
    work(analyst, turn_id, "thinking", "의심 공정 순위 정리", 4.6, summary=finding)
    sleep_for(6)

    def investigate(index, zone, handoff_id):
        name, code, _, title, confirmed_summary, clear_summary = processes[zone]
        work(analyst, turn_id, "tool", "엔지니어 공정 조사 요청",
             9.4 + index * 0.9, tool="handoff_to_engineer")
        analyst(handoff_id, "handoff", "succeeded", "LOT 인계 완료", parent=turn_id, target=zone)
        engineer = sender(f"eng-{zone}", f"{run_id}-{code}", "engineer", run_id, zone)
        child_turn = uuid4().hex
        engineer(child_turn, "turn", "started", f"{name} 공정 조사")
        work(engineer, child_turn, "tool", "설비 정비 로그 확인", 5.8, tool="equipment_log")
        work(engineer, child_turn, "tool", "레시피 변경 비교", 4.2, tool="recipe_diff")
        work(engineer, child_turn, "tool", "SPC 추세와 LOT 대조", 4.2 + index * 1.2, tool="spc_chart")
        cleared = index == 1 and clear_second
        engineer(uuid4().hex, "report", "failed" if cleared else "succeeded",
                 "이상 없음" if cleared else title, parent=child_turn,
                 summary=clear_summary if cleared else confirmed_summary)
        engineer(child_turn, "turn", "succeeded", "공정 조사 완료")
        print(f"{run_id} {name} report received", flush=True)

    with ThreadPoolExecutor(max_workers=len(suspects)) as pool:
        investigations = []
        for index, zone in enumerate(suspects):
            handoff_id = uuid4().hex
            analyst(handoff_id, "handoff", "started", "LOT 공정 조사 요청", parent=turn_id, target=zone)
            investigations.append(pool.submit(investigate, index, zone, handoff_id))
        for investigation in investigations:
            investigation.result()

    sleep_for(3.2)
    work(analyst, turn_id, "answer", "공정 리포트 취합", 4.1)
    analyst(turn_id, "turn", "succeeded", "답변 전달")
    print(f"{run_id} answer delivered", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8000/events")
    parser.add_argument("--scenario", choices=("anomaly", "line"), default="anomaly")
    parser.add_argument("--runs", type=int, choices=(1, 2, 3),
                        help="Concurrent runs (default: 1 for anomaly, 3 for line)")
    parser.add_argument("--speed", type=float, default=1.0, help="Timing multiplier")
    parser.add_argument("--seed", type=int, help="Seed the simulated scenario")
    args = parser.parse_args()
    if args.speed <= 0:
        parser.error("--speed must be positive")

    rng = Random(args.seed)
    simulate = simulate_line if args.scenario == "line" else simulate_analysis
    runs = args.runs or (3 if args.scenario == "line" else 1)
    with ThreadPoolExecutor(max_workers=runs) as pool:
        jobs = [
            pool.submit(simulate, args.url, number, rng.getrandbits(32), args.speed)
            for number in range(1, runs + 1)
        ]
        for job in jobs:
            job.result()


if __name__ == "__main__":
    main()
