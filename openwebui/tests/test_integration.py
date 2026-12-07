import importlib
import unittest
from unittest.mock import patch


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

        self.assertFalse(hasattr(toolkit().Tools, "handoff_to_engineer"))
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
                                  ('thinking', 'succeeded', 1), ('thinking', 'succeeded', 6), ('answer', 'started', 7),
                                  ('answer', 'succeeded', 7), ('turn', 'succeeded', 7)])

    async def test_outlet_emits_only_the_declared_verdict_and_summary(self):
        filters = importlib.import_module('openwebui.functions.agent_office_filter')
        for verdict in ("이상 확인", "이상 없음", "데이터 이상"):
            with self.subTest(verdict=verdict):
                plugin = filters.Filter()
                events = []
                plugin._step = lambda metadata, step, status, label, **fields: events.append((step, status, fields))
                metadata = {}
                await plugin.inlet({}, metadata)
                await plugin.outlet({"messages": [{"role": "assistant", "content":
                    f"<details>판정: 이상 없음</details>\n**판정:** {verdict}\n"
                    "의심 공정: WIRE BOND\n근거 요약: 최신 SPC와 대조했다.\n\n| 추가 근거 |"
                }]}, metadata)
                step = next(fields for kind, status, fields in events if (kind, status) == ("answer", "succeeded"))
                self.assertEqual(step["stage"], 7)
                self.assertEqual(step["artifact"], {"kind": "verdict", "title": verdict,
                                                    "items": ["WIRE BOND", "최신 SPC와 대조했다."]})
                self.assertEqual(step["summary"], "WIRE BOND · 최신 SPC와 대조했다.")

    async def test_reasoning_and_evidence_table_alone_do_not_stamp_a_verdict(self):
        filters = importlib.import_module('openwebui.functions.agent_office_filter')
        plugin = filters.Filter()
        events = []
        plugin._step = lambda metadata, step, status, label, **fields: events.append(fields)
        metadata = {}
        await plugin.inlet({}, metadata)
        await plugin.outlet({"messages": [{"role": "assistant", "content":
            "<details>\n판정: 이상 없음\n</details>\n| 과거 판정 | 이상 확인 |"
        }]}, metadata)
        self.assertFalse(any(fields.get("artifact") for fields in events))
