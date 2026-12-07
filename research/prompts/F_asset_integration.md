Work in the current directory (poc/), an existing working PoC (read README.md, docs/PROJECT_STATE.md, web/public/manifest.json, web/src/models.ts, web/src/scene.ts first). Also read ../research/D_gltf_assets.result.md, which is the asset research to follow.

Goal: replace the primitive placeholders with real FREE glTF assets, changing code only where the manifest/loader genuinely needs it.

Steps:
1. Download (from the official creator pages/mirrors) ONLY CC0 assets for now:
   - Kenney Factory Kit (conveyors, robot arm, scanner, machines, boxes, screens), Kenney Space Station Kit and/or Modular Space Kit (walls, floor, consoles), Kenney Space Kit monorail parts if useful for the OHT rail.
   - KayKit Adventurers (Rogue_Hooded) + KayKit Character Animations (Rig_Medium) for the agent character; if their download requires an itch.io flow that can't be scripted, fall back to Quaternius / Vuena Astronaut (CC0) or another CC0 rigged+animated glTF character you can actually fetch.
   - tevy Cleanroom Airlock (CC0, use LOD2) if downloadable.
   Keep raw downloads in assets-src/ (gitignored) with the original license files. Verify the license file/page for each before use; skip anything whose license you cannot confirm. Do NOT use CC-BY or custom-license assets in this pass.
2. Build a reproducible pipeline: tools/assets/ with a script (node, using @gltf-transform/cli or core, pinned) that: picks the needed files, normalizes scale (meters) and origin (base-center), optionally merges/kitbashes simple station compositions, renames animation clips to app states (idle, walk, work, cheer, error) via a mapping file, applies prune/dedup + meshopt compression + texture resize (<=1024, palette atlases 512), and outputs to web/public/assets/. Document the command in README.
3. Character: recolor to an off-white cleanroom "bunny suit" (material/atlas tint), remove fantasy props/weapons if present. If no error/confused clip exists, map error to a short reaction (e.g. hit/no) and note it.
4. Stations: per D research table, compose each zone (RECEIVING, AOI, EQUIP CELL, WIRE BOND, MOLD, FINAL TEST, SHIPPING, IDLE BAY) from Kenney parts with consistent palette (matte white equipment, blue-gray frames, dark teal windows). Gaps with no free model (FOUP, wire bonder head, test handler, OHT vehicle) may stay primitive-built but should match the palette. Keep floating labels.
5. Update web/public/manifest.json only (plus minimal loader fixes if required: e.g. scene-level scale/offset fields, per-station multiple parts array). Missing assets must still fall back to primitives.
6. Write THIRD_PARTY_ASSETS.md (file | original title | author | URL | exact license | modifications | date). Show credits link in HUD footer.
7. Verify: npm test, tsc, npm run build, run collector + simulator, take a browser screenshot (headless Chromium/playwright if available) to /tmp/agent-office-browser/assets.png and check that models render, the character animates walk/work, and total public/assets size is reasonable (report MB). Fix until it works.
Report at the end in Korean: what assets were used (with licenses), pipeline command, size, screenshot path, gaps remaining.
