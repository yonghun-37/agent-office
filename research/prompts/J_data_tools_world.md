Work in /home/yonghun/project/agent-office (repo root). Read README.md, poc/README.md, poc/docs/PROJECT_STATE.md, poc/docs/INTEGRATION_GUIDE.md, openwebui/README.md, openwebui/tools/backend_anomaly_tools.py, openwebui/functions/agent_office_filter.py, openwebui/provision.py, openwebui/e2e.py, poc/collector/*.py, poc/sdk/emitter.py, poc/web/public/manifest.json, poc/web/src/*.ts first.

## Environment rules (strict)
- Live collector runs on 127.0.0.1:8790 (real Open WebUI traffic) and a simulator demo loop on 8791 (poc/.tools/demo.sh). Do NOT kill/restart/bind 8790 or 8791 and do not pkill broadly. Use ports 8820+ for your tests and kill only PIDs you started.
- Open WebUI (v0.13.4, container open-webui-strata, 127.0.0.1:3010). Admin API key in repo .env (OPENWEBUI_API_KEY). Hive key in ~/.env as `thehiveapi:<secret>`. Never print/log/commit secrets. Only touch Open WebUI objects with ids prefixed `agent_office_`; never modify other connections/models/tools/functions.
- When you re-provision, the Tool/Filter COLLECTOR_URL valves must end pointing at http://127.0.0.1:8790 (use e2e.py --temporary-collector for your own tests on 8820+).
- Screenshots go to screenshots/ at repo root.

## Context: the company's REAL tool set
The real Open WebUI custom model will use these kinds of tools (exact names/signatures not yet provided; make routing name-agnostic):
- glossary (business/fab term -> canonical code/columns)
- OpenMetadata (data catalog: search tables, schema, lineage, owners, freshness)
- ClickHouse (SQL execution on fab data)
- internal document RAG (manuals, 4M change records, past incident reports, SOPs)
- product structure analysis (package BOM tree, component -> owning process, failure mode -> component)
Goal: the simulator and the visualization must make the ANALYSIS FLOW legible with these tool kinds, and real tools must be able to produce the identical visualization by emitting the same events.

## 1. Fake world model (shared by all tools; deterministic per date seed)
Create a Python package `agent_office_world/` at repo root (pure stdlib, importable by the simulator; and a build step that INLINES it into the single-file Open WebUI tool since Open WebUI tools must be single files — e.g. `openwebui/build_tool.py` generating openwebui/tools/backend_anomaly_tools.py from a template + world module; keep the generated file committed and a test that it is up to date).
- Glossary: 30-50 Korean fab terms -> canonical code, related columns, definition (e.g. 본드 리프트 -> BOND_LIFT, 보이드 -> MOLD_VOID_PCT, OOC, 빈(bin), DAF 박리, 캐필러리, EMC...).
- Catalog: ~15 tables with schema (columns+types), lineage (e.g. fdc_trace_raw -> fdc_alarm_daily -> anomaly_mart; spc_measure; mes_lot_hist; eqp_event; recipe_change_log; bom_package; test_bin_summary; die_attach_inspect...), owners, tags, freshness timestamp (one scenario has a stale upstream table).
- ClickHouse: a tiny SQL subset engine OR intent-based query templates over synthetic rows generated from the world. Must support realistic failure modes: unknown column error (agent then re-checks catalog and fixes), over-wide scan warning, empty result. Return small result sets (<=20 rows) + rows_scanned + elapsed_ms.
- Docs RAG: 30-60 synthetic docs (equipment manuals, 4M change records, past incident reports, SOPs) with titles/sections; keyword/BM25-ish retrieval with scores; scenario-relevant docs planted.
- Product structure: FBGA package BOM tree (substrate, die, DAF, Au/Cu wire, EMC, solder ball...) with component -> owning process (die_attach, wire_bond, mold, ...) and failure mode -> component mapping.
- Scenario library (one per date, rotating, plus --scenario override in simulator): (1) capillary change -> bond lift -> WIRE BOND; (2) transfer pressure change -> void -> MOLD; (3) test socket wear -> bin spike -> FINAL TEST (equipment issue, product OK); (4) DAF delamination -> DIE ATTACH; (5) data issue: stale upstream table makes numbers look abnormal -> verdict "데이터 이상" (catalog freshness reveals it; no process handoff or a cleared one). Each scenario includes a red-herring process sometimes.

## 2. Tools (same names in simulator and Open WebUI test toolkit)
Analyst tools: `glossary_lookup(term)`, `catalog_search(query)`, `catalog_table(fqn)` (schema+lineage+freshness), `clickhouse_query(sql)`, `doc_search(query, top_k=5)`, `product_structure(failure_mode=None, component=None)`, `handoff_to_engineer(process, finding)`.
Engineer sub-agent: same kinds but scoped to its process (clickhouse limited to process tables, doc_search with process filter), returns a validated report.
Fix engineer reliability: enforce JSON output (response_format json_object if Hive supports it, else strict parse), validate fields, up to 2 automatic retries inside the tool before returning an error report; record retries as events.
Each tool call emits `tool_kind` (glossary|catalog|sql|rag|structure|handoff) and an `artifact` (see schema). Realistic latencies per kind (glossary short, catalog medium, clickhouse longer and proportional to rows_scanned, rag medium, structure medium).

## 3. Event schema v1 additions (backward compatible)
- `tool_kind` optional enum as above.
- `artifact` optional object, size-limited (<= 2 KB JSON): {kind, title, items?: [str, <=6], metrics?: {rows?, rows_scanned?, ms?, score?, freshness_hours?}, sql?: str<=300, error?: str<=160}. Identifiers/summaries only, no raw data dumps.
- `stage` optional int 1-8 (1 질문 해석, 2 데이터 탐색, 3 조회, 4 맥락 확인, 5 구조 연결, 6 혐의 판단, 7 공정 인계, 8 보고); inferred from tool_kind when absent.
- Update collector validation/tests, emitter (python sdk + the inlined copy), and docs.

## 4. Visualization (REVISED by the product owner: do NOT model the whole process line)
Product owner direction: we do not need to model every process. The key visual metaphor is: **metadata/knowledge work happens in the office OUTSIDE the cleanroom; touching real fab data (ClickHouse query) means gowning up and going through the AIR SHOWER into the cleanroom.**
- Layout: (a) ANALYSIS OFFICE outside the cleanroom with zones: 용어 키오스크 (glossary), 데이터 카탈로그 서가 (OpenMetadata: shelf of table "binders/boxes"; lineage lines drawn above on catalog_table; stale table shows amber warning), 문서 라이브러리 (RAG: doc cards pulled and pinned), 구조 분석 테이블 (product structure: 3D exploded FBGA package from primitives; layers separate, suspect component glows red, and a beam points through the wall to the owning process bay inside the cleanroom), and the EVIDENCE BOARD (whiteboard). (b) GOWNING + AIR SHOWER airlock (reuse the existing CC0 tevy airlock asset) on the wall between office and cleanroom. (c) CLEANROOM: a compact area with a DATA TERMINAL / query console zone (ClickHouse) and a few SIMPLE PROCESS BAYS (die_attach, wire_bond, mold, final_test) each = one existing equipment model + its resident engineer. Remove the long conveyor-line stations metaphor (RECEIVING/AOI/EQUIP CELL/SHIPPING/IDLE BAY) and their per-station motions unless reused for a bay; keep things simple and readable. The OHT rail can stay as the handoff carrier from the office wall into the bays (or the analyst hands over at the bay door) — pick whichever reads better.
- Air shower sequence when the analyst's tool_kind becomes `sql`: walk to airlock -> outer door opens/closes -> suit visibly changes to full cleanroom gown (e.g. hood/mask overlay or material swap) -> 2-3 s air shower (jets/particles + light) -> inner door opens -> walk to the data terminal -> SQL card appears above the terminal with scan beam and rows/ms counter (errors: red card then retried SQL). Consecutive sql calls keep the analyst inside (no repeated shower). When the next tool is not sql (or after the run ends), exit through the airlock quickly (no shower on exit) and remove the gown. The real event timing must not be delayed by animation: queue/compress animations if events arrive faster (e.g. shorten the shower if the query already finished). Respect prefers-reduced-motion (skip particles, keep door/state changes).
- Engineers are always inside the cleanroom at their bays; their scoped sql queries happen at their bay terminal (no air shower). Handoff: traveler goes from the office (evidence board) to the bay; engineer shows "!", investigates (small sql/doc card effects), presents a result card.
- ROUTE CARD (lot traveler) HUD panel with stages 1-8 and stamps (done/current/revisited) so loops (e.g. SQL error -> back to catalog) are visible.
- Replace the meaningless "Verify yield 0/0" tile with: 조사 공정 / 이상 확인 / 데이터 이상, plus tool call count and cleanroom entries count.
- Shorten child run display ids (e.g. LOT-38E4 › MOLD) in the event log and tags; keep full ids in data.
- Update manifest structure accordingly (office zones, airlock, cleanroom terminal, bays, routing by tool_kind with tool-name pattern overrides). Old-style events must still render something sensible (map unknown/legacy step routing to office/bays).

## 5. Open WebUI
- Regenerate the toolkit with the new tools; update the analyst system prompt (Korean) to follow the route: glossary -> catalog -> clickhouse (fix on errors) -> doc_search -> product_structure -> decide suspects (or data issue) -> handoff -> final report with evidence table. Keep it robust for DeepSeek V4.1 Flash (enum args, pre-aggregated hints, short tool outputs).
- Re-provision via provision.py (idempotent), run e2e on a temporary collector port for at least 2 scenarios (e.g. bond lift and data issue), restore valves to 8790.

## 6. Simulator
- Use the world + same tool names; generate realistic agent behavior including the failure/retry patterns, with `--scenario {bond_lift,mold_void,test_socket,daf_delam,stale_data,auto}` and old `--scenario line` kept. Full story ~60-90 s at --speed 1.

## 7. Verify & report
Unit tests (world determinism/coherence, SQL engine errors, artifact size limits, schema), web tests (stage inference, route card, routing by tool_kind), tsc, build (`npm --prefix poc/web run build` at the end), provisioning + e2e as above. Screenshots: screenshots/world-1-catalog.png, world-2-airshower.png, world-3-sql-retry.png, world-4-structure.png, world-5-report.png (1440x970) from simulator runs; look at them and iterate until each zone's effect is legible.
Update docs: poc/docs/INTEGRATION_GUIDE.md (how real glossary/OpenMetadata/ClickHouse/RAG/structure tools should emit tool_kind+artifact+stage, with examples), openwebui/README.md, poc/README.md, PROJECT_STATE.md.
Report in Korean: what changed, schema additions, tool list, scenarios, test/e2e results, screenshots, remaining issues.
