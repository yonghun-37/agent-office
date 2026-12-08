# AA — Make the office animate even when events arrive in one burst

## Problem (field report)
The user connected the kit to the company Open WebUI. "응답이 한번에 오는지 애니메이션이 전혀 반영이 안되네." The chat
answer seemed to arrive all at once and the 3D office showed no animation: characters never walked/worked; the
screen just jumped to the end state.

We cannot access the company server. Two likely causes, and we must handle both:
1. **Emission burst** – the company Open WebUI does not stream (model param "Stream Chat Response" off, a non-streaming
   provider/pipe, an API client with `stream:false`, or a version where the filter `stream()` hook is not called).
   Then `openwebui/functions/agent_office_filter.py` emits `turn started` at `inlet` and everything else at `outlet`
   within milliseconds: `occurred_at` values are collapsed.
2. **Transport burst** – a proxy/gateway between collector and browser buffers SSE; `occurred_at` is spread out but the
   browser receives everything at once.

Today `poc/web/src/main.ts` applies every live delta immediately (`state.apply`), and `team.ts`/`scene.ts` compress
or skip queued work when the LOT is already settled, so a burst plays as "nothing happened".

## Deliverables

### A. Paced playback in the web app (main fix)
- Add a playback director (new module, e.g. `poc/web/src/playback.ts`) between the SSE `delta` handler and
  `state.apply`/`render`. Live (non-replay) events enter a queue and are released over time so that each stage,
  each tool start→finish, the hand-off to the data fab, the meeting gather and the verdict actually get on-screen time.
- Pacing rule: honour real `occurred_at` gaps when they are plausible (cap a single gap, e.g. 6 s); when events arrive
  faster than they were produced, or `occurred_at` is collapsed, enforce per-event minimum dwell by kind
  (choose sensible values from the existing animation durations in scene.ts/team.ts/fab.ts — e.g. a tool must stay
  "running" long enough for the member to walk to the station and work; a cleanroom/query tool long enough for
  air shower + OHT; verdict long enough for the meeting gather + reaction).
- Backlog control: if the queue would take longer than ~45 s, compress dwell proportionally (keep order, never drop
  events). If a new run's `turn started` arrives while an older run is still being played, fast-forward the older run
  (finish within a few seconds) and then play the new one.
- Events that arrive at a normal pace (local 3010 streaming case) must look exactly as before — no added latency
  beyond a frame or so. Snapshot and `replay` deltas stay instant (no replay of history on page load).
- Chat column must stay in sync with the paced playback (typing indicator/progress follow the director, not raw
  arrival). The "원본 이벤트" raw list may show arrival order immediately — your call, keep it consistent.
- Small, quiet UI hint while catching up, e.g. in the scene caption "재생 중 · 6건 남음" (Korean, sentence style,
  no all-caps); disappears when the queue is empty. Respect `prefers-reduced-motion` (shorter dwell, still ordered).
- Unit tests for the director (collapsed timestamps, real gaps, cap, backlog compression, new-run fast-forward,
  replay bypass).

### B. Diagnose which cause it is
- Collector: record server receive time per event (outside the strict event schema — e.g. in the ring entry and the
  delta envelope as `received_at`; do NOT add fields to the POST /events model, it rejects extras).
- Add SSE keep-alive comments (`: ping` every 15 s) to `/stream`; keep `X-Accel-Buffering: no`.
- Add `python -m collector.diagnose [--url http://127.0.0.1:8790] [--run <run_id>]` (reads a new read-only
  `GET /debug/runs` or the snapshot — your call; no secrets, no SQL/preview text) that prints per recent run:
  event count, occurred_at span, received_at span, and a Korean verdict:
  - "필터가 응답이 끝난 뒤 한꺼번에 보냄 → Open WebUI 스트리밍이 꺼져 있는지 확인" (occurred_at collapsed),
  - "수집기는 나눠 받았음 → 브라우저까지의 프록시 버퍼링 확인" (spread; tell how to test with `curl -N <url>/stream`),
  - "정상".
- Also add a browser-side indicator to `?debug=layout` (or a new `?debug=timing`): arrival gap vs occurred_at gap of
  the last run, so someone at the company can see the cause from the browser alone.

### C. Filter improvement where possible
- Read the filter carefully. In a non-streaming path, can it emit tool events earlier than `outlet` (e.g. 0.6+/0.13
  native tool execution paths where `stream()` is not called but the tool middleware still runs; the
  `openwebui/instrumentation/` `@office_tool` wrapper already gives real-time events for Workspace tools)? Do only
  what is safe and generic; do not break the existing tests. If nothing safe exists, say so in the result.

### D. Docs
- `poc/docs/COMPANY_GUIDE.md` §7 문제 해결: add "애니메이션 없이 한꺼번에 끝남" entry: what it looks like, run the
  diagnose command, the two causes and fixes (model advanced param 스트리밍 켜기 / admin setting; Nginx
  `proxy_buffering off`, gateway buffering; `@office_tool` for real-time tool timing), and that the screen now
  replays bursts at a readable pace anyway. Keep the guide's existing tone.

## Verification you must do
- Reproduce cause 1 locally: start a temp collector on port 8850+ (`python -m collector 8851` from poc/), serve the
  built web from it, and POST a full LOT (turn → stages → tools incl. a query/data-fab tool → verdict → answer →
  turn succeeded) within ~100 ms with collapsed `occurred_at`. Take Playwright screenshots over time
  (e.g. t=1, 4, 8, 14, 22 s) proving members walk to stations, the query member goes through the air shower to the
  fab, the meeting happens, and the verdict shows. Save to `screenshots/burst-*.png`.
- Reproduce cause 2: spread `occurred_at` but deliver in one burst; same result.
- Normal streaming pace (events ~1–3 s apart) must look like before; take one screenshot pair.
- Run all web tests (`npm test` / vitest), `tsc`, `npm run build`, and the Python suites (collector + openwebui).
- Do not touch or bind ports 8790/8791; kill only your own PIDs. Do not print or write any secrets. Only
  `agent_office_*` objects in Open WebUI may be changed; do not change the filter's COLLECTOR_URL valve.
- You cannot commit (.git is read-only); leave changes in the worktree.

## Result
Write `research/AA.result.md`: what changed (files), pacing constants and why, diagnose output examples for both
causes, screenshots list, test results, and anything left unverified.
