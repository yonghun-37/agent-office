import asyncio
import inspect
import json
import unittest
from queue import Queue
from types import SimpleNamespace
from unittest.mock import patch

from openwebui.functions.agent_office_filter import office_identity
from openwebui.instrumentation import external, office
from poc.collector.app import Event


class InstrumentationTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.events = Queue()
        patcher = patch.object(office, "_OFFICE_EVENTS", self.events)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.meta = {"chat_id": "chat-demo", "message_id": "fabc-a2cd-8192", "user_id": "hidden-user"}

    def records(self):
        events = []
        while not self.events.empty():
            event = json.loads(self.events.get_nowait())
            Event.model_validate(event)
            events.append(event)
        return events

    async def test_workspace_injection_concurrent_ids_and_privacy(self):
        class Tools:
            @office.office_tool(kind="catalog", label="카탈로그 조회")
            async def lookup(self, secret: str, __metadata__=None):
                await asyncio.sleep(0)
                return {"result": secret}

        tool = Tools().lookup
        self.assertTrue(inspect.iscoroutinefunction(tool))
        self.assertIn("__metadata__", inspect.signature(tool).parameters)
        values = await asyncio.gather(*(tool("private-value", __metadata__=self.meta) for _ in range(2)))
        self.assertEqual(values, [{"result": "private-value"}] * 2)
        events = self.records()
        self.assertEqual([e["status"] for e in events], ["started", "started", "succeeded", "succeeded"])
        self.assertEqual({(e["run_id"], e["session_id"]) for e in events}, {office_identity(self.meta)})
        ids = {e["step_id"] for e in events}
        self.assertEqual(len(ids), 2)
        for step_id in ids:
            self.assertEqual([e["status"] for e in events if e["tool_call_id"] == step_id], ["started", "succeeded"])
        for secret in ("hidden-user", "private-value"):
            self.assertNotIn(secret, str(events))

    def test_public_names_and_labels_fit_collector_bounds(self):
        @office.office_tool(kind="unmapped", name="n" * 300, label="표" * 300)
        def lookup(__metadata__=None):
            return "ok"

        self.assertEqual(lookup(self.meta), "ok")
        events = self.records()
        self.assertEqual(len(events), 2)
        for event in events:
            self.assertEqual(event["tool_name"], "n" * 128)
            self.assertEqual(event["label"], "표" * 160)
            self.assertNotIn("tool_kind", event)
        self.assertEqual(events[-1]["artifact"]["title"], "표" * 160)
        self.assertEqual(events[-1]["artifact"]["kind"], "tool")

    async def test_fail_open_and_cancel(self):
        @office.office_tool()
        async def f(result, __metadata__=None):
            if isinstance(result, BaseException):
                raise result
            return result

        for exc, state in [(ValueError("private-error"), "failed"), (asyncio.CancelledError(), "cancelled")]:
            with self.assertRaises(type(exc)) as observed:
                await f(exc, self.meta)
            self.assertIs(observed.exception, exc)
            events = self.records()
            self.assertEqual(events[-1]["status"], state)
            self.assertNotIn("private-error", str(events))
        full = Queue(maxsize=1)
        full.put_nowait(None)
        with patch.object(office, "_OFFICE_EVENTS", full):
            self.assertEqual(await asyncio.wait_for(f(5, self.meta), 1), 5)
        self.assertEqual(await f({"error": "private-error"}, self.meta), {"error": "private-error"})
        self.assertEqual(self.records()[-1]["status"], "failed")

    def test_step_and_sync_function_support_local_filter_fallback(self):
        meta = {"chat_id": "fallback"}
        run_id, session_id = office_identity(meta)
        with office.office_step(meta, "query", tool_kind="sql", label="집계") as evidence:
            evidence.update(rows=3, rows_scanned=300, sql="private-sql")
        events = self.records()
        self.assertEqual((events[-1]["run_id"], events[-1]["session_id"]), (run_id, session_id))
        self.assertEqual(events[-1]["artifact"]["metrics"]["rows"], 3)
        self.assertNotIn("private-sql", str(events))

        @office.office_tool()
        def simple(__metadata__=None):
            return 42

        self.assertEqual(simple(__metadata__=meta), 42)
        self.assertEqual(len(self.records()), 2)
        self.assertEqual(simple(), 42)
        self.assertFalse(self.records())

    async def test_asgi_status_and_forwarded_headers_only(self):
        async def app(scope, receive, send):
            await send({"type": "http.response.start", "status": 422, "headers": []})
            await send({"type": "http.response.body", "body": b"private-error"})

        handler = external.OfficeOpenAPI(app, operations={("GET", "/lookup"): {"name": "lookup", "tool_kind": "rag"}})
        async def send(message):
            pass
        headers = [(b"x-openwebui-chat-id", b"chat-demo"), (b"x-openwebui-message-id", b"fabc-a2cd-8192"),
                   (b"authorization", b"private-header")]
        scope = {"type": "http", "path": "/lookup", "method": "GET", "headers": headers}
        await handler(scope, None, send)
        events = self.records()
        self.assertEqual(events[-1]["status"], "failed")
        self.assertEqual((events[-1]["run_id"], events[-1]["session_id"]), office_identity(self.meta))
        self.assertNotIn("private-", str(events))
        await handler({**scope, "headers": headers[:1]}, None, send)
        await handler({**scope, "path": "/openapi.json"}, None, send)
        self.assertFalse(self.records())

    async def test_mcp_injected_context_and_custom_header_names(self):
        from starlette.datastructures import Headers

        @external.office_mcp_tool(tool_kind="rag")
        async def search(term, ctx):
            return term

        with patch.dict("os.environ", {"FORWARD_SESSION_INFO_HEADER_CHAT_ID": "X-Chat",
                                       "FORWARD_SESSION_INFO_HEADER_MESSAGE_ID": "X-Message"}):
            for message, expected in (("fabc-a2cd-8192", 2), ("{{MESSAGE_ID}}", 0)):
                headers = Headers({"X-Chat": "chat-demo", "X-Message": message})
                ctx = SimpleNamespace(request_context=SimpleNamespace(request=SimpleNamespace(headers=headers)))
                self.assertEqual(await search("private", ctx), "private")
                events = self.records()
                self.assertEqual(len(events), expected)
                if expected:
                    self.assertEqual((events[-1]["run_id"], events[-1]["session_id"]), office_identity(self.meta))
        self.assertEqual(await search("unchanged", None), "unchanged")
        self.assertFalse(self.records())
