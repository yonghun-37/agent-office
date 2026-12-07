Work in /home/yonghun/project/agent-office. Read poc/README.md, poc/docs/PROJECT_STATE.md, poc/docs/INTEGRATION_GUIDE.md, poc/web/index.html, poc/web/src/*.ts, poc/web/src/style.css, poc/web/public/manifest.json, poc/collector/simulator.py first. Look at screenshots/team-2-parallel.png and screenshots/team-wide-1920.png (current state).

## Environment rules (strict)
- Live collector 127.0.0.1:8790 and demo 8791 are running: do NOT kill/restart/bind them; no broad pkill. Use 8850+ for tests; kill only your own PIDs.
- Do NOT change the collector event schema, Open WebUI objects, or the Open WebUI tool/filter. Frontend + manifest (+ simulator pacing only if needed).
- All assets/fonts must work OFFLINE (corporate air-gapped): self-host fonts via npm (e.g. @fontsource/ibm-plex-sans-kr, pinned) bundled by Vite; no CDN.
- Screenshots to screenshots/.

## A. Concept fix (product owner): the cleanroom must not contain process equipment labelled by process
New concept, apply consistently:
- OFFICE (outside the cleanroom): leader command desk + team desks (data steward, query engineer, doc researcher, structure analyst) + glossary kiosk, catalog shelf, doc library, structure table, evidence board, AND an ENGINEERING ZONE with the process engineers' desks (nameplates "다이 어태치 담당", "와이어 본드 담당", "몰드 담당", "파이널 테스트 담당"). handoff_to_engineer => leader assigns to that engineer's desk in the office.
- AIR SHOWER = data access control. Anyone who touches production data (sql tool_kind: query engineer AND process engineers running scoped sql) gowns up and goes through the air shower.
- CLEANROOM = "데이터 팹" (protected production data area). Contents: a DATA STOCKER holding FOUP-like carriers = tables/partitions labelled with DATA names (fdc_alarm_daily, spc_measure, mes_lot_hist, eqp_event, recipe_change_log, test_bin_summary, ...; derive from agent_office_world catalog), an OHT rail whose vehicle actually carries the FOUP of the table referenced by the query (parse table names from artifact.sql / artifact.title when available, else a generic carrier) from the stocker to a QUERY TOOL (styled like metrology equipment: load port, scan beam, rows/ms readout on its screen, signal tower light: green run / amber wait / red alarm on SQL error). Remove the process-labelled equipment bays (DIE ATTACH/WIRE BOND/MOLD/FINAL TEST) from the cleanroom. Process names appear only on engineer nameplates and data labels.
- Stale-data scenario: the stale table's FOUP in the stocker shows an amber hold tag.
- Update manifest structure (office zones, engineering desks, stocker slots, query tool, OHT path), team mapping (engineers as team members keyed by target_zone/process), docs.

## B. Camera: less cramped, zoomed out
- Default framing zoomed out so office + air shower + data fab fit with generous margin; nothing cut off at 1440x970, 1920x1080; mobile usable.
- Add user controls: mouse wheel / pinch zoom (clamped), drag to pan (clamped), a "전체 보기" button to reset, and optional "따라가기" toggle that gently follows the active member. Keyboard accessible buttons.

## C. UI redesign (design plan, follow it)
Subject: realtime view for semiconductor back-end engineers/managers of what the AI analysis agent is doing and why.
Palette (cleanroom lighting, light theme; replace the current dark teal theme):
- 클린룸 화이트 #EEF2F2 (page), 패널 #F8FAFA, 그래파이트 #1D2529 (text), 스틸 #6B7A80 (secondary text/lines)
- Status = equipment SIGNAL TOWER semantics: 가동 #2F9E5F, 대기 #E0A21B, 알람 #D2392B, 호출/인계 #2E6FD0
- 포토 구역 옐로 #F4C542 only for "inside the cleanroom / data access" highlights.
- 3D scene materials re-tuned to match (light floors, office warm-neutral vs cleanroom cool white, yellow accent light at the air shower).
Type: IBM Plex Sans KR only (self-hosted), weights 400/500/600/700; tabular numerals for numbers; clear scale (e.g. 13/15/18/24/32). No monospace small labels, no ALL-CAPS eyebrows, no "A · B · C" middle-dot meta strings, no "→" appended to links, no identical card chrome around every panel.
Layout:
```
┌ Agent Office ── current question (from turn label) ─────────── ● 연결됨 ┐
│                                                  │ LOT 트래블러          │
│   3D scene = hero, most of the viewport          │ question, stages 1-8  │
│   (zoom/pan controls bottom-right)               │ with inspection stamps│
│                                                  │ final verdict stamp   │
│ [work board strip: 대기/진행/완료, translucent]   │ evidence list         │
└──────────────────────────────────────────────────┴───────────────────────┘
   event log = collapsible drawer (closed by default on narrow screens)
```
- The ONE signature element: the right column is a paper LOT TRAVELER (작업 전표): off-white paper with subtle ruled lines, the question at top, the 8 stages as rows; each completed stage gets a small round inspection stamp (ink red/blue, slight rotation, "완료"/"재방문 1"); final verdict as a large stamp ("이상 확인" red, "이상 없음" green, "데이터 이상" amber) that lands with one short orchestrated motion. Metrics (조사 공정 / 이상 확인 / 데이터 이상 / 도구 호출 / 데이터 팹 입실) as a compact header row on the traveler. Everything else stays quiet.
- Work board becomes a thin translucent strip over the bottom of the scene (collapsible), assignee color chips.
- Speech bubbles/labels in the scene: same type family, high contrast, smaller footprint; avoid overlap (existing collision logic).
- Copy: plain Korean, sentence style, user perspective (e.g. "연결됨", "연결이 끊겼습니다. 다시 연결하는 중", empty state "Open WebUI에서 질문하면 여기에서 진행 과정이 보입니다").
- Accessibility: visible keyboard focus, prefers-reduced-motion (no stamp animation/particles), contrast AA, responsive to mobile (traveler becomes a bottom sheet).

## Verify
Web tests updated/added (camera clamp, table-name extraction for FOUP, engineer mapping), existing tests pass, tsc, `npm --prefix poc/web run build` at the end. Temporary collector on 8850 + simulator (bond_lift, stale_data, a parallel case): screenshots screenshots/ui-1-overview.png (1440x970 idle/empty + zoomed-out framing), ui-2-datafab.png (query engineer in data fab, OHT carrying a table FOUP to the query tool), ui-3-engineering.png (handoff to engineer desk), ui-4-verdict.png (traveler with stamps and final verdict), ui-wide-1920.png, ui-mobile.png. Critique them yourself against the plan (remove one accessory) and iterate.
Update docs (README/INTEGRATION_GUIDE/PROJECT_STATE) for the new concept.
Report in Korean: what changed, design tokens, manifest changes, screenshots, remaining issues.

## Note
A previous run of this same task was stopped early and left partial files (poc/docs/specs/data-fab-traveler/, poc/web/tests/data-fab.test.mjs). Review them and continue/replace as appropriate.
