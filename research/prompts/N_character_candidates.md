Research + render task (no product code changes). Work in /home/yonghun/project/agent-office. Read poc/README.md, poc/THIRD_PARTY_ASSETS.md, poc/web/public/manifest.json, poc/web/src/models.ts, poc/tools/assets/ (build pipeline), and look at screenshots/ui-4-verdict.png and screenshots/ui-2-datafab.png to see the current characters (KayKit fantasy Rogue recolored) which the product owner dislikes.

## Environment rules
- Do NOT modify poc/web/src, manifest, collector, openwebui, or running servers (8790/8791). No broad pkill. Use port 8860+ for any temporary static server and kill only your PIDs.
- Put everything under research/characters/ (downloads under research/characters/src/ which must be gitignored via a .gitignore inside research/characters/; keep only small preview images + report in git).

## Goal
Find 6-8 candidate human character models for the Agent Office scene: office analysts/engineers (leader, data team, process engineers) and the SAME characters (or a variant) in a cleanroom bunny suit for inside the data fab. Requirements:
- License usable in an internal corporate tool: CC0 preferred, CC-BY acceptable (note attribution), avoid NC/ND, avoid assets that forbid redistribution in an app if we ship GLB files in the web bundle (check carefully; e.g. Mixamo, Sketchfab "Standard", itch custom licences).
- glTF/GLB available (or clean FBX->GLB conversion), rigged humanoid with animations or a compatible animation set: idle, walk, typing/working at desk, talking/gesturing, cheer, sad/error. Note which clips exist.
- Style should fit an isometric, zoomed-out, clean low-poly/stylized industrial scene (not fantasy, not hyper-real), readable at small size; variety of appearance (gender/age/hair/clothes) so team members are distinguishable; ideally modular outfits/colors.
- Reasonable size (aim < 1.5 MB per character after meshopt; report raw size).
Candidate sources to check (verify licences on the actual pages; do not invent): Quaternius (e.g. Ultimate Modular Men/Women, Universal Animation Library, Ultimate Animated Character Pack), Kenney (Mini Characters, Animated Characters), KayKit non-fantasy packs if any, Poly Pizza, Mixamo (licence caveats), Ready Player Me (status/licence 2026), VRoid/VRM CC0 sample avatars, Synty (paid; mention only as paid reference), Sketchfab CC0/CC-BY office/scientist/cleanroom/lab-worker models, OpenGameArt, itch.io CC0 packs, "Universal Base Characters" (Quaternius), etc.

## Render a comparison
For each candidate you can legally download: load it in a small standalone Three.js page under research/characters/viewer/ (reuse poc/web's three version) with the SAME orthographic isometric camera angle, lighting and light floor as the current Agent Office (approximate from poc/web/src/scene.ts), render at two zoom levels (close-up ~ 2 characters fill frame, and in-scene scale matching the current default zoom), in (a) office outfit and (b) a quick bunny-suit treatment (material override to white + hood/mask color if possible), playing idle and walk (capture 1 frame each). Save PNGs to research/characters/renders/<candidate>-*.png and build ONE contact sheet research/characters/contact-sheet.png (grid, each tile labeled with a number + name + licence in plain text) plus contact-sheet-closeup.png.
Use headless Chromium (playwright in a scratch dir under research/characters/.tools, gitignored).

## Report
research/characters/REPORT.md (Korean): table of candidates (번호, 이름, 제작자, URL, 라이선스 정확히, 형식, 리깅/애니메이션 클립 목록, 다양성, 용량, 방진복 처리 난이도, 장단점), top 3 recommendation with reasoning, and the integration plan (how to swap into manifest/models pipeline, clip mapping, team color/badge strategy). Mark anything unverified as 미검증. Final message: short Korean summary with the contact sheet paths.
