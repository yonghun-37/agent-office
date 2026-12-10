import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import FastAPI

from collector import studio_runtime as runtime
from collector.ask import Ask, AskService


class RuntimeTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.root = Path(tmp)
        self.state = self.root / "state"
        self.enterContext(patch.dict(os.environ, {
            "AGENT_OFFICE_DATA_DIR": str(self.state), "AGENT_OFFICE_DISABLE_DOTENV": "1",
            "AGENT_OFFICE_WORKSPACE_ROOTS": str(self.root), "AGENT_OFFICE_UI_EDIT": "1",
        }))
        self.app = FastAPI()
        self.app.include_router(runtime.router)
        self.api = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://test")
        self.addAsyncCleanup(self.api.aclose)

    async def test_write_only_key_model_catalog_and_changed_url(self):
        key = "dummy-for-console-test"
        url = "https://models.example/v1"
        response = await self.api.put("/studio/providers/local", json={"base_url": url, "api_key": key})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertNotIn(key, response.text)
        team_path = self.state / "team.json"
        self.assertNotIn(key, team_path.read_text())
        self.assertEqual((self.state / "secrets.env").stat().st_mode & 0o777, 0o600)
        state = (await self.api.get("/studio/runtime")).json()
        self.assertEqual(state["providers"][-1], {"id": "local", "base_url": url, "key_set": True})
        self.assertNotIn(key, json.dumps(state))

        seen = []
        def models(request):
            seen.append((str(request.url), request.headers.get("authorization")))
            return httpx.Response(200, json={"data": [{"id": "family/small"}, {"id": key}], "secret": key})

        upstream = httpx.AsyncClient(transport=httpx.MockTransport(models))
        with patch.object(runtime.httpx, "AsyncClient", return_value=upstream):
            tested = await self.api.post("/studio/providers/local/test", json={"base_url": url})
        self.assertEqual(tested.json(), {"models": ["family/small"]})
        self.assertEqual(seen, [(url + "/models", "Bearer " + key)])

        other = "https://new.example"
        def moved(request):
            self.assertNotIn("authorization", request.headers)
            return httpx.Response(307, headers={"location": url}, text=key)
        upstream = httpx.AsyncClient(transport=httpx.MockTransport(moved))
        with patch.object(runtime.httpx, "AsyncClient", return_value=upstream):
            response = await self.api.post("/studio/providers/local/test", json={"base_url": other})
        self.assertEqual(response.status_code, 502)
        self.assertNotIn(key, response.text)
        self.assertEqual((await self.api.put("/studio/providers/local", json={"base_url": other})).status_code, 200)
        self.assertNotIn("api_key", json.loads(team_path.read_text())["providers"]["local"])

    async def test_validation_does_not_echo_input_or_resolve_arbitrary_secrets(self):
        key = "not-a-public-value"
        for route, payload in [
            ("/studio/providers/hive", {"base_url": "{env:PRIVATE_KEY}", "api_key": key}),
            ("/studio/providers/hive", {"base_url": f"http://name:{key}@host"}),
            ("/studio/mcp/demo", {"url": "https://a.example", "auth_env": "PATH", "auth_value_unknown": key}),
            ("/studio/models", {"models": {"a": "llm/{env:OFFICE_LLM_API_KEY}"}}),
        ]:
            response = await self.api.put(route, json=payload)
            self.assertEqual(response.status_code, 422, response.text)
            self.assertNotIn(key, response.text)
        self.assertFalse((self.state / "secrets.env").exists())

    async def test_mcp_toggle_redaction_and_models(self):
        key = "mcp-dummy-value"
        url = "https://data.example/mcp"
        reply = await self.api.put("/studio/mcp/data", json={
            "url": url, "enabled": False, "auth_header": "X-Read-Key", "auth_value": key, "bearer": False,
        })
        self.assertEqual(reply.status_code, 200, reply.text)
        state = (await self.api.get("/studio/runtime")).json()
        self.assertNotIn(key, json.dumps(state))
        self.assertNotIn("headers", json.dumps(state))
        self.assertEqual(state["mcp"][-1], {"id": "data", "url": url, "enabled": False, "auth_set": True})
        state["models"]["new"] = "llm/model-2"
        put = await self.api.put("/studio/models", json={"models": state["models"], "fallback_model": "new"})
        self.assertEqual(put.status_code, 200, put.text)
        self.assertEqual((await self.api.get("/studio/runtime")).json()["fallback_model"], "new")
        self.assertEqual((await self.api.delete("/studio/providers/llm")).status_code, 422)

    async def test_workspace_is_canonical_and_retained(self):
        selected = self.root / "sample"
        selected.mkdir()
        (self.root / "escape").symlink_to(self.root.parent, target_is_directory=True)
        (self.root / ".private").mkdir()
        for forbidden in [self.root.parent, self.root / "escape", self.root / ".private"]:
            self.assertEqual((await self.api.put("/studio/workspace", json={"directory": str(forbidden)})).status_code, 422)
        reply = await self.api.put("/studio/workspace", json={"directory": str(selected)})
        self.assertEqual(reply.json()["current"], str(selected))
        self.assertEqual((await self.api.get("/studio/runtime")).json()["workspace"]["recent"], [str(selected)])
        self.assertEqual((await self.api.get("/studio/workspace", params={"directory": str(self.root)})).json()["children"],
                         sorted([str(self.state), str(selected)]))

    async def test_read_only_and_opt_in_apply(self):
        self.assertEqual((await self.api.post("/studio/apply")).status_code, 404)
        self.assertFalse((await self.api.get("/studio/runtime")).json()["apply_enabled"])
        with patch.dict(os.environ, {"AGENT_OFFICE_UI_EDIT": "0", "AGENT_OFFICE_UI_APPLY": "1"}):
            for method, route in [
                ("put", "/studio/providers/demo"), ("delete", "/studio/providers/llm"),
                ("post", "/studio/providers/demo/test"), ("put", "/studio/workspace"),
                ("put", "/studio/mcp/demo"), ("delete", "/studio/mcp/demo"),
                ("put", "/studio/models"), ("post", "/studio/apply"),
            ]:
                response = await self.api.request(method, route, json={})
                self.assertEqual(response.status_code, 403)
        self.assertFalse(self.state.exists())

    async def test_ask_sends_selected_directory_as_location(self):
        service = AskService()
        session = Ask("test", "office-analyst", str(self.root))
        session.deadline = unittest.mock.Mock()
        seen = []
        def create(request):
            seen.append(json.loads(request.content))
            return httpx.Response(200, json={"data": {"id": "ses_test"}})
        async with httpx.AsyncClient(base_url="http://test", transport=httpx.MockTransport(create)) as api:
            with patch.object(service, "answer", AsyncMock(return_value="answer")), patch.object(service, "cleanup", AsyncMock(return_value=True)):
                self.assertEqual(await service.session(api, session), "completed")
        self.assertEqual(seen[0]["location"], {"directory": str(self.root)})

    async def test_fallback_model_only_resubmits_first_empty_provider_failure(self):
        service = AskService()
        outcomes = ["failed", "succeeded"]
        actions = []

        def upstream(request):
            path = request.url.path
            actions.append((request.method, path))
            if path.endswith("/prompt"):
                return httpx.Response(200, json={"data": {"sessionID": "ses_check"}})
            if path.endswith("/message"):
                first = request.url.params.get("limit") == "2"
                row = ({"type": "assistant", "error": {"status": 503}, "content": []} if first else
                       {"type": "assistant", "content": [{"type": "text", "text": "대체 답변"}]})
                return httpx.Response(200, json={"data": [row]})
            if path.endswith("/model"):
                self.assertEqual(json.loads(request.content), {"model": {"providerID": "second", "id": "alt"}})
                return httpx.Response(204)
            return httpx.Response(200, json={"data": {"outcome": outcomes.pop(0)}})

        with (patch("collector.ask.fallback_model", return_value="second/alt"),
              patch.object(service, "wait", AsyncMock()), patch.object(service, "working_sessions", AsyncMock(return_value=[]))):
            async with httpx.AsyncClient(base_url="http://test", transport=httpx.MockTransport(upstream)) as client:
                self.assertEqual(await service.answer(client, "ses_check", "질문"), "대체 답변")
        self.assertEqual(actions.count(("POST", "/api/session/ses_check/model")), 1)
        rows = [{"type": "assistant", "error": {"status": 503}, "content": [{"type": "tool"}]}]
        async with httpx.AsyncClient(base_url="http://test", transport=httpx.MockTransport(
            lambda request: httpx.Response(200, json={"data": rows}))) as client:
            self.assertFalse(await service.initial_model_failure(client, "/api/session/existing"))

    async def test_opt_in_launcher_reconnects_only_project_instance(self):
        self.state.mkdir()
        self.app.state.ask = AskService()
        dummy_auth = "example-local-launch-auth"
        (self.state / "opencode.url").write_text("http://127.0.0.1:4096")
        (self.state / "opencode.password").write_text(dummy_auth)
        with (patch.dict(os.environ, {}), patch.object(runtime, "apply_enabled", return_value=True),
              patch.object(runtime.subprocess, "run") as launch):
            reply = await self.api.post("/studio/apply", json={})
            self.assertEqual(reply.json(), {"applied": True})
            self.assertEqual(launch.call_args.args[0], [str(runtime.ROOT / "scripts/run-opencode.sh"), "restart"])
            self.assertEqual(self.app.state.ask.auth, ("opencode", dummy_auth))
            self.assertTrue(self.app.state.ask.enabled)
            self.assertNotIn(dummy_auth, reply.text)
