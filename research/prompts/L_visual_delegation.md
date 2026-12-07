Work in /home/yonghun/project/agent-office. Read poc/README.md, poc/docs/PROJECT_STATE.md, poc/docs/INTEGRATION_GUIDE.md, poc/web/public/manifest.json, poc/web/src/*.ts, poc/collector/simulator.py, agent_office_world/, and research/K_subagent_feasibility.md (context only) first.

## Environment rules (strict)
- Live collector on 127.0.0.1:8790 and simulator demo on 8791 are running: do NOT kill/restart/bind them and do not pkill broadly. Use ports 8840+ for tests; kill only your own PIDs.
- Do NOT change Open WebUI objects, the collector event schema, or the Open WebUI tool/filter behavior. This is a FRONTEND (+ simulator pacing if needed) task. Existing events must drive everything.
- Screenshots to screenshots/ at repo root.

## Product owner decisions
1. "Subagent feel" is a VISUALIZATION ONLY effect: the real agent stays a single leader model calling tools. Every tool call event is rendered as the LEADER delegating the task to a specialist team member, who performs it and reports back.
2. Make the whole simulator space BIG and roomy ("큼직큼직하게"): the 3D scene should be the hero, using most of the viewport; zones spaced out with generous walkways; characters, props and labels larger and readable at a glance; less clutter.

## Delegation visualization
- Team (manifest-configurable): 리더 (leader, at a central 관제 데스크 / command desk next to a 작업 보드 kanban: 대기 / 진행 / 완료), 데이터 스튜어드 (tool_kind glossary + catalog), 쿼리 엔지니어 (sql; goes through the air shower into the cleanroom data terminal as today), 문서 리서처 (rag), 구조 분석가 (structure). Process engineers stay in their cleanroom bays (handoff_to_engineer is already a real sub-agent; keep its flow but render it as the leader assigning to the bay engineer the same way).
- Mapping: manifest `team.members[]` {id, label, color/badge, desk position, tool_kinds[], tool_name_patterns[] overrides}. Unknown tool_kind -> leader does it himself (or a generic "assistant" member).
- On tool started: leader faces the member, speech bubble with a short instruction (from event label/artifact title, e.g. "데이터 스튜어드, 카탈로그 확인 부탁해"), a work-order card flies from the command desk to the member's desk; a kanban card appears in 진행 with assignee badge. Member stands up and walks to their work zone (catalog shelf, glossary kiosk, doc library, structure table, or air shower -> cleanroom data terminal) and works (existing zone effects).
- On tool succeeded/failed: member walks back to the leader (or a report card flies if the member is far/inside the cleanroom and more tool calls are queued), report bubble with a short artifact summary, card pinned to the evidence board, kanban card -> 완료 (red if failed). Waiting members idle at their desks (subtle typing/idle) so the team is always visible.
- Parallel tool calls (several open tools) -> several members move simultaneously; the leader shows a "보고 대기 N" indicator.
- Timing: events may arrive faster than animation. Implement a per-member animation queue with minimum readable dwell (~1.2-2 s per assignment) and compression when backlog grows (skip walks, fly cards instead); never block or reorder state; final state must always match the latest events. Respect prefers-reduced-motion.
- Leader states: turn started -> "계획 중" at the command desk; thinking -> leader thinking; answer -> leader compiles report and a "답변 전달" effect.
- Route card / metrics / event log stay; event log lines can show "리더 → 쿼리 엔지니어: ClickHouse 조회".

## Bigger space
- Rebalance layout: make the 3D canvas take most of the viewport (e.g. HUD panels as compact overlay or a slim side column that can collapse); increase world scale/spacing between zones (office zones, command desk, team desks, airlock, cleanroom terminal, process bays), wider walkways; camera framing tuned so everything is visible but large (desktop 1440x970 and 1920x1080; mobile still usable). Larger labels with good contrast; avoid label overlap (reuse existing collision logic).
- Keep the cleanroom/air-shower concept and process bays.

## Simulator
- No schema change. If needed, adjust pacing so the delegation story reads well at --speed 1, and occasionally emit two parallel tool calls (e.g. doc_search + product_structure together) so parallel delegation is demonstrated. Keep all scenarios working.

## Docs
- poc/README.md + poc/docs/INTEGRATION_GUIDE.md: explain that the team/delegation is a visualization mapping from tool_kind (not real sub-agents, except process engineers via handoff_to_engineer), and how to configure team members in the manifest.
- Update PROJECT_STATE.md.

## Verify
Web tests for tool_kind->member mapping, queueing/compression, parallel assignment; existing tests pass; tsc; `npm --prefix poc/web run build` at the end. Run a temporary collector on 8840 + simulator scenarios (bond_lift and stale_data at least) and take screenshots: screenshots/team-1-assign.png (leader assigning, kanban), team-2-parallel.png (two members working at once), team-3-cleanroom.png (query engineer in cleanroom), team-4-report.png (reports back / final), each at 1440x970, plus team-wide-1920.png at 1920x1080 and team-mobile.png. Look at them and iterate until the delegation story and the bigger space read clearly.
Report in Korean: what changed, manifest fields, screenshots, remaining issues.
