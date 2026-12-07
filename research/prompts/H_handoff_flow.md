Work in the current directory (poc/), an existing working PoC (read README.md, docs/PROJECT_STATE.md, docs/INTEGRATION_GUIDE.md, web/public/manifest.json, web/src/*.ts, collector/*.py, sdk/emitter.py first).

IMPORTANT environment rules: a live demo is running on port 8790 (poc/.tools/demo.sh). Do NOT kill, restart, or bind port 8790, and do not pkill uvicorn/python broadly. Use other ports (e.g. 8811+) for your own testing and kill only processes you started (by PID). Save screenshots to ../screenshots/.

## New target scenario (the product owner's request)
User asks in Open WebUI: "오늘 이상감지 이력 분석해줘" (analyze today's anomaly detection history). The visualization should tell this story:

1. ANALYSIS ROOM (new area, an office next to the cleanroom line, e.g. in front of / beside RECEIVING; desks with monitors, a data wall, a whiteboard; build from existing Kenney CC0 parts already in assets-src/tools pipeline or primitives matching the palette). The main "analyst" agent character works here: walks to desk, queries anomaly history via tools (e.g. mcp:fdc_alarm_history, mcp:spc_ooc_query, mcp:mes_lot_history -> show at desk/data wall spots), thinks, then writes a 1st-pass finding on the whiteboard: ranked suspected processes (e.g. "1. WIRE BOND 62%  2. MOLD 21%").
2. HANDOFF: for each suspected process, a lot traveler (small card/box with the run's LOT id) travels from the analysis room to that process station via the ceiling OHT rail (a small OHT vehicle carries it and lowers it), OR if simpler as fallback, the analyst walks it over. Multiple suspects -> parallel handoffs.
3. ENGINEERS: each line station has a resident engineer character idling/waiting at it (different suit accent color than the analyst, e.g. analyst white suit + blue hood, engineers white + process-colored armband/ring). On handoff arrival, the engineer shows a "!" bubble, receives the traveler, and works at the station (station motion + beacon running) while running process-specific tool calls (e.g. mcp:equipment_log, mcp:recipe_diff, mcp:spc_chart).
4. REPORT: the engineer presents the result: a result card (HTML overlay anchored above the station) with a title + short summary text (e.g. "WB-03 캐필러리 교체 후 본드 리프트 증가 추정"), status color (confirmed / not-confirmed), kept visible for a while and also listed in a new HUD panel "분석 리포트" (latest first). An engineer whose process is cleared shows a "이상 없음" card.
5. DELIVERY: when all engineer reports are back, the analyst consolidates (short "answer" step at desk) and the run completes (final answer delivered to the user; a small "답변 전달" effect). Engineers return to idle at their stations.

## Event schema v1 extensions (backward compatible; existing events must keep working)
- step_type additions: "handoff" (analyst -> engineer), "report" (engineer presents result).
- New optional fields: `parent_run_id` (child run's parent), `target_zone` (zone id for handoff, e.g. "wire_bond"), `summary` (<=280 chars, shown on result cards / whiteboard; opt-in, plain text), `role` ("analyst" | "engineer"; default analyst).
- Engineer work is a CHILD RUN: its own run_id (e.g. "<parent>-WB"), agent_id like "eng-wire_bond", parent_run_id = analyst run, role "engineer", and it carries target_zone of its station. The collector must accept and store these; snapshot must include them; seq/dedupe rules unchanged.
- The analyst's 1st-pass finding: a "thinking" or "answer" step may carry `summary`; the whiteboard shows the latest analyst summary for the run.
- Update sdk/emitter.py: step()/span() accept the new optional fields; add helpers `emitter.handoff(run_id, target_zone, summary=None)` and a way to create child-run emitters/spans for engineers (e.g. `emitter.child(parent_run_id, target_zone)` returning an object with step/span/report). Must remain non-blocking and never raise.

## Manifest
- Add `analysis_room` area definition (position, spots: desk, data_wall, whiteboard), `roles` routing (analyst step_routing to room spots; engineer stays at its station), `engineers` (zone -> character asset/tint, idle spot), OHT path (rail waypoints) and `handoff` style. Tool routing for analyst tools to room spots via patterns.
- Old-style events without role still map to the existing line routing (backward compatible).

## Simulator
Rewrite collector/simulator.py default scenario = the anomaly analysis story above with realistic but clearly FAKE back-end data (processes: wire_bond, mold, final_test, die attach not present -> use existing zones), 1-2 suspected processes per run, one sometimes cleared ("이상 없음"), timings so a full story takes ~45-70s at --speed 1. Keep the old scenario as `--scenario line`. Mark summaries as simulated in code comments only.

## Docs
- Update docs/INTEGRATION_GUIDE.md (Korean): add a section "이상감지 분석 시나리오 연결" showing how the real OpenAI-compatible server should emit: analyst tool calls, the handoff via a `handoff_to_engineer(process, finding)` tool (recommended pattern: LLM calls this tool; server spawns a process-specific engineer sub-agent run with its own tools), engineer child-run spans, report with summary, final answer. Update the security note: `summary` is displayed to everyone viewing the office; keep it short and non-sensitive.
- Update README.md schema table and PROJECT_STATE.md.

## Verify
Tests (add collector tests for new fields/child runs, web tests for role routing/handoff state), tsc, build, run collector (port 8811) + new simulator, take screenshots at key moments to ../screenshots/handoff-1-analysis.png, handoff-2-transfer.png, handoff-3-report.png (1440x970) and check them yourself; iterate until the story is clearly readable (whiteboard text legible, OHT/traveler visible, result cards not overlapping each other or labels). Run `npm --prefix web run build` at the end so web/dist is fresh.
Report in Korean: what changed, schema additions, emitter API, screenshots, remaining issues.
