import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import AsyncMock, patch

import httpx

from collector.app import app, EventStore
from collector import studio_mapping as studio
from collector.tests.test_collector import event


class StudioMappingTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, {"AGENT_OFFICE_DATA_DIR": self.temp, "AGENT_OFFICE_ACTIVITY_MAP": "",
            "AGENT_OFFICE_UI_EDIT": "1", "AGENT_OFFICE_DISABLE_DOTENV": "1"}))
        self.store = EventStore()
        self.enterContext(patch.object(app.state, "store", self.store))
        self.enterContext(patch.object(app.state.ask, "url", ""))
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)

    async def test_fallback_inventory_is_grouped_and_uses_only_public_event_fields(self):
        self.store.append(event("evt", step_type="tool", tool_name="plant_docs_lookup", mcp_server="plant_docs",
                                summary="private arguments"))
        fake = AsyncMock()
        fake.__aenter__.return_value.post.side_effect = httpx.ConnectError("private diagnostics")
        with patch.object(app.state.ask, "url", "http://opencode"), patch.object(httpx, "AsyncClient", return_value=fake):
            result = await self.client.get("/studio/tools")
        self.assertEqual(result.status_code, 200, result.text)
        self.assertNotIn("private diagnostics", result.text)
        self.assertEqual(result.json()["source"], "fallback")
        self.assertNotIn("private arguments", result.text)
        self.assertNotIn("Authorization", result.text)
        self.assertCountEqual(result.json()["servers"], ["plant_docs", "plant_catalog", "plant_clickhouse"])
        rows = [(row["server"], row["tool"]) for row in result.json()["tools"]]
        for pair in [(None, "read"), ("plant_docs", "lookup"), ("plant_catalog", "search")]:
            self.assertIn(pair, rows)

    async def test_live_rpc_whitelists_fields_and_caches_descriptions_for_scene(self):
        payload = {"output": {"servers": ["lab"], "tools": [
            {"server": "lab", "tool": "inspect", "description": "outlier check", "headers": "hidden"}]}}
        fake = AsyncMock()
        fake.__aenter__.return_value.post.return_value = httpx.Response(200, json=payload,
            request=httpx.Request("POST", "http://opencode/api/rpc/agent-office-tools/list"))
        with patch.object(app.state.ask, "url", "http://opencode"), patch.object(httpx, "AsyncClient", return_value=fake):
            result = await self.client.get("/studio/tools")
            self.assertEqual(result.json()["source"], "opencode")
            self.assertNotIn("hidden", result.text)
            self.assertEqual(studio.tool_descriptions()["lab:inspect"], "outlier check")

    async def test_ordered_mapping_validates_activity_and_preserves_last_save(self):
        url = "/studio/mapping"
        rules = [{"match": "keyword:select", "activity": "terminal"}, {"match": "*", "activity": "other"}]
        result = await self.client.put(url, json={"rules": rules})
        self.assertEqual(result.status_code, 200)
        previous = (await self.client.get(url)).json()
        self.assertEqual(previous["rules"], rules)
        conflict = await self.client.put(url, json={"rules": [], "revision": "stale"})
        self.assertEqual(conflict.status_code, 409)
        for bad in [{"match": "keyword:", "activity": "other"}, {"match": "x", "activity": "invalid"}]:
            self.assertEqual((await self.client.put(url,json={"rules":[bad]})).status_code,422)
        with patch.dict(os.environ, {"AGENT_OFFICE_UI_EDIT":"0"}):
            for endpoint, body in [(url, {"rules":[]}), ("/studio/activities", {"activities":[]})]:
                self.assertEqual((await self.client.put(endpoint,json=body)).status_code,403)
        self.assertEqual(json.loads((Path(self.temp)/"activity-map.json").read_text())["rules"], rules)

    async def test_custom_activity_and_au_binding_persist_and_cannot_remove_used_activity(self):
        url = "/studio/activities"
        before = await self.client.get(url)
        self.assertEqual(before.status_code,200,before.text)
        items = before.json()["activities"]
        self.assertEqual(len(items),9)
        new = {"id":"fab-study", "label":"팹 분석", "chat_verb":"샘플 검토", "zone":"cleanroom",
               "places":["tag:pkg","type:queryTool"], "motion":"inspect_crouch"}
        saved = await self.client.put(url,json={"activities":[*items,new]})
        self.assertEqual(saved.status_code,200,saved.text)
        self.assertEqual((await self.client.get(url)).json()["activities"][-1],new)
        self.assertEqual((await self.client.put("/studio/mapping",json={"rules":[{"match":"fab:*","activity":"fab-study"}]})).status_code,200)
        self.assertEqual((await self.client.put(url,json={"activities":items})).status_code,422)
        config = (await self.client.get("/office/config")).json()
        self.assertEqual(config["catalog"][-1]["places"],new["places"])
