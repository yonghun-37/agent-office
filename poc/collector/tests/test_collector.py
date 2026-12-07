import asyncio
import json
import unittest
from datetime import datetime, timezone

from pydantic import ValidationError

from collector.app import Event, EventStore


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
