import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import httpx

from collector.app import app
from collector.ask import AskService


class TeamTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "roster.json"
        self.enterContext(patch.dict(os.environ, {"AGENT_OFFICE_TEAM_ROSTER": str(self.path),
                                                  "AGENT_OFFICE_OPENCODE_AGENT": ""}))
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)
        self.member = {"name": "quality-lead", "role": "leader", "model_alias": "fast",
                       "model_id": "hive/vendor/model", "tools": ["read", "quality_*"], "delegates_to": []}

    def write(self, **member):
        self.path.write_text(json.dumps({"default_agent": "quality-lead", "providers": {"private": True},
                                         "agents": [self.member | member]}))

    async def test_team_projects_only_display_fields_and_selects_default_for_ask(self):
        self.write(headers={"Authorization": "private"}, prompt="/private/file.md")
        response = await self.client.get("/team")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"default_agent": "quality-lead", "agents": [self.member]})
        with patch.dict(os.environ, {"AGENT_OFFICE_OPENCODE_AGENT": "external-default"}):
            self.assertEqual(AskService().agent, "quality-lead")

    async def test_missing_roster_is_an_empty_office(self):
        self.assertEqual((await self.client.get("/team")).json(), {"default_agent": None, "agents": []})
        with patch.dict(os.environ, {"AGENT_OFFICE_OPENCODE_AGENT": "remote-lead"}):
            self.assertEqual(AskService().agent, "remote-lead")

    async def test_malformed_roster_does_not_leak_raw_values(self):
        for member in ({"model_id": "https://name:private@host/model"}, {"tools": ["/private/secret.key"]}):
            self.write(**member)
            response = await self.client.get("/team")
            self.assertEqual(response.status_code, 503)
            self.assertNotIn("private", response.text)
