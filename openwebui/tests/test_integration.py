import importlib
import unittest
from unittest.mock import AsyncMock, patch


def toolkit():
    return importlib.import_module('openwebui.tools.backend_anomaly_tools')


class IdentityTests(unittest.TestCase):
    def test_filter_and_tools_share_message_identity(self):
        filters = importlib.import_module('openwebui.functions.agent_office_filter')
        metadata = {'message_id': '2f717a8f-6a04-43b1-ae7f-b50ae1cb1039', 'chat_id': 'chat-1'}
        self.assertEqual(toolkit().office_identity(metadata), ('LOT-2F717A8F', 'chat-1'))
        self.assertEqual(filters.office_identity(dict(metadata)), toolkit().office_identity(metadata))
        fallback = {'chat_id': 'chat-2'}
        self.assertEqual(filters.office_identity(fallback), toolkit().office_identity(fallback))
        self.assertNotEqual(toolkit().office_identity({})[0], toolkit().office_identity({})[0])


class GeneratedToolTests(unittest.IsolatedAsyncioTestCase):
    def test_tool_matches_world_and_template(self):
        from openwebui import build_tool

        self.assertTrue(build_tool.is_current(), "Run python3 openwebui/build_tool.py")

    async def test_glossary_uses_shared_world_and_emits_kinds(self):
        from agent_office_world import World

        module = toolkit()
        tools = module.Tools()
        tools.valves.TOOL_LATENCY_SCALE = 0
        events = []
        with patch.object(module.OfficeRun, "step", side_effect=lambda *args, **fields: events.append((args, fields))):
            result = await tools.glossary_lookup("본드 리프트", __metadata__={"agent_office_day": "2026-12-04"})
        self.assertEqual(result, World("2026-12-04").glossary_lookup("본드 리프트"))
        self.assertEqual([event[0] for event in events], [("tool", "started"), ("tool", "succeeded")])
        self.assertEqual({event[1]["tool_kind"] for event in events}, {"glossary"})
        self.assertEqual(events[-1][1]["artifact"]["kind"], "glossary")


class EngineerReportTests(unittest.IsolatedAsyncioTestCase):
    async def test_strict_json_retries_and_records_each_attempt(self):
        module = toolkit()
        tools = module.Tools()
        office = module.OfficeRun(tools.valves, {}, "wire_bond")
        responses = iter([
            {"content": "앞뒤 마크다운도 거절해야 합니다.```"},
            {"content": '{"verdict":"이상 확인","title":" ","summary":"invalid"}'},
            {"content": '{"verdict":"이상 확인","title":"본드 리프트","summary":"관리 상한 초과 확인"}'},
        ])
        events = []
        with patch.object(tools, "_engineer_complete", new=AsyncMock(side_effect=lambda *a, **k: next(responses))) as completion:
            with patch.object(office, "step", side_effect=lambda *args, **fields: events.append((args, fields))):
                result = await tools._validated_report([], office, None)
        self.assertEqual(completion.await_count, 3)
        self.assertEqual(result.verdict, "이상 확인")
        self.assertEqual([event[0][1] for event in events], ["started", "failed", "started", "succeeded"])
        self.assertEqual(len({event[1]["step_id"] for event in events}), 2)

    async def test_invalid_json_exhausts_budget(self):
        module = toolkit()
        tools = module.Tools()
        office = module.OfficeRun(tools.valves, {}, "wire_bond")
        with patch.object(tools, "_engineer_complete", new=AsyncMock(return_value={"content": "{}"})) as completion:
            with self.assertRaisesRegex(RuntimeError, "유효한 엔지니어 리포트"):
                await tools._validated_report([], office, None)
        self.assertEqual(completion.await_count, 3)

    async def test_handoff_publishes_synthetic_evidence_instead_of_generated_report_text(self):
        module = toolkit()
        tools = module.Tools()
        tools.valves = module.Tools.Valves(HIVE_API_KEY="fixture", TOOL_LATENCY_SCALE=0)
        report = module.EngineerReport(
            verdict="이상 확인", title="비공개 조사 제목", summary="비공개 조사 본문",
        )
        events = []
        with patch.object(tools, "_engineer_complete", new=AsyncMock(return_value={})):
            with patch.object(tools, "_validated_report", new=AsyncMock(return_value=report)):
                with patch.object(module.OfficeRun, "step", side_effect=lambda *args, **fields: events.append((args, fields))):
                    result = await tools.handoff_to_engineer(
                        "wire_bond", "조사 요청", __metadata__={"agent_office_day": "2026-12-05"},
                    )
        self.assertEqual(result["summary"], report.summary)
        public_report = next(fields for args, fields in events if args[0] == "report")
        self.assertIn("WB-03", public_report["summary"])
        self.assertNotIn("비공개", str(public_report))

    async def test_bad_hive_credentials_return_error_report(self):
        module = toolkit()
        tools = module.Tools()
        tools.valves = module.Tools.Valves(ENABLE_OFFICE_EVENTS=False, TOOL_LATENCY_SCALE=0)
        report = await tools.handoff_to_engineer("wire_bond", "근거를 확인해 주세요.")
        self.assertEqual(report["verdict"], "조사 실패")
        self.assertIn("error", report)


class ProvisionTests(unittest.TestCase):
    def test_connection_is_appended_and_can_be_reapplied(self):
        from openwebui import provision

        current = {
            'ENABLE_OPENAI_API': True,
            'OPENAI_API_BASE_URLS': [provision.HIVE_URL, 'https://other.invalid/v1'],
            'OPENAI_API_KEYS': ['fixture-key-1', 'fixture-key-2'],
            'OPENAI_API_CONFIGS': {'0': {'prefix_id': 'existing', 'model_ids': ['other']},
                                   '1': {'enable': False}},
        }
        result = provision.connection_config(current, 'new-fixture-key')
        self.assertEqual(result['OPENAI_API_BASE_URLS'][:2], current['OPENAI_API_BASE_URLS'])
        self.assertEqual(result['OPENAI_API_KEYS'][:2], current['OPENAI_API_KEYS'])
        for index in ('0', '1'):
            self.assertEqual(result['OPENAI_API_CONFIGS'][index], current['OPENAI_API_CONFIGS'][index])
        self.assertEqual(result['OPENAI_API_CONFIGS']['2']['prefix_id'], provision.CONNECTION)
        self.assertEqual(provision.connection_config(result, 'new-fixture-key'), result)
        changed = provision.connection_config(result, 'rotated-fixture-key')
        self.assertEqual(changed['OPENAI_API_KEYS'], ['fixture-key-1', 'fixture-key-2', 'rotated-fixture-key'])


class FilterTests(unittest.IsolatedAsyncioTestCase):
    async def test_stream_emits_each_phase_once_and_closes_on_outlet(self):
        filters = importlib.import_module('openwebui.functions.agent_office_filter')
        filter_plugin = filters.Filter()
        events = []
        filter_plugin._step = lambda metadata, step, status, label, **fields: events.append((step, status, fields.get("stage")))
        metadata = {'message_id': '2f717a8f-6a04-43b1-ae7f-b50ae1cb1039', 'chat_id': 'chat-1'}
        await filter_plugin.inlet({}, metadata)
        for _ in range(2):
            await filter_plugin.stream({'choices': [{'delta': {'reasoning_content': 'internal'}}]}, metadata)
        for _ in range(2):
            await filter_plugin.stream({'choices': [{'delta': {'content': 'visible'}}]}, metadata)
        body = {'messages': [{'role': 'assistant', 'content': 'visible'}]}
        await filter_plugin.outlet(body, metadata)
        await filter_plugin.outlet(body, metadata)
        self.assertEqual(events, [('turn', 'started', 1), ('thinking', 'running', 1),
                                  ('thinking', 'succeeded', 1), ('answer', 'started', 8),
                                  ('answer', 'succeeded', 8), ('turn', 'succeeded', 8)])
