# AB — Reflect a verified Open WebUI finding in diagnose + guide (small)

Verified today on Open WebUI v0.13.4 (local test instance, native function calling, model
`agent_office_anomaly_analyst` with Workspace Python tool `agent_office_backend_anomaly_tools`):

| Request | Tools executed | Collector events |
|---|---|---|
| Web-UI path (`chat_id` + message `id`), `stream: true` | 6 | 19 events over 24 s, real time |
| Same, `stream: false` | 0 | `turn started` then `turn failed` after ~2.5 s |
| `/api/chat/completions` without `chat_id` (plain API client), with or without `tool_ids` | 0 | turn + thinking only; ends `failed` when the model returns `tool_calls` |

So with streaming off (or a plain API client) Open WebUI returns the model's tool calls without running them; the
office has nothing to animate. This is different from "events arrive late in one burst".

Do:
1. `poc/collector/diagnose.py` (+ whatever the collector must expose in `/debug/runs`, e.g. per-run counts of tool
   events and the terminal status): add a verdict, checked first, for a run that ended (`failed`) with **zero tool
   events** within a few seconds: "도구가 실행되지 않고 끝남 → Open WebUI 스트리밍이 꺼져 있거나 API 클라이언트가
   chat_id 없이 호출함. 웹 화면에서 스트리밍을 켜고 다시 확인". Keep the existing verdicts. Update
   `poc/collector/tests/test_timing.py` with a case. Keep the response free of SQL/preview text.
2. `poc/docs/COMPANY_GUIDE.md` §7 "애니메이션 없이 한꺼번에 끝남": add a first bullet "도구가 아예 실행되지 않은 경우"
   with the table facts above (state it was verified on v0.13.4 native; other versions unverified), the fix (Stream Chat
   Response on; use the Open WebUI web chat, or for API clients send `chat_id` + `id` like the web UI and
   `stream: true`), and how to recognise it (answer has no lookup results; diagnose prints the new verdict). Adjust the
   existing first bullet so it no longer implies stream-off always yields late tool events. Also update the
   "버전과 호출 모드별" table's last row accordingly. Keep tone and style.
3. Run `cd poc && python -m pytest collector -q` and the openwebui tests. Do not touch ports 8790/8791 or Open WebUI.
   You cannot commit.

Write `research/AB.result.md` (short).
