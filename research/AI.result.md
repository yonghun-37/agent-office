Edit [.agent-office/team.json](/home/yonghun/project/agent-office/.agent-office/team.json) to set each agent’s model, tools, and delegation targets. Run `scripts/run-opencode.sh check` to validate the file and see the resolved roster. The office now shows the same information on read-only member cards. [Screenshot](/home/yonghun/project/agent-office/screenshots/ai-team-card.png)

**A live `/ask` on OpenCode 2.3.2 confirmed both models.** The leader delegated to the researcher, both completed MCP calls, and the assistant messages recorded these IDs:

| Agent | Alias | Model recorded |
|---|---|---|
| `office-analyst` | `strong` | `hive/deepseek-ai/deepseek-v4.1-flash-1017` on 3 of 3 messages |
| `office-researcher` | `fast` | `hive/zai-org/glm-5.3-flash` on 6 of 6 messages |

All **262 tests** passed, including four Playwright cases. Both TypeScript checks and the production build passed. Verification services were stopped and no commit was made.

An intermediate launch hit a refused global log write. Final traced launches showed no user-global OpenCode path access, and both `~/.config/opencode` and `~/.local/share/opencode` were absent afterward. On Linux hosts with `/etc/opencode`, the launcher stops because 2.3.2 automatically discovers that system configuration.

[Implementation report and session evidence](/home/yonghun/project/agent-office/research/AI.result.md) · [Launcher guide](/home/yonghun/project/agent-office/opencode/README.md) · [Company guide](/home/yonghun/project/agent-office/poc/docs/COMPANY_GUIDE.md)