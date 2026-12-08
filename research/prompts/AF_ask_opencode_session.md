# AF — Ask from the Agent Office chat: one opencode session per question

Builds on AC (opencode plugin) and AD (per-MCP members, subagents, natural chat). Read `research/AC.result.md`,
`research/AD.result.md`, `opencode/`, `poc/collector/`, `poc/web/src/chat*.ts`, `main.ts`, `COMPANY_GUIDE.md`.

## User's mental model (Korean, verbatim)
"대화창에 사용자가 질문하면 opencode 세션이 하나 생성되서 분석진행하고 꺼지는 느낌을 떠올렸는데"

## Build
1. **Backend (collector)** — optional "ask" feature, off unless configured:
   - Env: `AGENT_OFFICE_OPENCODE_URL` (an `opencode serve` base URL), `AGENT_OFFICE_OPENCODE_AGENT` (agent name, default
     a read-only analysis agent we ship), `AGENT_OFFICE_ASK_TOKEN` (required to enable asking; compare in constant
     time), `AGENT_OFFICE_ASK_CONCURRENCY` (default 1) with a FIFO queue and queue position feedback,
     `AGENT_OFFICE_ASK_TIMEOUT` (default e.g. 10 min), optional `AGENT_OFFICE_OPENCODE_AUTH` if opencode serve is
     protected (verify how opencode serve auth works today: e.g. `OPENCODE_SERVER_PASSWORD`/basic auth — check docs).
   - `POST /ask` (token via header) → create opencode session (verify the current server API from official docs /
     installed package OpenAPI: session create, prompt/message send (sync or async), event stream, abort, delete),
     send the question to the configured agent, stream progress + the final answer text back **to the asker only**
     (SSE or chunked response for that request), then **delete the session** (configurable `AGENT_OFFICE_ASK_KEEP_SESSIONS=1`
     to keep for debugging). `POST /ask/{id}/cancel` aborts. Clean up on client disconnect, timeout, errors.
   - Office broadcast stays label-only (plugin events). The LOT must be linkable to the ask request so the asker's
     UI can follow it (e.g. return session id → LOT id mapping).
   - `GET /ask/config` → whether asking is enabled (no secrets).
2. **Read-only analysis agent** shipped as config the company can copy: `opencode/agents/office-analyst.md` (or the
   current opencode agent definition format — verify) with permissions denying edit/write/patch/bash/webfetch by
   default, allowing read/grep/glob/list, todo, task (subagents inheriting read-only), and MCP tools; a prompt that
   matches the anomaly-analysis job (Korean answers, verdict lines like the Open WebUI model when relevant). Plus an
   example `opencode.json` snippet (MCP servers + plugin + agent) — no secrets, `{env:...}`/`{file:...}` placeholders.
3. **Web UI**: when `/ask/config` says enabled, show a composer at the bottom of the team-chat panel (works with the
   collapsible panel from the fab job; on mobile too): token entry once (stored in sessionStorage, not localStorage),
   textarea, send, cancel, queue position, disabled state while running. The asker sees: their question, the team
   conversation for that LOT, and the final answer rendered as markdown (sanitised — no raw HTML), with copy button.
   Visual life-cycle: on send a "새 세션" moment (leader receives the request at reception/desk), team works, answer
   arrives, "세션 종료" note and team disperses. Other viewers do not see the answer text. Korean copy, sentence case.
   When not enabled, the panel looks exactly like now.
4. Docs: COMPANY_GUIDE chapter "Agent Office에서 직접 질문하기 (opencode)": architecture, opencode serve setup on the
   server, the read-only agent, MCP config, env vars, token handling, concurrency, Nginx (SSE for /ask, no buffering),
   security notes (the server's opencode runs tools with server credentials — keep it read-only, network-restricted),
   troubleshooting. README mention.

## Verification (real, required)
- Use the local opencode install from AC (`poc/.tools/...`), run `opencode serve` on a temp port (8870–8879) with the
  shipped read-only agent, the plugin, two MCP test servers (as in AD), Hive provider with the key only via
  `{file:/tmp/claude-1000/s/704950119055/scratchpad/hive.key}` (never print/copy/commit it). Temp collector on 8863–8869
  with `AGENT_OFFICE_OPENCODE_URL` pointing to it. Never touch 8790/8791/3010.
- Playwright: enter token, ask an anomaly question, capture: sending, team working incl. fab tour + subagent, answer
  shown, session deleted (verify via opencode API that the session is gone), second browser without token sees the
  office but no answer text. Test cancel mid-run and a queued second question. Attempt a write/bash request and show
  the agent refuses/is denied. Screenshots `screenshots/ask-*.png`.
- Unit/integration tests for /ask (fake opencode server): auth, queue, cancel, disconnect cleanup, timeout, delete.
- All suites green (web tests, tsc, build, collector, openwebui, plugin). You cannot commit. Write `research/AF.result.md`.

## Current state (merged on main, d1814c9)
AC + AD + the fab expansion (7 instruments, fab tours, collapsible team-chat panel) are merged. The composer must
work with the collapsible panel and mobile.

## Small polish items seen in review (fix as part of this job)
- Team-chat message chips show a truncated question text ("2026-12-08 후…") where a short LOT label is expected.
- A "기타 도구" station label appears at the leader's desk during opencode runs; generic tools should land on a sensible
  station or not show a misleading label.
- Artifact chips show raw tool names like "todowrite"; use a Korean label (e.g. "할 일 목록").
