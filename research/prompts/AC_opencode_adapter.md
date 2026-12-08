# AC — opencode adapter: show opencode sessions in the same Agent Office

## Context
The company uses **opencode** (the open-source terminal AI coding agent, sst/opencode, `opencode-ai` on npm) alongside
Open WebUI. Add opencode as a **second event source** next to the existing Open WebUI filter
(`openwebui/functions/agent_office_filter.py`). Nothing about the Open WebUI integration may change behaviour.
Read first: `poc/docs/COMPANY_GUIDE.md`, `poc/docs/ADD_A_TOOL.md`, the collector event model in
`poc/collector/app.py`, the filter (for stage/label conventions, privacy defaults, TOOL_KIND_MAP), `poc/web/public/manifest.json`
(stations, tool_kinds, tool_name_patterns), `poc/web/src/team.ts`, `chat.ts`, `state.ts`.

## Research first (web search is on)
Check the **current** opencode plugin API from official sources (opencode.ai/docs/plugins, the sst/opencode repo,
`@opencode-ai/plugin` types): plugin file locations (project `.opencode/plugin(s)/`, global `~/.config/opencode/plugin(s)/`,
npm plugins in `opencode.json`), hook names and payloads (`tool.execute.before`, `tool.execute.after`, `event` with
`session.*` / `message.*` events such as session idle/error/status, chat/message hooks), how to tell a user prompt
starting, assistant reasoning/text starting, a tool failing, an abort, and subagent (`task`) sessions with a parent.
Record versions and links in the result. Do not guess an API; verify against the installed package's type definitions.

## Build
1. `opencode/agent-office.ts` — a single-file plugin, no runtime deps beyond what opencode provides (use global
   `fetch`). Fire-and-forget, bounded queue, short timeout, never throws into opencode, never slows a tool.
   Config via env (document defaults): `AGENT_OFFICE_COLLECTOR_URL` (default `http://127.0.0.1:8790`),
   `AGENT_OFFICE_ENABLED`, `AGENT_OFFICE_TOOL_KIND_MAP` (JSON, same semantics as the filter valve),
   opt-in flags mirroring the filter's privacy defaults (by default send tool names, argument **keys**, result size,
   status; never file contents, bash commands, SQL text, prompts or outputs). Optional `AGENT_OFFICE_AGENT_LABEL`.
2. Mapping to the existing event schema (must pass collector validation, no new required fields):
   - one user prompt → one LOT (`run_id` derived from the opencode message id, collision-safe — note the filter
     uses only 8 hex chars; use enough), `session_id` = opencode session id, `agent_id` = `"opencode"` (distinct
     from the Open WebUI agent so the collector's run ownership check never conflicts);
   - turn started → thinking (질문 해석) → tool started/succeeded/failed per call with `tool_kind` → answer → turn
     succeeded / failed / cancelled, using the same stage numbers and Korean labels style as the filter so the 7-step
     progress bar, team chat and office animate the same way;
   - default `tool_kind` for opencode built-ins (read, glob, grep, list, bash, edit, write, patch, webfetch, websearch,
     todowrite/todoread, task, and MCP tools named `<server>_<tool>`): choose stations that already exist in the
     manifest so nothing falls to "기타 도구" unless genuinely unknown; MCP data tools (e.g. names containing
     `clickhouse`, `catalog`, `query`) must land on the same stations as in Open WebUI. Subagent sessions: attribute
     their tools to the parent LOT (or document clearly what you chose).
   - opencode has no verdict line: make sure the web app ends such a LOT cleanly (report stage, no fake verdict,
     no stuck meeting). Fix the web app only if needed and keep Open WebUI behaviour identical.
3. Small source badge in the UI so viewers can tell an opencode LOT from an Open WebUI LOT (e.g. caption/chat header
   "opencode" vs "Open WebUI", derived from `agent_id`). Quiet, Korean UI, sentence case.
4. Tests: node test runner unit tests that load the plugin with fake hook inputs and a fake fetch, asserting event
   sequences for success, tool failure, abort, subagent, unknown tool, privacy defaults, collector down (no throw).
   Add to the existing web/test scripts or a new `opencode/` npm test — keep `npm test` in poc/web green.
5. Docs: `opencode/README.md` (install: copy file to project or global plugin dir, env vars, verify, uninstall) and a
   new short chapter in `poc/docs/COMPANY_GUIDE.md` ("opencode 연동") + mention in README. Keep the guide's tone.
   Include the closed-network note (plugin is a single file; no npm install needed at the company if true — verify).

## Real end-to-end verification (required)
- Install opencode locally **inside the repo's ignored tools dir** (e.g. `poc/.tools/opencode/`, add to .gitignore if
  needed); do not install globally; record the version.
- Model: OpenAI-compatible provider. Base URL `https://api-sf1-cdn.deploy.com/api/v1`, model
  `deepseek-ai/deepseek-v4.1-flash-1017`. The API key is in the file
  `/tmp/claude-1000/s/704950119055/scratchpad/hive.key` — reference it only via opencode's `{file:...}` config
  substitution in a config placed under an ignored directory or passed via `OPENCODE_CONFIG`. **Never print, copy,
  log or commit the key**, and never put it in the repo.
- Start a temporary collector serving the built web on port 8850+ (`cd poc && .venv/bin/python -m collector 8852`).
  Never touch ports 8790/8791 or Open WebUI on 3010.
- Run `opencode run` non-interactively in a scratch project dir with the plugin installed, with a prompt that makes it
  use several tools (read, grep/glob, bash `ls`, and an MCP tool). For MCP, run the existing test server
  `openwebui/experiments/mixed_tools/servers.py` (it exposes `/mcp`) on a temp port, or a tiny FastMCP server, and
  register it as a remote MCP in the opencode config. Capture the collector timeline (event arrival times) proving
  real-time tool start/finish, and Playwright screenshots of the office during and after → `screenshots/opencode-*.png`.
- Also run one prompt that is aborted or causes a tool error if feasible.
- Run all suites: web tests, tsc, build, collector + openwebui Python tests. Kill only your own PIDs.
- You cannot commit (.git read-only). Leave changes in the worktree.

## Result
`research/AC.result.md`: opencode version + API facts with links, mapping table (opencode tool → tool_kind → station),
event timeline from the real run, screenshots, tests, what is unverified (e.g. company opencode version/config).
