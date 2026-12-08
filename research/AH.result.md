**OpenCode 2.3.2 is now the primary target and was verified end to end.** Versions 2.3.0 and 2.3.1 are expected to work but were not run. The 1.19.6 timeline plugin and guard remain under `opencode/v1/`. The collector `/ask` client and demo now require V2.

- The live CLI run showed todo progress, calls to two MCP servers, and a background researcher. The LOT stayed open after the parent’s first pass and closed after the researcher reported and the parent finished.
- Browser `/ask` returned **99.1% yield against a 99.5% threshold** privately to the asker. Authenticated lookups then returned **404 for both parent and child**. A spectator saw the completed LOT with the answer hidden.
- The installed guard rejected real `write` and `shell` calls, including when the test agent had permission to attempt them.

**All 251 automated tests passed**, along with both TypeScript checks and the production build. Verification services were stopped. No commit was made.

[Breaking changes and verification timeline](/home/yonghun/project/agent-office/research/AH.result.md) · [Installation guide](/home/yonghun/project/agent-office/opencode/README.md) · [Company guide](/home/yonghun/project/agent-office/poc/docs/COMPANY_GUIDE.md:483)

[Screenshot of delegation](/home/yonghun/project/agent-office/screenshots/oc2-office.png) · [Asker’s chat](/home/yonghun/project/agent-office/screenshots/oc2-chat.png) · [Spectator’s completed LOT](/home/yonghun/project/agent-office/screenshots/oc2-report.png)