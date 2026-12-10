import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx

from collector.app import app
from collector.studio_store import ROOT


class StudioAgentTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {
            "AGENT_OFFICE_DATA_DIR": str(self.root), "AGENT_OFFICE_DISABLE_DOTENV": "1",
            "AGENT_OFFICE_UI_EDIT": "1", "AGENT_OFFICE_OFFICE_CONFIG": str(self.root / "office-config.json"),
        }))
        self.team = self.root / "team.json"
        self.team.write_bytes((ROOT / "opencode/team.example.json").read_bytes())
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)

    async def editor(self):
        res = await self.client.get("/studio/agents")
        self.assertEqual(res.status_code, 200, res.text)
        self.assertNotIn("Authorization", res.text)
        self.assertNotIn("OFFICE_LLM_API_KEY", res.text)
        return res.json()

    async def test_atomic_backup_generator_preview_and_external_yaml_edit(self):
        before = self.team.read_bytes()
        view = await self.editor()
        agents = view["agents"]
        agents[1].update(name="팹 분석가", activities=["terminal"], prompt="팀 {{team}} 도구 {{tools}} 활동 {{activities}}")
        payload = dict(agents=agents, revision=view["revision"])
        preview = await self.client.post("/studio/agents/preview", json=dict(payload, id=agents[1]["id"]))
        self.assertEqual(preview.status_code,200,preview.text)
        self.assertIn("plant_clickhouse_clickhouse_query",preview.json()["document"])
        self.assertIn('effect":"deny',preview.json()["document"])
        self.assertNotIn("{{",preview.json()["document"])
        res = await self.client.put("/studio/agents",json=payload)
        self.assertEqual(res.status_code, 200,res.text)
        self.assertEqual(self.team.with_suffix(".json.bak").read_bytes(),before)
        agent = self.root / json.loads(self.team.read_text())["agents"][agents[1]["id"]]
        source = agent.read_text()
        self.assertIn("{{team}}",source)
        self.assertEqual((await self.client.put("/studio/agents",json=payload)).status_code,409)
        # A regular YAML sequence is accepted after a text-editor save, too.
        agent.write_text(source.replace('activities: ["terminal"]','activities:\n  - terminal').replace('팹 분석가','현장 분석가'))
        view = await self.editor()
        self.assertEqual(view["agents"][1]["name"],"현장 분석가")
        view["agents"][0]["delegates_to"] = []
        res = await self.client.put("/studio/agents",json={"agents":view["agents"][:1]})
        self.assertEqual(res.status_code,200,res.text)
        self.assertFalse(agent.exists())
        self.assertIn("현장 분석가",agent.with_suffix(".md.bak").read_text())

    async def test_rejected_team_never_replaces_sources_or_returns_private_input(self):
        agents = (await self.editor())["agents"]
        before = self.team.read_bytes()
        for patch_ in [dict(role="leader"),dict(model="undefined"),dict(tools=["write"]),
                       dict(delegates_to=["missing"]),dict(prompt="sk-sensitive-example-value"),
                       dict(character="unknown-outfit"),dict(activities=["terminal","terminal"])]:
            proposed = [agents[0], dict(agents[1],**patch_)]
            res = await self.client.put("/studio/agents",json=dict(agents=proposed))
            self.assertEqual(res.status_code,422,res.text)
            self.assertNotIn("sensitive-example",res.text)
            self.assertEqual(self.team.read_bytes(),before)
            self.assertFalse((self.root / "agents").exists())
        with patch.dict(os.environ,{"AGENT_OFFICE_UI_EDIT":"0"}):
            self.assertFalse((await self.editor())["editable"])
            self.assertEqual((await self.client.put("/studio/agents",json={"agents":agents})).status_code,403)

    async def test_symlink_and_traversal_agent_refs_are_refused(self):
        source = json.loads(self.team.read_text())
        path = self.root / "agents"
        path.mkdir()
        (path / "office-researcher.md").symlink_to(ROOT / "opencode/agents/office-researcher.prompt.md")
        for ref in ["agents/office-researcher.md","../outside.md"]:
            source["agents"]["office-researcher"] = ref
            self.team.write_text(json.dumps(source))
            response = await self.client.get("/studio/agents")
            self.assertEqual(response.status_code,422,response.text)
            self.assertNotIn("outside.md",response.text)

    async def test_hand_edited_ownership_and_activity_places_share_sources(self):
        view = await self.editor()
        agents = view["agents"]
        agents[1]["activities"] = ["terminal"]
        await self.client.put("/studio/agents",json={"agents":agents})
        agent = self.root / "agents/office-researcher.md"
        source = agent.read_text().replace('activities: ["terminal"]','activities: [histogram]')
        agent.write_text(source)
        activities = self.root / "activities.json"
        stamp = activities.stat().st_mtime_ns + 1000000
        os.utime(agent, ns=(stamp, stamp))
        view = await self.editor()
        self.assertEqual(view["agents"][1]["activities"],["histogram"])
        updated = (await self.client.get("/studio/activities")).json()["activities"]
        for d in updated:
            if d["id"] == "histogram":
                d["owner"] = agents[1]["id"]
                d["places"] = ["tag:analysis"]
            elif d["id"] == "terminal":
                d.pop("owner",None)
        res = await self.client.put("/studio/activities",json={"activities":updated})
        self.assertEqual(res.status_code,200,res.text)
        self.assertEqual(agent.read_text(),source)
        # Changing an owner from the layout editor updates the corresponding agent documents.
        for d in updated:
            if d["id"] == "histogram":
                d["owner"] = agents[0]["id"]
        res = await self.client.put("/studio/activities",json={"activities":updated})
        self.assertEqual(res.status_code,200,res.text)
        self.assertIn('activities: []',agent.read_text())
        self.assertIn('histogram',(self.root / "agents/office-analyst.md").read_text())
        result = (await self.editor())["agents"]
        self.assertIn("histogram", result[0]["activities"])
        self.assertNotIn("histogram", result[1]["activities"])

    async def test_partial_disk_failure_restores_sources_and_previous_backups(self):
        from collector import office_config
        agents = (await self.editor())["agents"]
        saved = await self.client.put("/studio/agents",json={"agents":agents})
        self.assertEqual(saved.status_code,200)
        before = {p: p.read_bytes() for p in self.root.rglob("*") if p.is_file()}
        original = office_config.write_file
        def fail_second(path, data, **kwargs):
            if path.name == "office-researcher.md":
                raise OSError()
            return original(path, data, **kwargs)
        for a in agents:
            a["name"] = "변경한 이름"
        with patch.object(office_config,"write_file",side_effect=fail_second):
            failure = await self.client.put("/studio/agents",json={"agents":agents})
        self.assertEqual(failure.status_code,503)
        after = {p: p.read_bytes() for p in self.root.rglob("*") if p.is_file()}
        self.assertEqual(before,after)

    async def test_source_projection_cache_expires_when_markdown_changes(self):
        from collector import studio_agents
        agents = (await self.editor())["agents"]
        await self.client.put("/studio/agents", json={"agents":agents})
        with patch.object(studio_agents,"generator", wraps=studio_agents.generator) as generate:
            await self.editor()
            await self.editor()
            self.assertEqual(generate.call_count, 0)
            path = self.root / "agents/office-analyst.md"
            with path.open("a") as f:
                f.write("\n검토된 자료만 사용하세요.")
            changed = await self.editor()
            self.assertIn("검토된 자료만",changed["agents"][0]["prompt"])
            self.assertEqual(generate.call_count, 1)

    async def test_scene_appearance_survives_studio_team_edits(self):
        agents = (await self.editor())["agents"]
        agents[1]["activities"] = ["terminal"]
        self.assertEqual((await self.client.put("/studio/agents", json={"agents": agents})).status_code, 200)
        key = agents[1]["id"]
        preset = json.loads((ROOT / "poc/web/public/assets/characters/avatar-catalog.json").read_bytes())["presets"]["qa"]
        res = await self.client.put("/office/config", json={"agent": key, "avatar": preset})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json()["choices"][key]["activities"], ["terminal"])
        self.assertEqual(json.loads((self.root / "office-config.json").read_bytes())["choices"][key]["avatar"], preset)
        display = {"mode": "night", "sunrise": 6, "sunset": 18, "cameraPreset": "top"}
        self.assertEqual((await self.client.put("/office/config", json={"display": display})).status_code, 200)
        agents[1]["name"] = "품질팀"
        self.assertEqual((await self.client.put("/studio/agents", json={"agents": agents})).status_code, 200)
        actual = (await self.client.get("/office/config")).json()["choices"][key]
        self.assertEqual((actual["name"], actual["avatar"]), ("품질팀", preset))
        self.assertEqual((await self.client.put("/office/config", json={"agent": "missing", "avatar": preset})).status_code, 422)
        # The physical leader seat changes owners, but the appearance belongs to the person.
        agents[0].update(role="subagent", delegates_to=[])
        agents[1].update(role="leader", delegates_to=[agents[0]["id"]])
        swapped = await self.client.put("/studio/agents", json={"agents": agents})
        self.assertEqual(swapped.status_code, 200, swapped.text)
        choices = (await self.client.get("/office/config")).json()["choices"]
        self.assertEqual((await self.client.get("/office/config")).json()["display"], display)
        self.assertEqual(choices["leader"]["avatar"], preset)
        self.assertNotIn("avatar", choices[agents[0]["id"]])

        # Legacy casting records are still on disk after the studio retires an activity.
        path = self.root / "office-config.json"
        old_panel = json.loads(path.read_bytes())
        old_panel["choices"][key]["activities"] = ["retired-activity"]
        path.write_text(json.dumps(old_panel))
        reset = await self.client.put("/office/config", json={"agent": "leader", "avatar": None})
        self.assertEqual(reset.status_code, 200, reset.text)
        self.assertNotIn("avatar", reset.json()["choices"]["leader"])
