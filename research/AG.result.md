Built the `/ask` demo with three synthetic MCP endpoints, Korean reference guides, and an idempotent launcher. The live collector loads the demo configuration when `AGENT_OFFICE_ASK_DEMO=1`. The launcher prints credential file references, and OpenCode reads the Hive key from its file at runtime.

Verified one Hive-backed `/ask` request on ports 8891–8893. The answer compared **99.1% synthetic yield** with the **99.5% threshold**. The session lookup returned **404** after completion. All verification services were stopped, and the operator ports were untouched.

All 77 unit tests passed, along with both `bash -n` checks and `git diff --check`. No commit was made.

[Local demo instructions](/home/yonghun/project/agent-office/opencode/README.md#로컬-데모) · [Verification report](/home/yonghun/project/agent-office/research/AG.result.md)