import json
import os
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

from openwebui import provision as p


class WorkspaceAPI:
    def __init__(self):
        self.model = {"id": "existing/model", "name": "Original", "base_model_id": "upstream",
                      "params": {"system": "existing prompt"}, "is_active": False,
                      "access_grants": [{"id": "original"}], "write_access": True,
                      "meta": {"filterIds": ["other"], "toolIds": ["existing-tool"], "tags": ["work"]}}
        self.function = None
        self.valves = {"INCLUDE_RESULT_PREVIEW": True, "TOOL_KIND_MAP": "[{}]"}
        self.writes = []
        self.registry = {}

    def json(self, path, payload=None, **kwargs):
        function = p.plugin_paths()[1]
        if payload is not None:
            self.writes.append(path)
        if path == "/api/v1/models/model?id=existing%2Fmodel":
            return deepcopy(self.model)
        if path == "/api/models":
            self.registry = {"id": self.model["id"], "info": deepcopy(self.model)}
            return {"data": [self.registry]}
        if path == "/api/v1/functions/list":
            return [self.function] if self.function else []
        if path == "/api/v1/functions/create":
            self.function = dict(payload, is_active=False, is_global=False)
        elif path == function + "/toggle":
            self.function["is_active"] = not self.function["is_active"]
        elif path == function + "/valves":
            return deepcopy(self.valves)
        elif path == function + "/valves/update":
            self.valves = deepcopy(payload)
            return self.valves
        elif path == "/api/v1/models/model/update":
            self.model = deepcopy(payload)
            return self.model
        elif path != function:
            raise AssertionError(f"Unexpected request: {path}")
        return deepcopy(self.function)


class DeploymentSettingsTests(unittest.TestCase):
    def test_collector_url_from_root_env_can_be_overridden(self):
        from poc.collector import settings
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {}, clear=True):
            path = Path(tmp) / ".env"
            path.write_text("PORT=8940\nAGENT_OFFICE_COLLECTOR_URL='https://test.example/collect'\n")
            with patch.object(settings, "ROOT_ENV", path):
                self.assertEqual(p.collector_url(), "https://test.example/collect")
                os.environ["AGENT_OFFICE_COLLECTOR_URL"] = "https://override.example"
                self.assertEqual(p.collector_url(), "https://override.example")

    def test_temporary_e2e_restores_each_previous_collector(self):
        from openwebui.e2e import temporary_collector

        tool, function = p.plugin_paths()
        original = {tool: {"COLLECTOR_URL": "http://tools:8940", "custom": 7},
                    function: {"COLLECTOR_URL": "http://filters:8941", "custom": 4}}
        values = deepcopy(original)

        class Api:
            def json(self, path, payload=None):
                plugin, _, operation = path.partition("/valves")
                if path == plugin:
                    return {"meta": {p.MARKER: True}}
                if operation == "/update":
                    values[plugin] = deepcopy(payload)
                return deepcopy(values[plugin])

        with self.assertRaisesRegex(RuntimeError, "chat failed"):
            with temporary_collector(Api(), "http://isolated:8942"):
                self.assertTrue(all(v["COLLECTOR_URL"] == "http://isolated:8942" for v in values.values()))
                raise RuntimeError("chat failed")
        self.assertEqual(values, original)


class FilterOnlyTests(unittest.TestCase):
    def test_merges_existing_filter_list_without_replacing_model_settings(self):
        api = WorkspaceAPI()
        original = deepcopy(api.model)
        p.provision_filter(api, "existing/model", "http://collector:8940")
        expected = original["meta"] | {"filterIds": ["other", p.FILTER_ID]}
        self.assertEqual(api.model, original | {"meta": expected})
        self.assertEqual(api.valves, {"INCLUDE_RESULT_PREVIEW": True, "TOOL_KIND_MAP": "[{}]",
                                     "COLLECTOR_URL": "http://collector:8940"})
        api.writes.clear()
        p.provision_filter(api, "existing/model", "http://collector:8940")
        self.assertEqual(api.writes, [])

    def test_attachment_refreshes_active_http_worker_registry(self):
        api = WorkspaceAPI()
        api.model["is_active"] = True
        p.provision_filter(api, "existing/model", "http://collector:8940")
        self.assertEqual(api.registry["info"]["meta"]["filterIds"], ["other", p.FILTER_ID])

    def test_missing_or_readonly_model_stops_before_writing(self):
        for model in [None, {"id": "existing/model", "write_access": False}]:
            api = WorkspaceAPI()
            api.model = model
            with self.assertRaises(RuntimeError):
                p.provision_filter(api, "existing/model", "http://collector:8940")
            self.assertEqual(api.writes, [])

    def test_unmanaged_or_global_function_stops_before_writing(self):
        for meta, is_global in [({}, False), ({p.MARKER: True}, True)]:
            api = WorkspaceAPI()
            api.function = {"id": p.FILTER_ID, "meta": meta, "is_global": is_global}
            with self.assertRaises(RuntimeError):
                p.provision_filter(api, "existing/model", "http://collector:8940")
            self.assertEqual(api.writes, [])

    def test_export_and_filter_dry_run_are_offline(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(p, "Api", side_effect=AssertionError), \
                patch.object(p, "webui_settings", side_effect=AssertionError), \
                patch.object(p, "read_hive_key", side_effect=AssertionError):
            with patch("sys.argv", ["provision.py", "--export", tmp, "--collector-url", "https://collector.test"]):
                self.assertEqual(p.main(), 0)
            self.assertEqual({f.name for f in Path(tmp).iterdir()}, {"agent_office_filter.py", "valves.json"})
            self.assertEqual((Path(tmp) / "agent_office_filter.py").read_bytes(),
                             (p.HERE / "functions" / "agent_office_filter.py").read_bytes())
            valves = json.loads((Path(tmp) / "valves.json").read_text())
            from openwebui.functions.agent_office_filter import Filter
            self.assertEqual(valves, Filter.Valves(COLLECTOR_URL="https://collector.test").model_dump())
            self.assertFalse(valves["INCLUDE_SQL_TEXT"])
            self.assertFalse(valves["INCLUDE_RESULT_PREVIEW"])
            with patch("sys.argv", ["provision.py", "--filter-only", "--model", "existing/model", "--dry-run"]):
                self.assertEqual(p.main(), 0)
