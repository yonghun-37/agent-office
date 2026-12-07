import json
import queue
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from sdk.emitter import Emitter


class EmitterTests(unittest.TestCase):
    def collect(self, exercise, count):
        events = queue.Queue()

        class Receiver(BaseHTTPRequestHandler):
            def do_POST(self):
                events.put(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
                self.send_response(200)
                self.end_headers()

            def log_message(self, *args):
                pass

        with ThreadingHTTPServer(("127.0.0.1", 0), Receiver) as server:
            worker = Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                emitter = Emitter(
                    f"http://127.0.0.1:{server.server_port}/events", "session", "agent"
                )
                exercise(emitter)
                return [events.get(timeout=2) for _ in range(count)]
            finally:
                server.shutdown()
                worker.join()

    def test_failed_span_posts_matching_steps_and_preserves_exception(self):
        def exercise(emitter):
            with self.assertRaisesRegex(ValueError, "^original error$"):
                with emitter.span("run", "tool", tool_name="mcp:mes_query"):
                    raise ValueError("original error")

        start, end = self.collect(exercise, 2)
        self.assertEqual((start["status"], end["status"]), ("started", "failed"))
        self.assertEqual(start["step_id"], end["step_id"])
        self.assertNotEqual(start["event_id"], end["event_id"])
        self.assertNotIn("original error", json.dumps(end))

    def test_parallel_handoffs_and_scoped_child_events_share_transport(self):
        def exercise(emitter):
            with emitter.span("lot", "thinking", role="analyst", summary="1. WIRE BOND"):
                pass
            emitter.handoff("lot", "wire_bond", summary="Inspect bond lift")
            emitter.handoff("lot", "mold")
            engineer = emitter.child("lot", "wire_bond", run_id="lot-WB")
            with engineer.span("turn") as turn_id:
                engineer.step("tool", "succeeded", tool_name="mcp:equipment_log", parent_step_id=turn_id)
                engineer.report("정비 이후 편차 없음", confirmed=False, parent_step_id=turn_id)
            emitter.step("legacy", "turn", "started")

        start, end, wb, mold, child, tool, report, finish, legacy = self.collect(exercise, 9)
        self.assertEqual(start["summary"], end["summary"])
        self.assertEqual(wb["step_type"], "handoff")
        self.assertNotIn("tool_kind", wb)
        self.assertNotIn("stage", report)
        self.assertEqual((wb["target_zone"], mold["target_zone"]), ("wire_bond", "mold"))
        self.assertNotEqual(wb["step_id"], mold["step_id"])
        for event in (child, tool, report, finish):
            self.assertEqual(
                tuple(event[key] for key in ("run_id", "agent_id", "parent_run_id", "role", "target_zone")),
                ("lot-WB", "eng-wire_bond", "lot", "engineer", "wire_bond"),
            )
        self.assertEqual(report["parent_step_id"], child["step_id"])
        self.assertEqual((report["step_type"], report["status"], report["summary"]),
                         ("report", "failed", "정비 이후 편차 없음"))
        self.assertEqual(legacy["agent_id"], "agent")
        self.assertIsNone(legacy.get("role"))

    def test_forwards_optional_artifact_and_keeps_oversized_event_envelope(self):
        def exercise(emitter):
            with emitter.span("lot", "tool", tool_kind="sql", stage=3,
                              artifact={"kind": "sql", "title": "조회", "metrics": {"rows": 0}}):
                pass
            emitter.step("lot", "tool", "failed", artifact={"kind": "sql", "title": "가" * 1000})
        start, end, oversized = self.collect(exercise, 3)
        self.assertEqual(start["tool_kind"], "sql")
        self.assertEqual(end["stage"], 3)
        self.assertEqual(end["artifact"]["metrics"]["rows"], 0)
        self.assertNotIn("artifact", oversized)
