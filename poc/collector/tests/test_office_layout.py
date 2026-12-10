import asyncio
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx

from collector import office_layout
from collector.app import app


EMPTY = {"version": 1, "items": {}}
EXAMPLE = {
    "version": 1,
    "items": {
        "new-bookcase": {"type": "binderBookcase", "x": -22.25, "z": 6, "yaw": 270,
                         "color": "#ab23Fe", "accent": "#011122"},
        "pkg-wire-bonder": {"linked_instrument": "custom-sampler", "station": "catalog", "visitable": False},
        "custom-sampler": {"type": "sampler", "x": 40, "z": 4},
        "archive-files": None,
        "desk-leader": {"desk_owner": "analysis_lead"},
        "new-desk": {"type": "workstation", "x": -22, "z": 2, "desk_owner": "8th-agent"},
    },
    "sizes": {"office": {"width": 32.5, "depth": 29.08}},
    "rooms": {"archive": None, "quiet": {"label": "집중실", "bounds": [-4, 2, -1, 5.5], "finish": "carpet"}},
}


class OfficeLayoutTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(directory) / "saved" / "office-layout.json"
        self.enterContext(patch.dict(os.environ, {"AGENT_OFFICE_LAYOUT": str(self.path), "AGENT_OFFICE_UI_EDIT": "1"}))
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)

    async def test_default_round_trip_and_reset(self):
        response = await self.client.get("/office/layout")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), EMPTY)
        self.assertEqual(response.headers["X-Office-Editable"], "1")
        self.assertFalse(self.path.exists())
        resized_room = dict(EMPTY, sizes={"office": {"width": 39, "depth": 29.08}}, rooms={
            "lounge": {"label": "조용한 방", "bounds": [-38.704, -1.86, -20.661, 14.925], "finish": "wood"},
        })
        free_placement = dict(EMPTY, items={"archive-files": {"x": -14.3751, "z": -12.643, "yaw": 345}})
        oblique = dict(EMPTY, items={"archive-files": {"yaw": 32.18}})
        for overlay in (EXAMPLE, resized_room, free_placement, oblique, dict(EMPTY, items={"instrument-stocker": {"yaw": 90}}), EMPTY):
            response = await self.client.put("/office/layout", json=overlay)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json(), overlay)
            self.assertEqual(json.loads(self.path.read_bytes()), overlay)
            reload = await self.client.get("/office/layout")
            self.assertEqual(reload.json(), overlay)
            self.assertEqual(reload.headers["etag"], response.headers["etag"])

    async def test_enlarged_meeting_room_keeps_table_scale_choice(self):
        room = {"label": "회의실", "bounds": [-38.704, -13.725, -20.661, -1.98], "finish": "carpet"}
        overlay = dict(EMPTY, sizes={"office": {"width": 39, "depth": 29.08}})
        for scale in (True, False):
            resized = dict(overlay, rooms={"meeting": dict(room, scaleTable=scale)})
            response = await self.client.put("/office/layout", json=resized)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual((await self.client.get("/office/layout")).json(), resized)
        invalid = dict(overlay, rooms={"meeting": dict(room, scaleTable="yes")})
        self.assertEqual((await self.client.put("/office/layout", json=invalid)).status_code, 422)

    async def test_existing_long_room_name_survives_unrelated_edit_until_renamed(self):
        room = {"bounds": [-4, 2, -1, 5.5], "finish": "tile", "label": "이전"*32}
        bg = dict(EMPTY, rooms={"quiet": room})
        self.path.parent.mkdir(parents=True)
        self.path.write_text(json.dumps(bg))
        read = await self.client.get("/office/layout")
        self.assertEqual(read.json(), bg)
        changed = dict(bg, signs={"fab": "공정실"})
        response = await self.client.put("/office/layout", json=changed, headers={"if-match": read.headers["etag"]})
        self.assertEqual(response.status_code, 200, response.text)
        invalid = dict(changed, rooms={"quiet": dict(room, label="다른 이름"*12)})
        self.assertEqual((await self.client.put("/office/layout", json=invalid)).status_code, 422)
        self.assertEqual((await self.client.put("/office/layout", json=EMPTY)).status_code, 200)
        self.assertEqual((await self.client.put("/office/layout", json=bg)).status_code, 422)

    async def test_scene_name_limits_and_sign_ids(self):
        room = {"bounds": [-4, 2, -1, 5.5], "finish": "carpet", "label": "작업실"}
        good = dict(EMPTY, items={"pkg-wire-bonder": {"label": "🌿" * 40}}, signs={"fab": "팹", "bay:0": "라인"},
                    rooms={"quiet": room})
        self.assertEqual((await self.client.put("/office/layout", json=good)).status_code, 200)
        for bad in (dict(good, signs={"bay:222": "없음"}), dict(good, signs={"fab": " "}),
                    dict(good, items={"pkg-wire-bonder": {"label": "장비\n"}}),
                    dict(good, rooms={"quiet": dict(room, label="a"*41)})):
            self.assertEqual((await self.client.put("/office/layout", json=bad)).status_code, 422)
        self.assertEqual((await self.client.get("/office/layout")).json(), good)

    async def test_invalid_edits_preserve_the_stored_file(self):
        self.assertEqual((await self.client.put("/office/layout", json=EXAMPLE)).status_code, 200)
        before = self.path.read_bytes()
        for overlay in (
            {}, {"version": True, "items": {}}, dict(EMPTY, version=2), dict(EMPTY, choices={}),
            dict(EMPTY, items={"__proto__": None}), dict(EMPTY, items={"archive-files": {"asset": "external"}}),
            dict(EMPTY, items={"desk-leader": {"desk_owner": ""}}),
            dict(EMPTY, items={"desk-query": {"desk_owner": "same"}, "desk-leader": {"desk_owner": "same"}}),
            dict(EMPTY, items={"archive-files": {"desk_owner": "someone"}}),
            dict(EMPTY, items={"archive-files": {"type": "unlisted"}}), dict(EMPTY, items={"archive-files": {"x": False}}),
            dict(EMPTY, items={"archive-files": {"z": "2"}}), dict(EMPTY, items={"archive-files": {"yaw": -90}}),
            dict(EMPTY, items={"archive-files": {"visitable": 1}}), dict(EMPTY, items={"archive-files": {"accent": "red"}}),
            dict(EMPTY, items={"archive-files": {"color": None}}), dict(EMPTY, items={"archive-files": {"station": "absent"}}),
            dict(EMPTY, items={"archive-files": {"linked_instrument": "absent"}}),
            dict(EMPTY, sizes={"hall": {"width": 2, "depth": 2}}),
            dict(EMPTY, sizes={"office": {"width": 3.75, "depth": 3}}),
            dict(EMPTY, sizes={"cleanroom": {"width": 0, "depth": 50}}),
            dict(EMPTY, rooms={"bad": {"label": "a", "bounds": [5, 0, 1, 2], "finish": "wood"}}),
            dict(EMPTY, rooms={"bad": {"label": "a", "bounds": [-4, 1.25, -2, 2], "finish": "tile"}}),
            dict(EMPTY, items={"archive-files": {"type": "sampler"}}),
            dict(EMPTY, items={"archive-files": {"visitable": False}}),
            dict(EMPTY, items={"archive-files": {"linked_instrument": "sampler"}}),
            dict(EMPTY, items={"desk-leader": None}), dict(EMPTY, items={"instrument-terminal": None}),
            dict(EMPTY, items={"instrument-visualization": None}),
            dict(EMPTY, items={"terminal": {"type": "desk", "x": 3, "z": 4}}),
            dict(EMPTY, items={"never-placed": None}), dict(EMPTY, items={"never-placed": {"x": 5}}),
            dict(EMPTY, items={"new": {"type": "sampler"}}),
            dict(EMPTY, items={"new": {"type": "queryTool", "x": 2, "z": 5}}),
            dict(EMPTY, items={"archive-files": {"yaw": False}}),
            dict(EMPTY, items={"archive-files": {"yaw": 360}}),
            dict(EMPTY, rooms={"never-placed": None}),
            dict(EMPTY, sizes={"office": {"width": 500.5, "depth": 30}}),
            dict(EMPTY, rooms={"small": {"label": "a", "bounds": [-4, 2, -2, 5], "finish": "tile"}}),
        ):
            with self.subTest(overlay=overlay):
                response = await self.client.put("/office/layout", json=overlay)
                self.assertEqual(response.status_code, 422)
                self.assertEqual(self.path.read_bytes(), before)
        for malformed in [b"{", b'{"version":1,"items":{"archive-files":{"x":NaN,"x":1}}}']:
            response = await self.client.put("/office/layout", content=malformed)
            self.assertEqual(response.status_code, 422)
            self.assertEqual(self.path.read_bytes(), before)

    async def test_stream_limit_and_readonly_guard(self):
        async def chunks():
            for _ in range(5):
                yield b" " * 16384
        self.assertEqual((await self.client.put("/office/layout", content=chunks())).status_code, 413)
        with patch.dict(os.environ, {"AGENT_OFFICE_UI_EDIT": "0"}):
            response = await self.client.get("/office/layout")
            self.assertEqual(response.headers["X-Office-Editable"], "0")
            self.assertEqual((await self.client.put("/office/layout", json=EMPTY)).status_code, 403)
        self.assertFalse(self.path.exists())

    async def test_custom_glb_types_resolve_only_to_manifest_assets(self):
        web = self.path.parent / "poc/web/public"
        web.mkdir(parents=True)
        manifest = json.loads((office_layout.ROOT / "poc/web/public/manifest.json").read_bytes())
        prop = {"type": "glb", "params": {"asset": "/assets/custom.glb"}}
        for name in ("stand", "another-stand"):
            manifest["office"]["layout"]["furniture"].append({"id": name, "prop": prop})
        (web / "manifest.json").write_text(json.dumps(manifest))
        with patch.object(office_layout, "ROOT", self.path.parent):
            for kind, status in [("glb-stand", 200), ("glb", 422), ("glb-another-stand", 422)]:
                overlay = dict(EMPTY, items={"copy": {"type": kind, "x": -6, "z": 2}})
                self.assertEqual((await self.client.put("/office/layout", json=overlay)).status_code, status)

    async def test_stale_writers_cannot_overwrite_a_peer(self):
        first = await self.client.get("/office/layout")
        headers = {"If-Match": first.headers["etag"]}
        edits = [dict(EMPTY, items={"archive-files": {"yaw": angle}}) for angle in (90, 180)]
        responses = await asyncio.gather(*(self.client.put("/office/layout", json=edit, headers=headers) for edit in edits))
        self.assertCountEqual([response.status_code for response in responses], [200, 412])
        winner = next(response for response in responses if response.status_code == 200)
        self.assertEqual((await self.client.get("/office/layout")).json(), winner.json())

    async def test_cors_exposes_readonly_and_conditional_save(self):
        origin = {"Origin": "http://localhost:8905"}
        result = await self.client.options("/office/layout", headers={
            **origin, "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": "if-match",
        })
        self.assertEqual(result.status_code, 200)
        result = await self.client.get("/office/layout", headers=origin)
        exposed = result.headers["access-control-expose-headers"].lower()
        self.assertIn("x-office-editable", exposed)
        self.assertIn("etag", exposed)

    async def test_write_failure_and_invalid_disk_data_are_reported(self):
        self.assertEqual((await self.client.put("/office/layout", json=EXAMPLE)).status_code, 200)
        with patch("collector.office_config.os.replace", side_effect=OSError):
            self.assertEqual((await self.client.put("/office/layout", json=EMPTY)).status_code, 503)
        self.assertEqual(json.loads(self.path.read_bytes()), EXAMPLE)
        self.assertEqual(list(self.path.parent.iterdir()), [self.path])
        self.path.write_text('{"version": 500}')
        self.assertEqual((await self.client.get("/office/layout")).status_code, 503)
