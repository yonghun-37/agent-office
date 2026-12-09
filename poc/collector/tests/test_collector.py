import asyncio
import json
import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from pydantic import ValidationError

from collector.app import CachedStaticFiles, Event, EventStore


def event(event_id, run_id="run-a", **fields):
    payload = {
        "schema_version": 1,
        "event_id": event_id,
        "run_id": run_id,
        "session_id": "session",
        "agent_id": "agent",
        "step_id": "turn",
        "step_type": "turn",
        "status": "started",
        "occurred_at": datetime.now(timezone.utc),
    }
    return Event(**(payload | fields))


def data(frame):
    line = next(line for line in frame.splitlines() if line.startswith("data: "))
    return json.loads(line[6:])


class CollectorTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.store = EventStore(replay_size=2)

    def test_assigns_run_sequence_and_deduplicates(self):
        first = self.store.append(event("a", seq=99))
        self.assertEqual(first["seq"], 1)
        self.assertEqual(self.store.append(event("a")), first)
        self.assertEqual(self.store.append(event("b", "run-b"))["seq"], 1)
        self.assertEqual(self.store.append(event("c"))["seq"], 2)

    async def test_snapshot_then_replay_then_live_delta(self):
        self.store.append(event("a"))
        cursor = self.store.cursor
        self.store.append(event("b"))
        stream = self.store.stream(cursor)
        snapshot = await anext(stream)
        self.assertTrue(snapshot.startswith("event: snapshot"))
        self.assertEqual(data(snapshot)["runs"][0]["steps"][0]["seq"], 2)
        replay = data(await anext(stream))
        self.assertTrue(replay["replay"])
        self.assertEqual(replay["event"]["event_id"], "b")

        next_frame = asyncio.create_task(anext(stream))
        await asyncio.sleep(0)
        self.store.append(event("c"))
        live = data(await asyncio.wait_for(next_frame, 1))
        self.assertFalse(live["replay"])
        self.assertEqual(live["event"]["event_id"], "c")
        await stream.aclose()

    async def test_expired_cursor_gets_snapshot_with_fresh_id(self):
        cursor = self.store.cursor
        for name in "abc":
            self.store.append(event(name))
        stream = self.store.stream(cursor)
        snapshot = await anext(stream)
        self.assertIn(f"id: {self.store.cursor}", snapshot)
        self.assertEqual(data(snapshot)["runs"][0]["steps"][0]["seq"], 3)
        await stream.aclose()

    def test_parallel_batch_is_in_snapshot_until_all_tools_close(self):
        for seq, step, status in ((1, "a", "running"), (2, "b", "started"), (3, "a", "succeeded")):
            self.store.append(event(str(seq), step_id=step, step_type="tool", status=status))
        self.assertTrue(self.store.snapshot()["runs"][0]["parallel_tools"])
        self.store.append(event("4", step_id="b", step_type="tool", status="failed"))
        self.assertFalse(self.store.snapshot()["runs"][0]["parallel_tools"])

    def test_schema_rejects_noninteger_version_and_epoch(self):
        for fields in ({"schema_version": True}, {"schema_version": 1.0}, {"occurred_at": 1234}):
            with self.subTest(fields=fields), self.assertRaises(ValidationError):
                event("a", **fields)

    async def test_child_run_has_independent_sequence_and_snapshot_metadata(self):
        handoff = self.store.append(event(
            "handoff", step_id="wb", step_type="handoff", role="analyst",
            target_zone="wire_bond", summary="Inspect bond lift",
        ))
        child = self.store.append(event(
            "child", "run-a-WB", agent_id="eng-wire_bond", parent_run_id="run-a",
            role="engineer", target_zone="wire_bond",
        ))
        report = self.store.append(event(
            "report", "run-a-WB", agent_id="eng-wire_bond", step_id="report",
            step_type="report", status="succeeded", summary="본드 리프트 증가",
        ))
        self.assertEqual((handoff["seq"], child["seq"], report["seq"]), (1, 1, 2))
        self.assertEqual(self.store.append(event("report")), report)
        stream = self.store.stream(None)
        parent, engineer = data(await anext(stream))["runs"]
        await stream.aclose()
        self.assertEqual(parent["steps"][0]["target_zone"], "wire_bond")
        self.assertEqual(engineer["parent_run_id"], "run-a")
        self.assertEqual(engineer["role"], "engineer")
        self.assertEqual(engineer["target_zone"], "wire_bond")
        self.assertEqual(engineer["steps"][-1]["summary"], "본드 리프트 증가")

    def test_snapshot_keeps_latest_analyst_finding_after_step_updates(self):
        for number, step_id, summary in (
            (1, "finding-1", "1. WIRE BOND 62%"),
            (2, "finding-2", "1. MOLD 51%"),
            (3, "finding-1", None),
        ):
            self.store.append(event(
                str(number), step_id=step_id, step_type="thinking", role="analyst", summary=summary,
            ))
        finding = self.store.snapshot()["runs"][0]["finding"]
        self.assertEqual(finding["summary"], "1. MOLD 51%")

    def test_validates_role_and_summary(self):
        self.assertEqual(event("a", summary="가" * 280).summary, "가" * 280)
        for fields in ({"summary": "가" * 281}, {"summary": 123}, {"role": "operator"}):
            with self.subTest(fields=fields), self.assertRaises(ValidationError):
                event("b", **fields)

    def test_speech_preserves_markdown_and_enforces_public_text_limits(self):
        for kind, text in (("say", "💡" * 1500), ("answer", "답" * 1500),
                           ("report", "  \n\t  "), ("thinking", "검" * 200)):
            with self.subTest(kind=kind):
                record = self.store.append(event(kind, step_id=kind, step_type="speech",
                                                 speech={"kind": kind, "text": text}))
                self.assertEqual(record["speech"], {"kind": kind, "text": text})
        cleaned = event("clean", step_type="speech", speech={"kind": "say",
                        "text": "  본문\x00\x7f\u0085\u202e\r\n  다음\t  "})
        self.assertEqual(cleaned.speech.text, "  본문\n  다음\t  ")
        self.assertNotIn("speech", self.store.append(event("legacy")))
        for fields in ({"step_type": "speech"}, {"step_type": "tool", "speech": {"kind": "say", "text": "발언"}}):
            with self.subTest(fields=fields), self.assertRaises(ValidationError):
                event("unpaired", **fields)
        for value in ({"kind": "say", "text": "💡" * 1501}, {"kind": "thinking", "text": "검" * 201},
                      {"kind": "answer", "text": 123}, {"kind": "report", "text": ""},
                      {"kind": "say", "text": "\x00"}, {"kind": "tool", "text": "output"},
                      {"kind": "say", "text": "x", "streaming": 1}, {"kind": "say", "text": "x", "raw": 1}):
            with self.subTest(kind=value["kind"]), self.assertRaises(ValidationError):
                event("invalid", step_type="speech", speech=value)

    async def test_speech_updates_one_step_and_replays_original_frames(self):
        fields = dict(step_id="speech-a", parent_step_id="delegation", step_type="speech", agent_id="opencode")
        draft = self.store.append(event("draft", **fields, status="running",
                                        speech={"kind": "say", "text": "공개", "streaming": True}))
        stream = self.store.stream(None)
        self.assertEqual(data(await anext(stream))["runs"][0]["steps"], [draft])
        cursor = self.store.cursor
        done = self.store.append(event("done", **fields, status="succeeded",
                                       speech={"kind": "say", "text": "공개 발언", "streaming": False}))
        self.assertEqual(done["first_seq"], draft["seq"])
        self.assertEqual(done["first_index"], 1)
        self.assertEqual(done["parent_step_id"], "delegation")
        self.assertEqual(data(await anext(stream))["event"]["speech"], done["speech"])
        await stream.aclose()
        reconnected = self.store.stream(cursor)
        snapshot = data(await anext(reconnected))
        self.assertEqual(snapshot["runs"][0]["steps"], [done])
        self.assertEqual(snapshot["recent"], [draft, done])
        replay = data(await anext(reconnected))
        self.assertTrue(replay["replay"])
        self.assertEqual(replay["event"], done)
        await reconnected.aclose()

    def test_new_analyst_steps_can_omit_role_while_legacy_runs_remain_unmarked(self):
        self.assertIsNone(self.store.append(event("legacy"))["role"])
        finding = self.store.append(event(
            "finding", "analysis", step_type="thinking", summary="1. MOLD 54%",
        ))
        self.assertEqual(finding["role"], "analyst")
        self.assertEqual(self.store.snapshot()["runs"][1]["finding"], finding)

    def test_handoff_completion_retains_each_steps_own_target(self):
        for step, zone in (("wb", "wire_bond"), ("md", "mold")):
            self.store.append(event(step, step_id=step, step_type="handoff", target_zone=zone))
        self.store.append(event("done", step_id="wb", step_type="handoff", status="succeeded"))
        wb, mold = self.store.snapshot()["runs"][0]["steps"]
        self.assertEqual((wb["target_zone"], mold["target_zone"]), ("wire_bond", "mold"))

    def test_optional_analysis_fields_persist_for_the_same_step(self):
        self.store.append(event("turn-start", stage=1))
        self.assertIsNone(self.store.append(event("turn-done", status="succeeded"))["stage"])
        self.store.append(event("call", step_id="query", step_type="tool", tool_kind="sql", stage=3,
                                artifact={"kind": "sql", "title": "조회", "metrics": {"rows": 0}}))
        closed = self.store.append(event("done", step_id="query", step_type="tool", status="succeeded"))
        self.assertEqual(closed["tool_kind"], "sql")
        self.assertEqual(closed["stage"], 3)
        self.assertEqual(closed["artifact"]["metrics"]["rows"], 0)

    def test_optional_opencode_metadata_and_legacy_shape(self):
        step = dict(step_id="call-a", step_type="tool", parent_step_id="task-b", agent_id="opencode")
        meta = dict(mcp_server="plant_floor_sql", subagent_type="explore",
                    todo_progress={"total": 2, "completed": 1, "titles": ["자료 확인"]})
        self.store.append(event("unrelated", run_id="unrelated"))
        first = self.store.append(event("first", **step, **meta))
        last = self.store.append(event("last", **step, status="succeeded"))
        for name, value in meta.items():
            self.assertEqual(first[name], value)
            self.assertEqual(last[name], value)
        self.assertEqual(last["parent_step_id"], "task-b")
        self.assertEqual(last["first_seq"], first["seq"])
        self.assertEqual(first["first_index"], 2)
        self.assertEqual(last["first_index"], first["first_index"])
        legacy = self.store.append(event("v1", run_id="other", step_type="tool"))
        self.assertNotIn("first_seq", legacy)
        self.assertFalse(meta.keys() & legacy.keys())

    def test_todo_metadata_rejects_invalid_counts_and_unbounded_text(self):
        for progress in [
            {"total": 1, "completed": 2}, {"total": True, "completed": 0},
            {"total": 1, "completed": -1}, {"total": 1, "completed": 0, "titles": ["a" * 81]},
            {"total": 12, "completed": 0, "titles": ["a"] * 7},
            {"total": 2, "completed": 1, "private": "not allowed"},
        ]:
            with self.subTest(progress=progress), self.assertRaises(ValidationError):
                event("todo", todo_progress=progress)

    def test_analysis_fields_validate_nested_metadata_and_utf8_size(self):
        self.assertEqual(event("event", stage=8, artifact={"kind": "verdict", "title": "데이터 이상"}).stage, 8)
        self.assertEqual(event("long-title", artifact={
            "kind": "rag", "title": "가" * 500, "metrics": {"score": -0.2},
        }).artifact.metrics.score, -0.2)
        bad = [
            {"stage": 0}, {"stage": True}, {"stage": 9}, {"tool_kind": "raw"},
            {"artifact": {"kind": "sql", "title": "조회", "raw": "sensitive"}},
            {"artifact": {"kind": "sql", "title": "조회", "items": ["item"] * 7}},
            {"artifact": {"kind": "sql", "title": "조회", "sql": "s" * 301}},
            {"artifact": {"kind": "sql", "title": "조회", "error": "e" * 161}},
            {"artifact": {"kind": "sql", "title": "조회", "metrics": {"rows": -1}}},
            {"artifact": {"kind": "sql", "title": "조회", "metrics": {"score": float("inf")}}},
            {"artifact": {"kind": "sql", "title": "가" * 160, "items": ["가" * 100] * 6}},
        ]
        for fields in bad:
            with self.subTest(fields=list(fields)), self.assertRaises(ValidationError):
                event("event", **fields)


class StaticCacheTests(unittest.TestCase):
    def test_revalidates_html_and_public_files_but_immutably_caches_hashed_assets(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "index.html").write_text("<html>current</html>")
            (root / "manifest.json").write_text("{}")
            assets = root / "assets"
            assets.mkdir()
            (assets / "app-AbCdEf12.js").write_text("// hashed")
            (assets / "logo.svg").write_text("<svg/>")

            static = CachedStaticFiles(directory=root, html=True)

            def cache_control(url, served_file):
                response = static.file_response(
                    str(served_file), os.stat(served_file),
                    {"path": url, "method": "GET", "headers": []},
                )
                return response.headers["cache-control"]

            for url, served_file in (
                ("/", root / "index.html"),
                ("/nested/spa-route", root / "index.html"),
                ("/manifest.json", root / "manifest.json"),
                ("/assets/logo.svg", assets / "logo.svg"),
            ):
                with self.subTest(url=url):
                    self.assertEqual(cache_control(url, served_file), "no-cache")
            self.assertEqual(
                cache_control("/assets/app-AbCdEf12.js", assets / "app-AbCdEf12.js"),
                "public, max-age=31536000, immutable",
            )
