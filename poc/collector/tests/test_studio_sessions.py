import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from collector import studio_sessions


class StudioSessionsTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(studio_sessions.router)
        self.ring = []
        app.state.store = SimpleNamespace(ring=self.ring)
        app.state.ask = SimpleNamespace(url="")
        self.client = TestClient(app)

    def add(self, sid, step, status, n, agent="opencode"):
        self.ring.append((n, {"session_id": sid, "agent_id": agent, "step_type": step, "status": status},
                          f"2026-12-10T10:00:0{n}Z"))

    def test_recent_office_events_survive_closed_question_sessions(self):
        self.add("kept", "turn", "started", 1)
        self.add("other", "turn", "succeeded", 2, "other-system")
        self.add("kept", "turn", "succeeded", 3)
        self.add("partial", "tool", "succeeded", 4)
        response = self.client.get("/studio/sessions").json()
        self.assertEqual([row["id"] for row in response["sessions"]], ["partial", "kept"])
        self.assertTrue(response["sessions"][0]["partial"])
        self.assertEqual(response["sessions"][1]["status"], "succeeded")
        self.assertFalse(response["sessions"][1]["partial"])
        self.assertEqual(response["opencode"], "unconfigured")
        events = self.client.get("/studio/replay?session=kept").json()["events"]
        self.assertEqual([e["status"] for e in events], ["started", "succeeded"])
        self.assertEqual(self.client.get("/studio/replay?session=other").status_code, 404)

    def test_upstream_session_without_events_has_no_replay(self):
        with patch.object(studio_sessions, "upstream_sessions", AsyncMock(return_value=("online", {"unobserved":"idle"}))):
            row = self.client.get("/studio/sessions").json()["sessions"][0]
            self.assertEqual(row["events"], 0)
            self.assertEqual(row["status"], "idle")


class StudioAccessTests(unittest.TestCase):
    def test_read_only_and_origin_checked_before_request_parsing(self):
        from collector.app import app
        client = TestClient(app)
        routes = {"PUT": ["/studio/agents", "/studio/activities", "/studio/mapping",
                          "/studio/models", "/studio/workspace", "/studio/providers/test", "/studio/mcp/test"],
                  "DELETE": ["/studio/providers/test", "/studio/mcp/test"], "POST": ["/studio/apply"]}
        with patch.dict("os.environ", {"AGENT_OFFICE_UI_EDIT": "0"}):
            for method, paths in routes.items():
                for path in paths:
                    response = client.request(method, path, json={"api_key": "test-only-redaction"})
                    self.assertEqual(response.status_code, 403)
                    self.assertNotIn("test-only-redaction", response.text)
        with patch.dict("os.environ", {"AGENT_OFFICE_UI_EDIT": "1"}):
            response = client.put("/studio/models", json={}, headers={"Origin": "https://unrelated.invalid"})
            self.assertEqual(response.status_code, 403)

    def test_read_only_can_preview_existing_team_without_creating_files(self):
        import tempfile
        from pathlib import Path
        from collector.app import app

        with tempfile.TemporaryDirectory() as scratch, patch.dict("os.environ", {
            "AGENT_OFFICE_DATA_DIR": scratch, "AGENT_OFFICE_UI_EDIT": "0", "AGENT_OFFICE_DISABLE_DOTENV": "1",
        }):
            client = TestClient(app)
            team = client.get("/studio/agents").json()["agents"]
            result = client.post("/studio/agents/preview", json={"agents": team, "id": team[0]["id"]})
            self.assertEqual(result.status_code, 200, result.text)
            self.assertIn("permissions:", result.json()["document"])
            self.assertEqual(list(Path(scratch).iterdir()), [])
