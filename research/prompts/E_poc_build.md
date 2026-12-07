Build a minimal working PoC in the current directory (poc/). Keep it small, clean, and runnable offline after install.

Product: a "virtual office" visualizer for an AI agent, themed as a semiconductor back-end (packaging/test) line. The agent runs inside an OpenAI-compatible server that calls tools and MCP servers; that server will POST step events to a collector, which streams them to the browser.

Architecture:
1. collector/ : Python FastAPI app.
   - POST /events  (accepts one event JSON, validates with pydantic, assigns seq per run_id, dedupes by event_id)
   - GET /stream   (SSE; on connect send a snapshot of current state per agent/run, then deltas; support Last-Event-ID replay from an in-memory ring buffer)
   - GET /healthz
   - Serves the built frontend statically (optional) and CORS for dev.
   Event schema (schema_version 1): event_id, session_id, run_id, step_id, parent_step_id, seq, agent_id, step_type in [turn, thinking, retrieval, tool, answer, verify, user_input], status in [started, running, waiting, succeeded, failed, cancelled], tool_name, tool_call_id, label, occurred_at. No prompt/document content.
   - simulator.py : a script that POSTs a realistic sequence of events for 1-3 concurrent runs (turn start -> retrieval -> several tool calls incl. "mcp:mes_query" -> thinking -> answer -> verify (sometimes fail and loop back) -> turn succeeded), with random timing.
   - sdk/emitter.py : tiny non-blocking helper (background thread + bounded queue + short timeout) that the real OpenAI-compatible server can import: `emitter.step(run_id, step_type, status, tool_name=..., label=...)` plus a context manager `with emitter.span(run_id, "tool", tool_name="x"):` that emits started/succeeded/failed. Must never block or raise into the caller.

2. web/ : Vite + TypeScript + Three.js (no React).
   - Orthographic isometric camera, simple lighting, light-gray cleanroom floor grid.
   - Loads public/manifest.json which maps: zones -> {station id, position, label}, stations -> {asset: path to .glb OR "primitive:<kind>", anim map state->clip name, color}, characters -> {asset or primitive, anim map}, tool_routing -> {tool_name pattern -> zone}, step_routing -> {step_type -> zone}.
   - Asset loader: if asset is a .glb, load with GLTFLoader (+ meshopt decoder) and play clips via AnimationMixer by mapped names; if missing or "primitive:*", build a placeholder from boxes/cylinders with a floating text label (e.g. "WIRE BOND", "FINAL TEST"). The PoC must look fine with ZERO external assets (all primitives); real glTF assets are dropped into web/public/assets later by editing only the manifest.
   - Zones laid out as a line: RECEIVING(lot start) -> AOI(retrieval) -> EQUIP CELL(tool) -> WIRE BOND(thinking) -> MOLD(answer) -> FINAL TEST(verify) -> SHIPPING(deliver/turn succeeded). Each run = one "lot" with a floating lot ID tag that follows its agent character.
   - Agent character (placeholder capsule in white "bunny suit" color) walks (simple straight-line/waypoint movement along an aisle) to the zone for the current step; station glows/animates while running; waiting = pulsing yellow; failed = red flash; succeeded turn = goes to shipping then idle area.
   - State machine decoupled from rendering (state.ts consumes SSE events, renderer animates toward latest state; handles parallel tool calls by staying at equip cell until all done).
   - Small HUD: connection status, active lots, recent event log, and a simple "yield" counter (verify passed / verify executed).
3. README.md (Korean): how to run (collector, web dev server, simulator), the event schema, how to drop in a glTF asset and edit manifest.json (with example), and how to integrate emitter.py into an OpenAI-compatible server around tool/MCP calls.

Constraints: pin dependency versions; Python deps in collector/requirements.txt; use `uv` or plain pip+venv; npm for web. Actually install dependencies and verify: run the collector, run the simulator against it, curl /stream briefly to confirm events flow, and run `npm run build` (and tsc) successfully. Fix errors until it works. Report at the end (in Korean): what was built, file tree, exact run commands, and what you verified.
