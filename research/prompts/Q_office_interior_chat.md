Work in /home/yonghun/project/agent-office. Read poc/README.md, poc/docs/PROJECT_STATE.md, poc/docs/INTEGRATION_GUIDE.md, poc/web/index.html, poc/web/src/*.ts, poc/web/src/style.css, poc/web/public/manifest.json, poc/collector/simulator.py, poc/tools/assets/ (asset pipeline, sources), poc/THIRD_PARTY_ASSETS.md. Look at screenshots/team-only-1.png and team-only-2-verdict.png (current state).

## Environment rules (strict)
- Live 8790 / demo 8791 running: do not kill/bind; no broad pkill; use 8890+ for tests; kill only your PIDs.
- Another job writes under research/characters/ — don't touch it. Characters themselves are NOT in scope (a separate character swap comes later): keep the current character model, but make the layout work for any ~1.6m humanoid.
- No collector event schema changes, no Open WebUI changes. Frontend + manifest + assets (+ simulator text only if needed).
- Assets: free licences only (CC0 preferred, e.g. Kenney Furniture Kit, Kenney/Quaternius furniture/interior packs, Poly Pizza CC0); record sources/licences in the asset pipeline and THIRD_PARTY_ASSETS.md; meshopt; keep total added asset size reasonable (< ~3 MB). Offline only.

## A. Office interior: make it look like a real, well-designed office
Product owner: "사무실 인테리어 잘 꾸미고 그럴싸하게. 휴게실, 회의실 이런것도 만들고. 책상 배치도 딱딱 이쁘게."
- Plan a floor plan first (ASCII in the record doc) on a clean grid: walls/partitions with door openings, glass wall for the meeting room, consistent aisle widths, everything axis-aligned and evenly spaced.
- Zones:
  - 업무 구역: leader desk (slightly larger, facing the team) + 4 data-team desks in a tidy cluster (e.g. 2x2 bench with monitors, chairs, desk lamps, cable-free), each desk with role nameplate/color accent.
  - 회의실: glass-walled room with a table, chairs, a wall screen/whiteboard. Use it in the story: at the 판정 stage (step_type verify / answer start), the leader and the members who contributed walk into the meeting room; the wall screen shows the verdict; afterwards they return.
  - 휴게실 / 라운지: sofa, coffee machine, water dispenser, plants, small round tables. Idle members (no task for a while) drift there and come back when assigned (keep it subtle, deterministic, not jittery; respect reduced motion = no wandering).
  - 자료 공간: keep glossary kiosk, data catalog shelf, doc library, structure table, evidence board, but integrate them as real office furniture (bookshelves, a kiosk by the entrance, a pinned board on a wall) aligned to the grid.
  - Entrance/reception near the air shower corridor; the air shower + data fab stay as-is (polish alignment only).
- Interior polish: floor materials per zone (carpet tiles in work area, wood in lounge, light tile in corridor), wall segments with low height so the isometric view stays readable (cutaway walls), plants, rugs, ceiling-light pools (cheap: emissive decals / light planes, not many real lights), window wall on the outer edge. Keep the light cleanroom palette from the existing design tokens.
- Re-fit the default camera to the new layout (generous margin, nothing cut off at 1440x970 / 1920x1080, mobile OK). Performance: keep 60fps-ish; use instancing/merged static geometry where easy.
- Update manifest so zones/desks/rooms/waypoints are data-driven; pathing must not walk through walls/furniture (simple waypoint graph per zone + door nodes is fine).

## B. Right column: replace the "work log"-like traveler with an AI team conversation
Product owner: "오른쪽에는 이상한 작업 로그 같은거 대신에 AI들 대화를 보여줘. 어떤 일 진행하고 있는지 대화형 느낌으로."
- Replace the LOT traveler column with a chat-style team conversation (like a team messenger thread):
  - The user's question appears first (from the turn label) as the user's message.
  - The leader posts assignments addressed to members ("쿼리 엔지니어님, 어제 WB 알람 이력 조회 부탁드려요"), members reply when they start ("네, 데이터 팹 들어갑니다") and when they finish with the concrete result (rows/table/finding from summary/artifact), errors as honest messages ("쿼리 오류가 났어요. 컬럼명을 고쳐서 다시 조회할게요"), leader's short reasoning updates between steps, and the final verdict as the leader's message with a compact verdict card (이상 확인 / 이상 없음 / 데이터 이상 + one-line reason + evidence count; expandable evidence list). The verdict stamp idea can live on that card (one short motion, reduced-motion respected).
  - Messages are generated deterministically from events (templates keyed by tool_kind/step_type/status, filled with label/summary/artifact fields; Korean, natural, short, varied by a few templates but stable for the same event_id). Do NOT fabricate facts: only use data present in the events; otherwise generic phrasing.
  - Avatars: role color circle + role initial/icon, name = role label; leader distinguished. Typing indicator ("쿼리 엔지니어가 작성 중…") while a member's step is running. Timestamps (HH:MM) subtle. Auto-scroll to bottom unless the user scrolled up ("새 메시지" pill to jump).
  - Multiple runs/sessions: thread separator per run (질문 단위), latest run first-class; parallel runs interleave in time order with the run's question as a small reference.
  - Keep a compact progress indicator at the top of the column (current stage name + 단계 n/7 as a slim bar) — no big metrics grid.
- Speech bubbles in the 3D scene should match the chat (short version) so the two views feel linked; clicking a chat message highlights/follows that member in the scene.
- Remove the bottom event-log drawer from the default UI (keep it accessible as a small "원본 이벤트" toggle for debugging, closed by default). Keep the work board strip if it still adds value, else fold it into the chat (your call; justify).
- Mobile: chat becomes a bottom sheet.
- Accessibility: chat is an aria-live="polite" log, keyboard focus visible, contrast AA.

## Verify
Web tests for message generation (templates per tool_kind/status, no fabrication, stable ids), pathing (no wall crossing on the waypoint graph), meeting-room gathering trigger. All suites: cd poc && .venv/bin/python -m unittest discover -s collector/tests; poc/.venv/bin/python -m unittest discover -s tests; poc/.venv/bin/python -m unittest discover -s openwebui/tests; npm --prefix poc/web test; typecheck; build.
Temporary collector 8890 + simulator (bond_lift, stale_data, a parallel 2-run case). Screenshots (1440x970 unless noted) to screenshots/: office-1-overview.png (whole office, idle members in lounge), office-2-working.png (team at desks + chat mid-run), office-3-meeting.png (meeting room gathering + verdict on wall screen + verdict card in chat), office-4-datafab.png (query engineer in data fab + chat error/retry if possible), office-wide-1920.png, office-mobile.png. Critique against the brief (tidy grid, believable office, chat reads like a real team) and iterate at least once.
Update docs. Report in Korean: floor plan, assets added (licence), chat design, screenshots, remaining issues.
