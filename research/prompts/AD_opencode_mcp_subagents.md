# AD — opencode: per-MCP characters, natural subagents, natural team chat

Builds on AC (`research/AC.result.md`, `opencode/agent-office.ts`, its tests and docs) — read them first.
A separate job is enlarging the data fab and adding instruments in another worktree (`fab.ts`, layout, props, camera,
`stations[].fab_route`); keep away from fab geometry/layout so the merge is clean. Touch `manifest.json` only in the
sections you own (new keys), and say exactly what you added.

## User request (Korean, verbatim)
"opencode에 mcp 연결되어 있는데 mcp 별로 캐릭터나, 동작들 매칭해주면 되지않을까 싶네. subagent 호출도 더
자연스럽고, 우측 대화패널에 생성되는 텍스트들도 훨씬 자연스러울 것 같고."

## 1. Per-MCP-server characters and motions
- opencode names MCP tools `<server>_<tool>` (verify against AC findings / installed types; handle servers whose names
  contain `_` by matching against the configured server list the plugin can see, if available, else longest-prefix
  match from config).
- Add a manifest section, e.g. `mcp_servers: [{ id, match (server name glob/regex), member (character id incl. spares:
  spc, equipment, qa, junior, senior, infra, generic + tint), station, motions: {working, success, error} }]` with schema
  + validation. Ship sensible examples for likely data servers (clickhouse/sql → query engineer; catalog/metadata →
  data steward; docs/confluence/search → research analyst; jira/issue → qa; mes/spc → spc; grafana/metrics → infra)
  clearly marked as examples.
- **Unknown MCP servers** get their own character automatically: deterministic assignment (stable hash of the server
  name) to an unused spare, or the generic member with a stable tint, so each server visibly has "its person". Cap the
  number of visible extra members; beyond the cap share the generic member with different tints.
- Extra members need desks/standing spots: use the spare seats/positions in the office (add a few if needed in
  office-layout without moving existing fab geometry), enter from reception the first time they are used, and idle in
  the lounge afterwards.
- Plugin sends `tool_kind` + a new optional field the collector already accepts or can accept without breaking v1 —
  prefer reusing existing fields (e.g. tool name in step metadata) and resolve server→member in the web app from the
  manifest, so the company only edits `manifest.json`. If the collector schema must change, make it backward
  compatible and update the Open WebUI filter tests accordingly.

## 2. Natural subagents
- opencode `task` tool spawns a subagent session (type e.g. general/explore/custom agent names) with a short
  description. Visualise: leader turns to a member and delegates in chat ("탐색 에이전트님, ‘…’ 확인 부탁해요"), the
  member (mapped from subagent type via manifest `subagents: [{ match, member }]`, default → a spare) walks to their
  desk/station; the child session's tools are performed **by that member** (not the main agent's members); on finish
  they walk to the leader, report ("확인했어요. 파일 12개를 봤어요."), leader acknowledges. Parallel subagents →
  parallel members. Nested subagents → attribute to the nearest mapped member.
- Child-session events must stay inside the parent LOT (one LOT per user prompt), carrying enough linkage
  (`parent_step_id`) for the web app.

## 3. Natural team chat
- Use opencode's agent-authored short texts **by default**: task/subagent `description`, todo item titles
  (`todowrite`), tool `title`s opencode generates (e.g. "Read src/foo.ts" → render naturally in Korean around it),
  MCP server/tool names. Truncate (≤ 80 chars), strip control chars, and never send: user prompt text, assistant
  answer/reasoning text, file contents, bash commands, SQL text, tool outputs. One env var
  `AGENT_OFFICE_SHARE_LABELS=0` turns the agent-authored labels off (fallback to generic Korean labels). Update docs
  (privacy table) to state exactly what is sent.
- Chat generation stays deterministic from events (no LLM, no fabrication): write natural Korean templates with
  variation for: delegation, progress on todos ("할 일 3개 중 2개 끝났어요"), tool start/finish per MCP member persona,
  failures, subagent report-back, final wrap-up without a verdict ("정리해서 답변 드렸어요."). Keep Open WebUI LOT
  chat unchanged except where shared code improves it without changing tested output (update tests consciously).

## Verification (real)
- Use AC's local opencode install and provider config (key only via `{file:/tmp/claude-1000/s/704950119055/scratchpad/hive.key}`;
  never print/copy/commit it). Temp collector on 8853–8859 only; never 8790/8791/3010/8860+.
- Register **two or more MCP servers** with different names (reuse `openwebui/experiments/mixed_tools/servers.py` on two
  ports under different names, and/or tiny FastMCP servers with data-like tools such as `clickhouse_query`,
  `catalog_search`, `doc_search`) and run prompts that (a) call tools from both servers, (b) spawn at least two
  subagents (e.g. explore) in parallel, (c) use todowrite. Capture the event timeline and Playwright screenshots
  (`screenshots/opencode-mcp-*.png`, `opencode-subagent-*.png`, chat panel close-ups). Review them critically.
- All suites green: web tests, tsc, build, collector + openwebui Python tests, plugin tests.
- You cannot commit. Write `research/AD.result.md`.

## Review notes from AC screenshots (fix these too)
- The LOT id shown in the caption and chat chips is a very long `opencode-19f07ab9c3150d8e…` string. Display a short,
  readable LOT label (e.g. `LOT-` + 8 chars, like Open WebUI LOTs) while keeping the full collision-safe id internally.
- Leader messages repeat generic phrases ("근거를 맞춰 봤어요", "조사 결과를 정리해서 공유할게요", "공유했어요" in a
  row); with real opencode labels, chat should read like an actual conversation, not boilerplate.
- "‘glob’ 작업을 맡아 주세요" exposes raw tool names; phrase naturally ("파일 목록을 찾아봐 주세요") with the raw name
  only as secondary detail.
