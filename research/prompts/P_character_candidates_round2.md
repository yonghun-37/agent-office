Round 2 of character research for Agent Office. Work in /home/yonghun/project/agent-office. Read research/characters/REPORT.md (round 1), research/characters/viewer/ (round-1 renderer), poc/web/src/scene.ts and poc/web/src/models.ts (camera/lighting/character loading), poc/THIRD_PARTY_ASSETS.md, and look at screenshots/ui-4-verdict.png (current zoomed-out scene) and research/characters/contact-sheet-closeup.png (round 1).

## Why round 2
The product owner wants a broader, more diverse set of proposals. Round 1 effectively covered only two packs (Quaternius Ultimate Modular, Kenney Mini — and Kenney rendered broken). Many candidates lacked work/typing/talking clips and a real cleanroom-suit variant.

## Environment rules
- No changes to product code (poc/web/src, manifest, collector, openwebui) or running servers 8790/8791. Another Codex job may be editing poc/ and openwebui/ right now: do not touch them. Temporary static server on 8880+; kill only your PIDs.
- Work under research/characters/round2/ (raw downloads in research/characters/round2/src/, gitignored; playwright scratch in research/characters/.tools, gitignored). Keep only small previews + report in git.

## Scope: diversity across STYLE FAMILIES (aim 14-20 candidates, at least 2-3 per family)
A. Low-poly stylized realistic proportions (e.g. Quaternius Universal Base Characters + Universal Animation Library free set, Quaternius Ultimate Modular, others)
B. Chibi / big-head toon (reads well when zoomed out) — e.g. Kenney Mini Characters (FIX the broken pose from round 1: check skinning/bind pose, scale, multiple skins, clip retarget), KayKit non-fantasy if any, Quaternius chibi/Toon packs, Poly Pizza chibi office workers
C. Blocky / voxel (Kenney Blocky Characters, voxel workers on Poly Pizza/OpenGameArt/itch)
D. Minimal / abstract avatars (capsule/pill people, "lego-like" or geometric figures with a colored role badge — could even be procedurally built; include 1-2 procedural options you design yourself in Three.js as a baseline: e.g. pill body + head + visor, team color band, built-in cleanroom suit state)
E. Anime/VRM style (VRoid/VRM CC0 sample avatars, e.g. AvatarSample from VRoid Hub with permissive terms; check terms precisely) — note performance
F. Workwear / sci-fi suits usable as cleanroom gown (astronaut/hazmat/lab coat CC0 models, e.g. Quaternius Ultimate Space Kit astronaut, lab scientist models)
G. Paid reference only (do not download): Synty POLYGON Office / City / Lab, other commercial packs — list price/licence for internal web tool redistribution, with official preview image links.
Also consider: 2D billboard sprite characters in 3D (paper-cutout look) as a distinct style option (CC0 sprite packs) — one or two candidates rendered as billboards in the scene.

Licence rules: CC0 preferred, CC-BY OK (note attribution), avoid NC/ND and licences that forbid shipping the raw model file in a web bundle (Mixamo, Sketchfab Standard, most store EULAs unless clearly allowed). Verify licences on the actual pages/LICENSE files; mark unverified as 미검증.

For each candidate collect: name, author, URL, exact licence, format, rig type (humanoid? bone names), included clips (list), clips relevant to us (idle, walk, sit/typing/work, talk/gesture, cheer/yes, no/sad), diversity (body/hair/skin/outfit variants), raw + meshopt size, effort to make a cleanroom-suit variant of the SAME identity, fit with current Kenney/industrial low-poly scene.

## Rendering (fix round-1 issues)
- Reuse/extend the round-1 viewer with the same camera/lighting as poc/web; make sure skinned meshes render in proper bind/animated pose (use SkeletonUtils.clone, correct mixer per clone, handle multiple SkinnedMesh, scale normalization after pose).
- For each candidate render: (1) close-up idle + walk + best "work" clip frame, (2) in-scene scale on a light office floor at the CURRENT DEFAULT ZOOM (match screenshots/ui-4-verdict.png scale: characters ~ same pixel height as now), (3) cleanroom-suit treatment if feasible (better than a white repaint where possible: e.g. swap to a suit model of the same family, or a proper hood/mask attached to the head bone).
- Also render a "team lineup" per family: leader + 4 data-team members side by side with distinct role colors, so the owner can judge distinguishability.
- Outputs: research/characters/round2/renders/<id>-*.png, one contact sheet per family research/characters/round2/family-<A..F>.png, an overview sheet research/characters/round2/overview.png (one representative tile per candidate, numbered, plain-text label: number, name, licence), and research/characters/round2/lineups.png.

## Report
research/characters/round2/REPORT.md (Korean): per-family summary, full candidate table, top 3-4 recommendations as distinct DIRECTIONS (e.g. "치비 + 역할색 배지", "블록형", "로우폴리 사실형 + 동작 라이브러리", "절차적 미니멀") each with pros/cons, required extra work (clips, suit), estimated effort, and a recommended pick. Final message: short Korean summary with the image paths.
