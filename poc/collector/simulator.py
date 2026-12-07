"""Send synthetic back-end line activity to the collector."""

import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from random import Random
from time import sleep
from urllib.request import Request, urlopen
from uuid import uuid4


def simulate(url, number, seed, speed):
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
        request = Request(url, json.dumps(payload).encode(), {"Content-Type": "application/json"})
        with urlopen(request, timeout=3) as response:
            response.read()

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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8000/events")
    parser.add_argument("--runs", type=int, choices=(1, 2, 3), default=3)
    parser.add_argument("--speed", type=float, default=1.0, help="Timing multiplier")
    parser.add_argument("--seed", type=int, help="Seed the simulated timing and rework")
    args = parser.parse_args()
    if args.speed <= 0:
        parser.error("--speed must be positive")

    rng = Random(args.seed)
    with ThreadPoolExecutor(max_workers=args.runs) as pool:
        jobs = [
            pool.submit(simulate, args.url, number, rng.getrandbits(32), args.speed)
            for number in range(1, args.runs + 1)
        ]
        for job in jobs:
            job.result()


if __name__ == "__main__":
    main()
