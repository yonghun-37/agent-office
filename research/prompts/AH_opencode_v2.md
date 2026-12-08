# AH — Support opencode v2.3 (the company runs opencode v2.3)

## Situation
Everything under `opencode/` and the collector `/ask` feature were built and verified against **opencode 1.19.6**
(`opencode-ai` npm). The company runs **opencode v2.3** — npm package **`@opencode/cli`** (2.3.0–2.3.2 published;
latest 2.4.6), plugin package `@opencode/plugin`, SDK `@opencode/sdk`. v2 has intentional breaking changes, including a
new plugin API (reported shape `Plugin.define({ id, setup(ctx) })`), and v2.3 runs **subagents in the background by
default**. Sources to read first (verify everything against the installed package types, do not trust summaries):
- https://opencode.ai/docs/migrate-v1/
- https://opencode.ai/changelog/v2.3.0 (and v2.3.1/v2.3.2 notes)
- the installed `@opencode/plugin@2.3.2` and `@opencode/sdk@2.3.2` type definitions and the server OpenAPI spec.

## Do
1. Install `@opencode/cli@2.3.2` (and matching plugin/sdk types) under `poc/.tools/opencode-v2/` (ignored; not global).
   Record what the 3 breaking changes are and how each affects us: plugin API, server/session HTTP API (create, prompt,
   events, abort, delete, auth like `OPENCODE_SERVER_PASSWORD`), agent definition/permissions format, config keys
   (plugin loading, MCP, provider `{file:}`), tool names (built-ins, MCP naming `<server>_<tool>`), events
   (session idle/error/status), subagent/`task` semantics incl. background subagents and how their completion is
   signalled.
2. Port with **v2.3 as the primary target** while keeping v1 working if it is cheap (e.g. a shared core module + two
   thin entry files `opencode/agent-office.ts` (v2) and `opencode/v1/agent-office.ts`), or drop v1 if dual support is
   costly — state the decision. Same for `office-ask-guard.ts`, `agents/*.md`, `opencode.ask.example.json`,
   `opencode/demo/opencode.template.json`, `scripts/run-ask-demo.sh`, and collector `poc/collector/ask.py`
   (session API calls, auth, deletion incl. background subagent sessions). The event mapping, privacy defaults,
   per-MCP casting, subagent delegation/report-back and chat labels must keep working; background subagents must still
   show as delegated members and must report back when they actually finish (not when spawned), and the LOT must not
   close before background subagents finish (or must reopen/attach cleanly — choose and document).
3. Tests: update plugin unit tests for the v2 hook shapes (fixtures from real v2 payloads you capture), ask tests with
   a fake v2 server. Keep v1 tests if v1 stays.
4. Docs: `opencode/README.md`, COMPANY_GUIDE opencode chapters: say clearly which versions are supported and verified
   (2.3.2 verified; 2.3.0/2.3.1 expected), install steps for v2 (plugin location/registration in v2), and the
   v1 status.

## Real verification with v2.3.2 (required)
- Use the demo stack pieces (`opencode/demo/mcp_demo.py`, project dir, template) on ports **8900–8909** only
  (override via the env vars `run-ask-demo.sh` supports or run pieces directly), Hive key only via
  `{file:/tmp/claude-1000/s/704950119055/scratchpad/hive.key}` — never print/copy/commit the key. Temp collector on
  8901 with the ask env. Never touch 8790/8791/8882/8883/3010.
- (a) `opencode run`-equivalent CLI prompt with the plugin → events in the collector timeline: tools, MCP tools from 2+
  servers, a background subagent, todo. (b) `/ask` end to end through `opencode serve` v2: answer to asker, session(s)
  deleted (verify 404), guard denies write/bash. (c) Playwright screenshots `screenshots/oc2-*.png` of office + chat.
- All suites green: plugin tests, web tests, tsc, build, collector (incl. ask), openwebui, demo MCP tests
  (run from repo root). You cannot commit. Write `research/AH.result.md` with the breaking-change table, decisions,
  timeline, and anything unverified.
