import json
import unittest
from copy import deepcopy
from unittest.mock import patch
from queue import Queue

from openwebui.functions import agent_office_filter as module
from poc.collector.app import Event


class CompanyFilterTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.queue = Queue()
        patcher = patch.object(module, "_EVENTS", self.queue)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.plugin = module.Filter()
        self.meta = {"message_id": "aa33bb44-01", "chat_id": "c",
                     "tool_ids": ["server:mcp:kb"],
                     "tools": {"warehouse": {"tool_id": "server:factory"},
                               "kb_search": {"type": "mcp"},
                               "catalog_search": {"tool_id": "agent_office_backend_anomaly_tools"}}}
        await self.plugin.inlet({"model": "corp"}, self.meta)

    def events(self):
        result = []
        while not self.queue.empty():
            _, e = self.queue.get_nowait()
            Event.model_validate(e)
            self.assertFalse({"mcp_server", "subagent_type", "todo_progress"} & e.keys())
            if e["step_type"] == "tool":
                result.append(e)
        return result

    async def delta(self, name, call_id):
        frame = {"choices": [{"delta": {"tool_calls": [{"index": 0, "id": call_id,
                  "function": {"name": name, "arguments": ""}}]}}]}
        original = deepcopy(frame)
        self.assertEqual(await self.plugin.stream(frame, self.meta), original)

    async def observe(self, name, call_id, args, result):
        output = [{"type": "function_call", "call_id": call_id, "name": name,
                   "arguments": json.dumps(args)}, {"type": "function_call_output",
                   "call_id": call_id, "output": [{"type": "input_text", "text": result}]}]
        body = {"messages": [{"role": "assistant", "id": "old", "output": [
                    {"type": "function_call", "name": "obsolete", "call_id": "old"}]},
                {"role": "assistant", "id": self.meta["message_id"], "content": "OK", "output": output}]}
        self.assertEqual(await self.plugin.outlet(deepcopy(body), self.meta), body)

    async def test_live_request_result_and_outlet_are_one_step(self):
        self.plugin.valves.TOOL_KIND_MAP = '[{"pattern":"factory:w*","tool_kind":"sql","label":"조회"}]'
        await self.plugin.request({"messages": []}, self.meta)
        await self.delta("warehouse", "a")
        events = self.events()
        self.assertEqual([(e["tool_kind"], e["label"]) for e in events], [("sql", "조회")])
        args = {"sql": "select * from fab.private_table", "apikey": "secretargument"}
        body = {"messages": [{"role": "user", "content": "run"}, {"role": "assistant", "tool_calls": [
            {"id": "a", "function": {"name": "warehouse", "arguments": json.dumps(args)}}]},
            {"role": "tool", "tool_call_id": "a", "content": '{"password":"secrethere","result":"ok"}'}]}
        await self.plugin.request(body, self.meta)
        await self.observe("warehouse", "a", args, "OK")
        done = self.events()
        self.assertEqual([e["status"] for e in done], ["succeeded"])
        self.assertEqual(done[0]["step_id"], events[0]["step_id"])
        for private in ["private_table", "secretargument", "secrethere"]:
            self.assertNotIn(private, str(done))

    async def test_regex_mcp_linkage_and_size(self):
        self.plugin.valves.TOOL_KIND_MAP = '[{"pattern":"re:^kb:sear","tool_kind":"rag","label":"문서 검색"}]'
        self.plugin.valves.INCLUDE_RESULT_PREVIEW = True
        result = 'Authorization: Bearer PRIVATE123 password="secret here" ' + "결과" * 5000
        await self.observe("kb_search", "mcp", {}, result)
        events = self.events()
        self.assertEqual([e["status"] for e in events], ["started", "succeeded"])
        self.assertEqual(events[-1]["label"], "문서 검색")
        self.assertIn(str(len(result)), events[-1]["summary"])
        self.assertNotIn("PRIVATE123", str(events))
        self.assertNotIn("secret here", str(events))
        self.assertEqual(events[-1]["run_id"], "LOT-AA33BB44")

    async def test_custom_kind_retains_the_tool_name_without_changing_v1(self):
        self.plugin.valves.TOOL_KIND_MAP = (
            '[{"pattern":"spc_chart_*","tool_kind":"spc","label":"SPC 관리도 조회"}]'
        )
        self.plugin.valves.INCLUDE_SQL_TEXT = True
        await self.observe("spc_chart_query", "spc", {"sql": "SELECT * FROM fab.orders"}, "OK")
        events = self.events()
        self.assertEqual([e["status"] for e in events], ["started", "succeeded"])
        self.assertEqual(len({e["step_id"] for e in events}), 1)
        for event in events:
            self.assertEqual(event["tool_name"], "spc_chart_query")
            self.assertEqual(event["label"], "SPC 관리도 조회")
            self.assertNotIn("tool_kind", event)
            self.assertEqual(event["artifact"]["kind"], "tool")
            self.assertNotIn("sql", event["artifact"])

    async def test_rich_and_unrelated_tool_with_similar_name(self):
        self.plugin.valves.RICH_TOOL_PATTERNS = '["kb:*"]'
        self.meta["tools"]["catalog_search_external"] = {"tool_id": "server:factory"}
        for n in ["kb_search", "catalog_search", "catalog_search_external"]:
            await self.delta(n, n)
        self.assertEqual([e["tool_name"] for e in self.events()], ["catalog_search_external"])

    async def test_sql_opt_in_keeps_table_and_masks_literals(self):
        self.plugin.valves.INCLUDE_SQL_TEXT = True
        await self.observe("clickhouse_query", "sql", {"sql": "select * from fab.a where key='private' -- SECRET"}, "Error: failed")
        events = self.events()
        self.assertEqual(events[-1]["status"], "failed")
        sql = events[-1]["artifact"]["sql"]
        self.assertIn("fab.a", sql)
        self.assertNotIn("private", sql)
        self.assertNotIn("SECRET", sql)

    async def test_legacy_sources_only_and_repeated_calls(self):
        source = {"tool_result": True, "source": {"name": "server:openapi:factory/warehouse"},
                  "metadata": [{"parameters": {"x": 1}}], "document": ["abc"]}
        self.meta.update(params={"function_calling": "legacy"}, sources=[{"document": ["private"]}, source, source])
        await self.plugin.request({}, self.meta)
        await self.plugin.request({}, self.meta)
        events = self.events()
        self.assertEqual([e["status"] for e in events], ["started", "succeeded"] * 2)
        self.assertEqual(len({e["step_id"] for e in events}), 2)

    async def test_older_stream_next_body_and_source_frame(self):
        # 0.6.43 has no request hook. The first provider delta of the NEXT round includes the request body.
        await self.delta("warehouse", "legacy-native")
        old_body = {"messages": [{"role": "user", "content": "x"}, {"role": "assistant", "tool_calls": [
            {"id": "legacy-native", "function": {"name": "warehouse", "arguments": "{}"}}]},
            {"role": "tool", "tool_call_id": "legacy-native", "content": "ok"}]}
        await self.plugin.stream({"choices": []}, self.meta, __body__=old_body)
        await self.plugin.stream({"sources": [{"tool_result": True, "source": {"name": "doc_search"},
                                              "document": ["ok"]}]}, self.meta)
        self.assertEqual([e["status"] for e in self.events()], ["started", "succeeded"] * 2)

    async def test_unrecognized_hook_shapes_preserve_chat(self):
        self.plugin.valves.TOOL_KIND_MAP = '{"wrong": "shape"}'
        for frame in (b'data: {}', {"choices": [None]}, {"item": []}, {"choices": [
                {"delta": {"tool_calls": ["malformed", {"function": None}]}}]}):
            self.assertIs(await self.plugin.stream(frame, self.meta), frame)
        await self.plugin.request({"messages": [None]}, self.meta)
        await self.plugin.request({"messages": [None]}, self.meta)
        self.assertEqual(self.events(), [])

    async def test_sql_preview_from_complete_stream_arguments(self):
        self.plugin.valves.INCLUDE_SQL_TEXT = True
        frame = {"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "s", "function": {
            "name": "clickhouse_query", "arguments": '{"sql":"SELECT * FROM fab.anomaly_mart"}'}}]},
            "finish_reason": "tool_calls"}]}
        await self.plugin.stream(frame, self.meta)
        self.assertEqual(self.events()[0]["artifact"]["sql"], "SELECT * FROM fab.anomaly_mart")

    async def test_preview_redacts_oauth_secret_and_url_credentials(self):
        self.plugin.valves.INCLUDE_RESULT_PREVIEW = True
        result = '{"endpoint":"https://admin:PRIVATE@office.invalid","client_secret":"PRIVATE"}'
        await self.observe("catalog_search_external", "secrets", {}, result)
        e = self.events()[-1]
        self.assertNotIn("PRIVATE", e["summary"])
        self.assertIn("redacted", e["summary"])

    async def test_replayed_outlet_reuses_collector_event_ids(self):
        await self.observe("warehouse", "repeat", {}, "ok")
        expected = [e["event_id"] for e in self.events()]
        self.meta.pop("agent_office_filter_state")
        await self.plugin.inlet({}, self.meta)
        await self.observe("warehouse", "repeat", {}, "ok")
        self.assertEqual([e["event_id"] for e in self.events()], expected)
