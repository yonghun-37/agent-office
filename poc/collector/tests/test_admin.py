import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx

from collector.app import admin_authorized, app


class AdminTokenTests(unittest.TestCase):
    def test_only_exact_token_matches_when_configured(self):
        for expected, supplied, allowed in (("", "", True), ("abc", "", False), ("abc", "ab", False),
                                           ("abc", "ABC", False), ("abc", "abc ", False), ("abc", "abc", True)):
            with self.subTest(expected=expected, supplied=supplied), patch.dict(
                os.environ, {"AGENT_OFFICE_ADMIN_TOKEN": expected}
            ):
                self.assertEqual(admin_authorized({"x-admin-token": supplied}), allowed)


class AdminAccessTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {
            "AGENT_OFFICE_ADMIN_TOKEN": "configured-test-token",
            "AGENT_OFFICE_UI_EDIT": "1",
            "AGENT_OFFICE_DATA_DIR": str(self.root),
            "AGENT_OFFICE_DISABLE_DOTENV": "1",
        }))
        self.headers = {"X-Admin-Token": "configured-test-token"}
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)

    async def test_admin_document_and_viewer_are_independent(self):
        web = self.root / "dist"
        web.mkdir()
        (web / "index.html").write_text("<title>office app</title>")
        with patch("collector.app.dist", web):
            for path in ("/admin", "/admin/"):
                for attempt in ({}, {"X-Admin-Token": "wrong"}):
                    denied = await self.client.get(path, headers=attempt)
                    self.assertEqual(denied.status_code, 401)
                    self.assertIn('type="password"', denied.text)
                    self.assertNotIn("<title>office app</title>", denied.text)
                    self.assertNotIn("configured-test-token", denied.text)
                    self.assertEqual(denied.headers["cache-control"], "no-store")
                allowed = await self.client.get(path, headers=self.headers)
                self.assertEqual(allowed.status_code, 200)
                self.assertIn("<title>office app</title>", allowed.text)
                self.assertEqual(allowed.headers["cache-control"], "no-store")
            with patch.dict(os.environ, {"AGENT_OFFICE_ADMIN_TOKEN": ""}):
                self.assertEqual((await self.client.get("/admin")).status_code, 200)
        for path in ("/office/config", "/office/layout", "/studio/mapping"):
            self.assertEqual((await self.client.get(path)).status_code, 200)

    async def test_token_checked_before_body_and_mutations(self):
        for method, path in (
            ("PUT", "/office/config"), ("PUT", "/office/layout"), ("PUT", "/studio/mapping"),
            ("POST", "/studio/agents/preview"), ("DELETE", "/studio/providers/any"),
            ("POST", "/office/future"), ("DELETE", "/office/future"),
        ):
            with self.subTest(method=method, path=path):
                for supplied in ({}, {"X-Admin-Token": "wrong"}):
                    response = await self.client.request(method, path, headers=supplied, content=b"bad")
                    self.assertEqual(response.status_code, 401)
                    self.assertNotIn("configured-test-token", response.text)
        self.assertEqual(list(self.root.iterdir()), [])
        layout = {"version": 1, "items": {}}
        valid = await self.client.put("/office/layout", json=layout, headers=self.headers)
        self.assertEqual(valid.status_code, 200)
        for method, path in (("PUT", "/office/layout"), ("POST", "/studio/apply"), ("DELETE", "/studio/mcp/x")):
            with patch.dict(os.environ, {"AGENT_OFFICE_UI_EDIT": "0"}):
                readonly = await self.client.request(method, path, headers=self.headers, json={})
                self.assertEqual(readonly.status_code, 403)

    async def test_token_only_accepted_in_admin_header(self):
        for headers, params in (({"Cookie": "token=configured-test-token"}, {}),
                                ({"X-Ask-Token": "configured-test-token"}, {}),
                                ({}, {"token": "configured-test-token"})):
            response = await self.client.put("/office/config", headers=headers, params=params, json={"choices": {}})
            self.assertEqual(response.status_code, 401)
