import asyncio
import contextlib
import io
import json
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from fastapi.routing import APIRoute
from pydantic import ValidationError

from collector import app as collector
from collector.tests.test_collector import data, event


BASE = datetime(2026, 1, 1, tzinfo=timezone.utc)


class TimingTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.store = collector.EventStore(replay_size=2)

    def submit(self, name, times, received):
        for index, (occurred, arrived) in enumerate(zip(times, received, strict=True)):
            step = "turn" if index in (0, len(times) - 1) else "tool"
            status = "succeeded" if index == len(times) - 1 else "started"
            outgoing = event(
                f"{name}-{index}", name, occurred_at=BASE + timedelta(seconds=occurred),
                step_type=step, status=status, summary="private preview",
                artifact={"kind": "sql", "title": "private label", "sql": "private query"},
            )
            with patch("collector.app.datetime", wraps=datetime) as clock:
                clock.now.return_value = BASE + timedelta(seconds=arrived)
                self.store.append(outgoing)

    async def debug(self):
        endpoint = next((route.endpoint for route in collector.app.routes
                         if isinstance(route, APIRoute) and route.path == "/debug/runs" and "GET" in route.methods), None)
        self.assertIsNotNone(endpoint, "collector must expose read-only run diagnostics")
        with patch.object(collector, "store", self.store):
            return await endpoint()

    async def test_delta_includes_first_receipt_time_after_duplicate_and_replay(self):
        cursor = self.store.cursor
        outgoing = event("first", occurred_at=BASE)
        with patch("collector.app.datetime", wraps=datetime) as clock:
            clock.now.return_value = BASE + timedelta(seconds=1)
            self.store.append(outgoing)
            clock.now.return_value = BASE + timedelta(seconds=10)
            self.store.append(outgoing)
        stream = self.store.stream(cursor)
        await anext(stream)
        replay = data(await anext(stream))
        await stream.aclose()
        self.assertIn("received_at", replay)
        self.assertEqual(datetime.fromisoformat(replay["received_at"]), BASE + timedelta(seconds=1))
        self.assertNotIn("received_at", replay["event"])
        with self.assertRaises(ValidationError):
            event("spoof", received_at=BASE)

    async def test_idle_stream_pings_without_advancing_cursor(self):
        response = await collector.stream(None)
        self.assertEqual(response.headers["x-accel-buffering"], "no")
        self.assertEqual(response.headers["cache-control"], "no-cache")
        stream = self.store.stream(None)
        await anext(stream)
        cursor = self.store.cursor

        async def elapse(waiting, timeout):
            waiting.close()
            self.assertEqual(timeout, 15)
            raise asyncio.TimeoutError

        with patch.object(asyncio, "wait_for", elapse):
            self.assertEqual(await anext(stream), ": ping\n\n")
        self.assertEqual(self.store.cursor, cursor)
        await stream.aclose()

    async def test_recent_run_counts_retries_once_and_spans_include_evicted_events(self):
        self.submit("lot", [0, 4, 2], [0, 1, 3])
        self.store.append(event("lot-2", "lot"))
        result = await self.debug()
        row, = result["runs"]
        self.assertEqual(row["run_id"], "lot")
        self.assertEqual((row["event_count"], row["occurred_span_s"], row["received_span_s"]), (3, 4, 3))
        self.assertNotIn("private", json.dumps(result))

    async def test_failed_run_without_tool_events_gets_first_verdict(self):
        for index, (step, status, second) in enumerate([
            ("turn", "started", 0), ("turn", "failed", 2.5),
        ]):
            outgoing = event(f"failed-{index}", "failed", occurred_at=BASE + timedelta(seconds=second),
                             step_type=step, status=status)
            with patch("collector.app.datetime", wraps=datetime) as clock:
                clock.now.return_value = BASE + timedelta(seconds=second)
                self.store.append(outgoing)
        payload = await self.debug()
        from collector import diagnose

        output = io.StringIO()
        with contextlib.redirect_stdout(output), patch.object(
            diagnose, "urlopen", return_value=io.BytesIO(json.dumps(payload).encode())
        ):
            diagnose.main(["--run", "failed"])
        self.assertIn("도구가 실행되지 않고 끝남", output.getvalue())
        self.assertNotIn("private", output.getvalue())

    async def test_cli_verdicts_cover_terminal_cluster_upstream_and_sustained_arrivals(self):
        cases = [
            ("collapsed", [0, .02, .08], [0, .05, .1], "필터가 응답이 끝난 뒤 한꺼번에 보냄"),
            ("terminal", [0, 20, 20.01, 20.03], [0, 20.1, 20.2, 20.3], "필터가 응답이 끝난 뒤 한꺼번에 보냄"),
            ("spread", [0, 2, 5], [0, 2, 5], "수집기까지는 정상(실시간 수신) → 화면이 한꺼번에 바뀐다면 브라우저까지의 프록시 버퍼링 확인"),
            ("upstream", [0, 2, 5], [0, .01, .03], "수집기 도착 전에"),
            ("short", [0, 1], [0, 1], "정상"),
        ]
        for name, times, received, expected in cases:
            self.store = collector.EventStore()
            self.submit(name, times, received)
            self.submit("different-run", [0, 1], [0, 1])
            payload = await self.debug()
            from collector import diagnose

            output = io.StringIO()
            url = "http://127.0.0.1:8888/office"
            with contextlib.redirect_stdout(output), patch.object(
                diagnose, "urlopen", return_value=io.BytesIO(json.dumps(payload).encode())
            ):
                diagnose.main(["--url", url, "--run", name])
            report = output.getvalue()
            with self.subTest(name=name):
                self.assertIn(expected, report)
                self.assertNotIn("different-run", report)
                if name == "spread":
                    self.assertIn(f"curl -N {url}/stream", report)
                self.assertNotIn("private", report)
