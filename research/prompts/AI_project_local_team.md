# AI — Project-local team config: per-agent LLM model and tools, no global opencode config

## Situation
`/ask` already opens one opencode v2.3 session per question (see `poc/collector/ask.py`, `opencode/README.md`,
`research/AH.result.md`). Agents are hand-written opencode markdown files `opencode/agents/office-*.md` with a long
`permissions` list; the model is one global `model` in `opencode.ask.example.json` / `opencode/demo/opencode.template.json`.
`scripts/run-ask-demo.sh` generates config into `~/.local/share/agent-office/ask/` and points XDG_* there.

The user wants:
1. To define, per agent, **which LLM model** it uses and **which tools** (built-in + MCP tools) it may use, simply.
2. **All of it in a project-local config file. Never write to or depend on global config** (`~/.config/opencode`,
   `~/.local/share/opencode`, global npm, shell rc files). Nothing outside the repo except what the user explicitly
   points to (e.g. a key file path).

## Design (follow it; deviate only with a written reason in the result)
- **One team file**, JSON (no new deps): committed example `opencode/team.example.json`, local editable copy
  `.agent-office/team.json` (repo root, gitignored; created from the example on first run if missing).
  Schema `opencode/team.schema.json`. Shape (adjust names if cleaner, keep it small and readable for non-developers):
  ```json
  {
    "default_agent": "office-analyst",
    "providers": { "hive": { "npm": "@ai-sdk/openai-compatible", "base_url": "...", "api_key": "{file:/abs/path}" } },
    "models":    { "strong": "hive/deepseek-ai/...", "fast": "hive/..." },
    "mcp":       { "plant_catalog": { "url": "{env:...}", "headers": {...} } },
    "agents": {
      "office-analyst":    { "role": "leader", "model": "strong", "tools": ["read","grep","glob","todowrite","plant_catalog_*","plant_clickhouse_clickhouse_query"], "delegates_to": ["office-researcher"], "prompt": "opencode/agents/office-analyst.prompt.md" },
      "office-researcher": { "role": "subagent", "model": "fast", "tools": ["read","grep","glob","plant_catalog_*"] }
    }
  }
  ```
  Secrets only as `{file:...}` / `{env:...}` references; the generator must reject literal-looking keys/tokens.
- **Generator** `opencode/build-team-config.mjs` (node, no deps): team file → opencode-native config dir
  `.agent-office/opencode/` (gitignored): `opencode.json`, `agents/<name>.md` (frontmatter with `model` and the full
  deny-by-default `permissions` list including the existing secret-path read denies, which are always added and cannot
  be removed by the team file), `plugins/` (copies of `agent-office.ts` + `office-ask-guard.ts`). Prompts move from the
  agent `.md` bodies into `opencode/agents/*.prompt.md` (keep current text). Tools that write/execute (`write`, `edit`,
  `patch`, `bash`/`shell`, unknown non-MCP tools) are rejected unless the agent sets `"allow_write": true`; the ask
  guard still blocks them for `/ask` sessions regardless. Clear Korean error messages pointing at the offending key.
- **Launcher** `scripts/run-opencode.sh [serve|stop|check]`: builds config, then runs `opencode serve` (v2.3) with
  `OPENCODE_CONFIG_DIR=.agent-office/opencode`, `XDG_CONFIG_HOME/DATA/STATE/CACHE` all under `.agent-office/`,
  unsets `OPENCODE_CONFIG`/`OPENCODE_CONFIG_CONTENT`, cwd = the analysis project dir (configurable). So global config is
  neither read nor written. Writes `.agent-office/opencode.url|password` (600) for the collector. The opencode binary is
  taken from `AGENT_OFFICE_OPENCODE_BIN`, else `poc/.tools/opencode-v2/...`, else `opencode` on PATH.
  `check` = validate team file + print the resolved per-agent model/tools table (no secrets).
- **Rework `scripts/run-ask-demo.sh`** to use the same generator with a demo team file `opencode/demo/team.demo.json`
  (two models if Hive offers two; otherwise both point at the same model but via distinct aliases), state under
  `.agent-office/demo/` instead of `~/.local/share/...`. `scripts/run-live.sh` `AGENT_OFFICE_ASK_DEMO=1` reads from the
  new location. Keep the `stop` subcommand.
- **Show it in the office (read-only)**: collector `GET /team` returns sanitized roster from the generated config
  (agent name, role, model alias + model id, tool list, delegates_to; never headers, URLs with credentials, or key
  paths). Web: clicking/hovering a member shows a small card: model and allowed tools (Korean labels, MCP server icons
  if they exist). Members map to characters via the existing manifest (`mcp_servers`, `subagents`, `spare_members`);
  an agent added to the team file gets a spare character automatically. No editing from the UI.
- **Verify `model` per agent on real opencode 2.3.2** (`poc/.tools/opencode-v2/`): run an `/ask` where leader and
  subagent use different model aliases and prove from session/message data which modelID each actually used. If v2.3
  ignores agent `model`, find the supported way (check the installed types/OpenAPI) and record it.

## Constraints
- Ports **8900–8909 only**; never touch 8790/8791/8882/8883/3010. Kill only PIDs you started (no pkill/pgrep self-match).
- Hive key only via `{file:/tmp/claude-1000/s/704950119055/scratchpad/hive.key}`; never print/copy/commit it.
  Never read the repo `.env`.
- Add `.agent-office/` to `.gitignore`. Don't create a root `docs/`; docs go in `opencode/README.md` and
  `poc/docs/COMPANY_GUIDE.md` (update the opencode + "직접 질문" chapters: how to edit `.agent-office/team.json`,
  `run-opencode.sh check`, that global config is untouched).
- Tests: generator unit tests (`opencode/build-team-config.test.mjs`: secret rejection, write-tool rejection, forced
  secret denies, model alias resolution, wildcard MCP tools), collector `/team` test, web test for the card data.
  All suites green: plugin tests, web tests, tsc, build, collector (from `poc/`: `.venv/bin/python -m unittest`),
  openwebui and demo MCP tests (from repo root). Playwright (`PLAYWRIGHT_BROWSERS_PATH=/tmp/aa-browsers`) screenshot
  `screenshots/ai-team-card.png`.
- Confirm `git status` shows nothing under `~/.config/opencode` created (`ls ~/.config/opencode` must not exist).
- You cannot commit. Write `research/AI.result.md`: what changed, the model-per-agent proof, decisions, unverified.
