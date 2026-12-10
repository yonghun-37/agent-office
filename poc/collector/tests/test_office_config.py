import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx

from collector import office_config
from collector.app import EventStore, app
from collector.tests.test_collector import event


class OfficeConfigTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.mapping = self.directory / "admin.json"
        self.choices = self.directory / "saved" / "office-config.json"
        self.rule = {"match": "fab.data:q*", "activity": "terminal", "label": "실적 조회",
                     "motions": {"working": "typing_fast"}}
        self.mapping.write_text(json.dumps({"rules": [self.rule]}))
        self.enterContext(patch.dict(os.environ, {
            "AGENT_OFFICE_DATA_DIR": str(self.directory),
            "AGENT_OFFICE_ACTIVITY_MAP": str(self.mapping),
            "AGENT_OFFICE_OFFICE_CONFIG": str(self.choices),
            "AGENT_OFFICE_UI_EDIT": "1",
        }))
        self.store = EventStore()
        self.enterContext(patch("collector.app.store", self.store))
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)

    async def test_collector_start_seeds_default_map_before_first_viewer(self):
        with patch.object(office_config, "DATA", self.directory), patch.dict(os.environ, {"AGENT_OFFICE_ACTIVITY_MAP": ""}):
            async with app.router.lifespan_context(app):
                self.assertEqual((self.directory / "activity-map.json").read_bytes(), office_config.EXAMPLE.read_bytes())

    async def test_catalog_defaults_follow_manifest(self):
        response = await self.client.get("/office/config")
        self.assertEqual(response.status_code, 200)
        config = response.json()
        self.assertTrue(config["editable"])
        self.assertEqual(config["mapping"], [self.rule])
        self.assertEqual(config["choices"]["query"], {"role": "query", "activities": ["terminal"]})
        self.assertCountEqual(config["choices"]["steward"]["activities"], ["glossary", "catalog", "validation"])
        terminal = next(item for item in config["catalog"] if item["id"] == "terminal")
        self.assertEqual(terminal["station"], "terminal")
        self.assertEqual(terminal["label"], "데이터 조회")
        self.assertTrue(terminal["requires_cleanroom"])
        self.assertEqual(set(terminal["motions"]), {"working", "success", "error"})

    async def test_replace_choices_allows_unowned_and_same_role_then_reloads(self):
        choices = {"office-lead": {"role": "junior", "activities": ["library"]},
                   "office-researcher": {"role": "junior", "activities": []}}
        payload = {"choices": choices}
        response = await self.client.put("/office/config", json=payload)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["choices"], choices)
        self.assertEqual((await self.client.get("/office/config")).json()["choices"], choices)
        self.assertEqual(json.loads(self.choices.read_text()), payload)
        self.assertEqual(json.loads(self.mapping.read_text()), {"rules": [self.rule]})

    async def test_wardrobe_role_can_be_saved_but_suit_is_not_a_role(self):
        for role, status in [("data-scientist", 200), ("data-scientist-suit", 422)]:
            response = await self.client.put("/office/config", json={
                "choices": {"query": {"role": role, "activities": []}}
            })
            self.assertEqual(response.status_code, status)

    async def test_bad_edits_preserve_last_save(self):
        valid = {"choices": {"alice": {"role": "query", "activities": ["terminal"]}}}
        self.assertEqual((await self.client.put("/office/config", json=valid)).status_code, 200)
        before = self.choices.read_bytes()
        for bad in [
            {"choices": valid["choices"] | {"bob": {"role": "research", "activities": ["terminal"]}}},
            {"choices": {"alice": {"role": "fake", "activities": []}}},
            {"choices": {"alice": {"role": "leader", "activities": ["made-up"]}}},
            {"choices": {"alice": {"role": "query", "activities": ["terminal", "terminal"]}}},
            {"choices": {}, "mapping": []},
        ]:
            with self.subTest(bad=bad):
                response = await self.client.put("/office/config", json=bad)
                self.assertIn(response.status_code, (400, 422))
                self.assertEqual(before, self.choices.read_bytes())
        response = await self.client.put("/office/config", content=b'{bad')
        self.assertIn(response.status_code, (400, 422))
        self.assertEqual(before, self.choices.read_bytes())

    async def test_display_names_trim_allow_duplicates_and_reset_to_legacy_choices(self):
        legacy = {"role": "junior", "activities": []}
        self.choices.parent.mkdir()
        self.choices.write_text(json.dumps({"choices": {"office-researcher": legacy}}))
        self.assertEqual((await self.client.get("/office/config")).json()["choices"], {"office-researcher": legacy})

        name = "🔎" * 40
        choices = {"office-researcher": dict(legacy, name=f"  {name}  "), "reviewer": dict(legacy, name=name)}
        response = await self.client.put("/office/config", json={"choices": choices})
        self.assertEqual(response.status_code, 200)
        expected = {agent: dict(legacy, name=name) for agent in choices}
        self.assertEqual(response.json()["choices"], expected)
        self.assertEqual((await self.client.get("/office/config")).json()["choices"], expected)
        self.assertEqual(json.loads(self.choices.read_text())["choices"], expected)

        choices = {"office-researcher": dict(legacy, name="  "), "reviewer": legacy}
        response = await self.client.put("/office/config", json={"choices": choices})
        self.assertEqual(response.json()["choices"], {agent: legacy for agent in choices})

    async def test_invalid_display_names_preserve_the_last_save(self):
        choice = {"role": "junior", "activities": [], "name": "리서처"}
        payload = {"choices": {"office-researcher": choice}}
        self.assertEqual((await self.client.put("/office/config", json=payload)).status_code, 200)
        before = self.choices.read_bytes()
        for name in ("가" * 41, "가\x00나", "가\x7f나", "가\x85나", "\t가", 20):
            with self.subTest(name=name):
                response = await self.client.put("/office/config", json={"choices": {"office-researcher": dict(choice, name=name)}})
                self.assertEqual(response.status_code, 422)
                self.assertEqual(self.choices.read_bytes(), before)

    async def test_readonly_and_streamed_body_limit(self):
        async def large():
            for _ in range(5):
                yield b' ' * 16384
        response = await self.client.put("/office/config", content=large())
        self.assertEqual(response.status_code, 413)
        with patch.dict(os.environ, {"AGENT_OFFICE_UI_EDIT": "0"}):
            self.assertFalse((await self.client.get("/office/config")).json()["editable"])
            response = await self.client.put("/office/config", json={"choices": {}})
            self.assertEqual(response.status_code, 403)
        self.assertFalse(self.choices.exists())

    async def test_display_persists_through_casting_and_appearance_updates(self):
        default = {"mode": "day", "sunrise": 7, "sunset": 19, "cameraPreset": "front"}
        display = {"mode": "auto", "sunrise": 5, "sunset": 21, "cameraPreset": "iso"}
        choices = {"alice": {"role": "query", "activities": []}}
        await self.client.put("/office/config", json={"choices": choices})
        self.assertEqual((await self.client.get("/office/config")).json().get("display"), default)
        saved = await self.client.put("/office/config", json={"display": display})
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json()["choices"], choices)
        for update in ({"choices": choices}, {"agent": "alice", "avatar": None}):
            self.assertEqual((await self.client.put("/office/config", json=update)).json()["display"], display)
        self.assertEqual(json.loads(self.choices.read_bytes())["display"], display)
        self.assertEqual((await self.client.get("/office/config")).json()["display"], display)
        for changes in ({"sunrise": 21}, {"sunrise": -1}, {"sunset": 24}, {"sunset": 20.5},
                        {"cameraPreset": "pan"}, {"mode": "evening"}, {"sunrise": True}):
            invalid = await self.client.put("/office/config", json={"display": display | changes})
            self.assertEqual(invalid.status_code, 422)
            self.assertEqual(json.loads(self.choices.read_bytes())["display"], display)

    async def test_title_patch_is_sparse_validated_and_resets_one_field(self):
        async def edit(**titles):
            return await self.client.put("/office/config", json={"titles": titles})
        long_title = "🌿" * 40
        self.assertEqual((await edit(pageTitle=long_title, stage2="준비")).status_code, 200)
        for bad in ["", " ", long_title + "a", "a\nb", "x\x7f", 12]:
            self.assertEqual((await edit(stage3=bad)).status_code, 422)
        self.assertEqual((await edit(unknown="이름")).status_code, 422)
        self.assertEqual((await edit(countFormat="인원 미상")).status_code, 422)
        self.assertEqual((await edit(countFormat="현장 {count}명")).status_code, 200)
        self.assertEqual((await edit(countFormat=None)).status_code, 200)
        await self.client.put("/office/config", json={"choices": {}})
        self.assertEqual((await self.client.get("/office/config")).json()["titles"],
                         {"pageTitle": long_title, "stage2": "준비"})
        self.assertEqual((await edit(stage2=None)).json()["titles"], {"pageTitle": long_title})

    async def test_reset_one_appearance_preserves_the_other_choices(self):
        before = (await self.client.get("/office/config")).json()["choices"]
        res = await self.client.put("/office/config", json={"agent": "query", "avatar": None})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json()["choices"], before)

    async def test_legacy_character_suit_and_recolor_survive_a_focused_edit(self):
        choice = {"character": "generic", "suit": "qa-suit", "activities": [],
                  "recolor": {"primary": "#112233", "accent": "#aabbcc"}}
        self.choices.parent.mkdir()
        self.choices.write_text(json.dumps({"choices": {"planner": choice}}))
        res = await self.client.put("/office/config", json={"agent": "planner", "avatar": None})
        self.assertEqual(res.status_code, 200, res.text)
        actual = res.json()["choices"]["planner"]
        self.assertEqual((actual["role"], actual["suit"], actual["recolor"]),
                         ("generic", "qa-suit", choice["recolor"]))

    async def test_avatar_parts_colors_and_size_are_checked_before_saving(self):
        catalog = json.loads((office_config.ROOT / "poc/web/public/assets/characters/avatar-catalog.json").read_bytes())
        avatar = catalog["presets"]["query"]
        res = await self.client.put("/office/config", json={"agent": "query", "avatar": avatar})
        self.assertEqual(res.status_code, 200, res.text)
        saved = self.choices.read_bytes()
        self.assertEqual(json.loads(saved)["choices"]["query"]["avatar"], avatar)
        for invalid in [
            dict(avatar, hair="../query"), dict(avatar, top="unlisted"),
            dict(avatar, colors=dict(avatar["colors"], top="#abcd")),
            dict(avatar, accessories=["unlisted"]), dict(avatar, accessories=["cap", "cap"]),
            dict(avatar, hint="x" * 3000),
        ]:
            with self.subTest(invalid=invalid):
                res = await self.client.put("/office/config", json={"agent": "query", "avatar": invalid})
                self.assertEqual(res.status_code, 422)
                self.assertEqual(self.choices.read_bytes(), saved)
        with patch.dict(os.environ, {"AGENT_OFFICE_UI_EDIT": "0"}):
            res = await self.client.put("/office/config", json={"agent": "query", "avatar": None})
            self.assertEqual(res.status_code, 403)
        self.assertEqual(self.choices.read_bytes(), saved)

    async def test_unmapped_tools_are_normalized_recent_unique_and_public(self):
        for index, (server, name) in enumerate([
            ("fab.data", "fab_data_query"), (None, "read"), ("fab.data", "fab_data_Query"),
            ("fab.data", "fab_data_Query"), (None, "catalog_table"),
        ]):
            self.store.append(event(str(index), step_type="tool", step_id=str(index), tool_name=name,
                                    mcp_server=server, summary="private content"))
        response = await self.client.get("/office/config")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["unmapped"], [
            {"server": None, "tool": "catalog_table"}, {"server": "fab.data", "tool": "Query"},
            {"server": None, "tool": "read"},
        ])
        self.assertNotIn("private content", response.text)

    async def test_invalid_admin_mapping_fails_without_disclosing_input(self):
        for field, bad in [("activity", dict(self.rule, activity="missing")),
                           ("motions.error", dict(self.rule, motions={"error": "private"})),
                           ("지원하지 않는", dict(self.rule, args="private"))]:
            with self.subTest(bad=bad):
                self.mapping.write_text(json.dumps({"rules": [self.rule, bad]}))
                response = await self.client.get("/office/config")
                self.assertEqual(response.status_code, 503)
                self.assertNotIn("private", response.text)
                self.assertIn("2번", response.json()["detail"])
                self.assertIn(field, response.json()["detail"])

    async def test_first_use_seeds_example_only_once_and_reads_admin_edits(self):
        with patch.object(office_config, "DATA", self.directory), patch.dict(os.environ, {"AGENT_OFFICE_ACTIVITY_MAP": ""}):
            path = self.directory / "activity-map.json"
            with patch.dict(os.environ, {"AGENT_OFFICE_UI_EDIT": "0"}):
                response = await self.client.get("/office/config")
                self.assertEqual(response.status_code, 200)
                self.assertTrue(path.exists())
            config = (await self.client.get("/office/config")).json()
            self.assertEqual(config["mapping"], json.loads(path.read_text())["rules"])
            example = {rule["match"]: rule["activity"] for rule in config["mapping"]}
            self.assertEqual(example["plant_clickhouse:*"], "terminal")
            self.assertEqual(example["plant_docs:*"], "library")
            self.assertEqual(example["clickhouse_query"], "terminal")
            path.write_text('{"rules":[]}')
            self.assertEqual((await self.client.get("/office/config")).json()["mapping"], [])

    async def test_star_is_the_only_wildcard(self):
        self.mapping.write_text(json.dumps({"rules": [{"match": "test[?]*", "activity": "other"}]}))
        for i, name in enumerate(["test[?]alpha", "testQalpha", "test?alpha"]):
            self.store.append(event(str(i), step_type="tool", tool_name=name))
        config = (await self.client.get("/office/config")).json()
        self.assertEqual([row["tool"] for row in config["unmapped"]], ["test?alpha", "testQalpha"])

    async def test_atomic_write_failure_preserves_existing_choices(self):
        valid = {"choices": {"alice": {"role": "query", "activities": []}}}
        self.assertEqual((await self.client.put("/office/config", json=valid)).status_code, 200)
        with patch("collector.office_config.os.replace", side_effect=OSError):
            response = await self.client.put("/office/config", json={"choices": {}})
        self.assertEqual(response.status_code, 503)
        self.assertEqual(json.loads(self.choices.read_text()), valid)
        self.assertEqual(list(self.choices.parent.iterdir()), [self.choices])

    async def test_same_admin_and_saved_paths_preserve_admin_mapping(self):
        original = self.mapping.read_bytes()
        with patch.dict(os.environ, {"AGENT_OFFICE_OFFICE_CONFIG": str(self.mapping)}):
            response = await self.client.put("/office/config", json={"choices": {}})
        self.assertEqual(response.status_code, 503)
        self.assertEqual(self.mapping.read_bytes(), original)
