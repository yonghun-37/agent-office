# AG — Demo stack so the live site can take questions (small, routine)

Context: AF shipped `/ask` (collector), `opencode/agents/office-analyst.md`, `opencode/office-ask-guard.ts`,
`opencode/agent-office.ts`, `opencode/opencode.ask.example.json`. Codex's own verification used throwaway files in
`/tmp/af-office-verification` (look at `service.sh`, `opencode.json` WITHOUT printing any key value, `query_fixture.py`,
`project/yield-guide.md`) — turn that into a reproducible demo.

## Build
1. `opencode/demo/mcp_demo.py` — one FastAPI app (no new deps beyond poc/.venv) exposing two streamable-HTTP MCP
   endpoints with synthetic, clearly-fake back-end semiconductor data:
   - `/catalog/mcp`: `catalog_search(query)`, `catalog_table(fqn)` (schema, lineage, freshness_hours; one stale table)
   - `/clickhouse/mcp`: `clickhouse_query(sql)` (returns a few synthetic rows for yield/anomaly questions; rejects
     non-SELECT), plus `doc_search(query, top_k)` on a separate `/docs/mcp` endpoint.
   Add a modest, configurable latency (default 2–6 s per call, env `MCP_DEMO_LATENCY`) so the fab tour is visible.
   Implement JSON-RPC like `openwebui/experiments/mixed_tools/servers.py` (initialize, tools/list, tools/call, ping,
   notifications → 202). Unit tests in `opencode/demo/test_mcp_demo.py` (unittest, run with poc/.venv).
2. `opencode/demo/project/` — a tiny workspace the agent can read: `README.md` and 2–3 short Korean guide files
   (yield criteria, anomaly code glossary). Synthetic only.
3. `scripts/run-ask-demo.sh` — starts the whole demo on this machine, idempotent, logs to `~/.local/state/agent-office/`:
   - state/config dir `~/.local/share/agent-office/ask/` (outside the repo, `umask 077`): generates (once) an
     `opencode.password` and an `ask.token` (random, 32+ chars), writes `opencode.json` from a template with the Hive
     provider (`@ai-sdk/openai-compatible`, baseURL `https://api-sf1-cdn.deploy.com/api/v1`, model
     `deepseek-ai/deepseek-v4.1-flash-1017`), **apiKey via `{file:<path>}`** where the path comes from env
     `HIVE_KEY_FILE` (required; script errors if missing) — never inline the key; MCP servers → the demo endpoints;
     `default_agent: office-analyst`; plugins: office-ask-guard + agent-office from the repo `opencode/` dir;
     agents from `opencode/agents/`; `share: disabled`; autoupdate/models fetch off (as in service.sh).
   - starts `mcp_demo.py` on 127.0.0.1:8883 and `opencode serve` on 127.0.0.1:8882 (binary at
     `poc/.tools/opencode/node_modules/.bin/opencode`), workdir `opencode/demo/project`, with
     `AGENT_OFFICE_COLLECTOR_URL=http://127.0.0.1:8790`.
   - prints the env lines the live collector needs (`AGENT_OFFICE_OPENCODE_URL`, `AGENT_OFFICE_OPENCODE_AUTH` read from
     the password file at runtime, `AGENT_OFFICE_ASK_TOKEN` from the token file) — print the token file **path**, not
     its value. Provide `scripts/run-ask-demo.sh stop` that kills only PIDs it recorded.
   - Extend `scripts/run-live.sh` minimally: if `~/.local/share/agent-office/ask/` exists and an env
     `AGENT_OFFICE_ASK_DEMO=1` is set, export those collector env vars from the files before starting. Default behaviour
     unchanged.
4. Short section in `opencode/README.md` ("로컬 데모").

## Verify
Do NOT start anything on 8790/8791/8882/8883 (the operator will start the real demo). Run your own copy on
8890–8899 by making ports overridable via env (`ASK_DEMO_OPENCODE_PORT`, `ASK_DEMO_MCP_PORT`, `ASK_DEMO_COLLECTOR_URL`,
`ASK_DEMO_HOME`), with `HIVE_KEY_FILE=/tmp/claude-1000/s/704950119055/scratchpad/hive.key`, plus a temp collector on
8891 with the ask env, and POST one /ask question end to end (answer returned, session deleted). Kill only your PIDs.
Run unit tests + `bash -n` on scripts. Never print/copy/commit key, password or token values. You cannot commit.
Write `research/AG.result.md` (short).
