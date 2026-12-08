# AE — Data fab with varied analysis equipment, in-fab analysis animation, bigger space

Work in this worktree (`/home/yonghun/project/agent-office-fab`, branch `fab-expansion`). `poc/web/node_modules`,
`poc/.venv`, `poc/.tools` are symlinks to the main checkout — do not modify their contents, do not `git add` them.
Another Codex job is editing the main checkout concurrently (opencode adapter: chat/caption badge, team mapping);
keep your changes focused on the fab, layout, props, camera and scene motion so the later merge is clean.

## User request (Korean, verbatim)
"팹쪽에는 좀 다양한 설비들을 구현해주고. 데이터 분석할때 팹쪽으로 들어가서 여기저기 실험하고 분석하는 애니메이션을
보여주면 될 것 같아. 시뮬레이션 공간도 좀 키워주고."
Earlier feedback that still applies: equipment carrying **process names** (wire bond, mold, final test …) does not fit
the concept — this is a **data fab**: the fab is a metaphor for the data platform, equipment = data/analysis
instruments. Characters are cute 3-head-tall (3등신) authored models; space felt cramped relative to characters.

## Read first
`poc/docs/ASSETS.md`, `poc/docs/ADD_A_TOOL.md`, `poc/web/public/manifest.json` (+schema), `poc/web/src/fab.ts`,
`scene.ts`, `office-layout.ts`, `office-props.ts`, `props/catalog.ts`, `analyst-passage.ts`, `character-motion.ts`,
`camera*.ts`, `team.ts`, `playback.ts` (burst pacing dwell for cleanroom tools), `research/characters/authored/NOTES.md`
(34 clips, attach points, props), `poc/THIRD_PARTY_ASSETS.md`, `research/characters/authored/scripts/` (Blender 4.5
portable at `poc/.tools/blender`).

## 1. Equipment (6–8 new instruments, license-clean)
Design a data-fab lineup whose silhouettes borrow from real semiconductor metrology/analysis tools (so it reads as a
fab) but whose **labels and roles are data functions**. Suggested set — adjust if you have better ideas:
- 조회 장비 (existing query tool; keep) — SQL/ClickHouse
- 분포 분석기 — histogram/stat instrument (CD-SEM-like column + screen)
- 상관 분석 스테이션 — two-arm probe station with linked screens
- 시계열 스코프 — oscilloscope-like rack with scrolling traces
- 이상 탐지 챔버 — inspection chamber with scanning light/beam
- 검증 벤치 — validation bench: glove-box/compare two samples (stale vs fresh table)
- 샘플링 로봇 / 소터 — small robot arm picking table "wafers"/FOUP cards
- 시각화 월 — large display wall where results are assembled
Each needs idle ambient motion (lights, scanning beam, screen traces, robot arm cycle) that intensifies while in use.
Make them either with the Blender scripts (authored, consistent cute style, our own work) or by composing CC0 sources
already in `poc/assets/sources/`. Record provenance in `poc/THIRD_PARTY_ASSETS.md` / `poc/tools/assets/sources.json`
like existing entries. Keep GLBs meshopt-compressed and small (budget: total new equipment ≤ ~1.5 MB). Register them in
the props catalog / manifest so stations can reference them (the station model already supports `prop` and `spot`).

## 2. In-fab analysis animation
When a data-analysis tool runs (cleanroom-requiring stations, query/stat/validation kinds), the assigned member — after
the existing air-shower suit-up — should **move around the fab**: visit 2–4 instruments in a plausible sequence for that
tool kind (e.g. query: stocker → query tool → 분포 분석기 → 시각화 월; validation: stocker → 검증 벤치 → 조회 장비),
playing fitting clips at each (inspect/peer, tap console, carry FOUP/tablet prop, wait while machine runs, note-taking,
small cheer on success, shock on error). OHT/stocker keeps delivering the table FOUP. Multiple simultaneous data tools →
different members at different instruments without collisions. Must still finish naturally when the tool finishes
(wrap up and walk out through the air shower), and must degrade gracefully when a tool finishes quickly (shorter tour)
or when playback is compressed (backlog). Reduced-motion: no wandering, just the main instrument.
Expose the per-kind instrument route in the manifest (e.g. `stations[].fab_route: [instrument ids]`) so the company can
remap when they add MCP servers/tools — document in `ADD_A_TOOL.md`.
Update `playback.ts` cleanroom dwell if the tour needs more/less time (keep tests green).

## 3. Bigger space
- Enlarge the data fab substantially (it needs room for the new instruments + walking routes; ≈1.6–2× its area) and
  the office moderately if aisles need it; keep the narrowest aisle ≥ 2.5× character width. Update office-layout,
  navigation graph, `?debug=layout` overlay, camera bounds/default framing.
- Give the scene more screen: make the right chat panel collapsible (toggle button, remembers state in localStorage,
  collapsed on narrow/mobile by default with an unread dot), and let the scene use the freed width. Keyboard-accessible.
- Default camera should frame both office and fab at a scale where characters are still readable (~40px+ at 1440px
  wide); "전체 보기" fits everything; "따라가기" follows into the fab.
- Performance: keep draw calls reasonable (instancing/merging static geometry); report SwiftShader FPS before/after.

## Verification
- Run a temp collector serving your built web on port **8860+** (`cd poc && .venv/bin/python -m collector 8861`), never
  8790/8791/8850-8859, kill only your own PIDs. Drive LOTs with `poc/collector/simulator.py` or posted events including
  query + validation tools and two concurrent data tools. Playwright screenshots over time showing the tour across
  instruments, plus wide (1920), 1440 and mobile, chat collapsed/expanded → `screenshots/fab-*.png`. Look at them
  critically and iterate (rendering quality, overlapping labels, characters clipping into machines).
- `cd poc/web && npm test`, `npx tsc --noEmit`, `npm run build`; Python collector/openwebui tests.
- You cannot commit. Leave changes in this worktree. Write `research/AE.result.md` with: equipment list + provenance,
  routes, layout numbers (area, aisle), FPS, screenshots, tests, unverified items.
