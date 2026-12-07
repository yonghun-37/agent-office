Work in /home/yonghun/project/agent-office. Read poc/README.md, poc/docs/PROJECT_STATE.md, poc/docs/INTEGRATION_GUIDE.md, poc/web/public/manifest.json, poc/web/src/*.ts, poc/collector/simulator.py, agent_office_world/, openwebui/README.md, openwebui/tools/backend_anomaly_tools.template.py, openwebui/build_tool.py, openwebui/provision.py, openwebui/e2e.py first.

## Product owner decision
Remove the process engineers entirely. Keep only the leader + data team (data steward, query engineer, doc researcher, structure analyst). The leader concludes the verdict himself from the data team's reports (이상 확인 / 이상 없음 / 데이터 이상, with the suspected process named in text only).

## Environment rules (strict)
- Live collector 8790 and demo 8791 running: do not kill/bind; no broad pkill; use 8870+ for tests; kill only your PIDs.
- Another job is writing under research/characters/ — do not touch that folder.
- Open WebUI: only update objects with ids `agent_office_*` (tool, filter, model). Never print/commit secrets (repo .env OPENWEBUI_API_KEY, ~/.env thehiveapi:...). After your tests the Tool/Filter COLLECTOR_URL valves must point to http://127.0.0.1:8790.

## Changes
1. Visualization: remove the engineering zone, engineer desks/nameplates/characters, engineer team members, handoff rendering paths and "공정 인계" wording. Rework the route card stages so there is no handoff stage (e.g. 1 질문 해석, 2 데이터 탐색, 3 조회, 4 맥락 확인, 5 구조 연결, 6 판정, 7 보고 — keep it a real sequence) and update stage inference; metrics: drop 조사 공정 if it only counted handoffs, keep 판정/데이터 팹 입실/도구 호출 etc. sensibly. Use the freed office space to give the data team more room (do not re-cram). Legacy handoff/report/child-run events must still be accepted by the collector and rendered harmlessly (e.g. shown in the event log / evidence list only).
2. Simulator + agent_office_world: no handoff_to_engineer; the leader's final answer/verdict event carries the summary (artifact/summary on the answer step) so the traveler shows the verdict stamp. All 5 scenarios still work, including stale_data -> 데이터 이상.
3. Open WebUI: remove handoff_to_engineer and the engineer sub-agent from the toolkit template; regenerate via build_tool.py; update the analyst system prompt (route: glossary -> catalog -> clickhouse (fix on errors) -> doc_search -> product_structure -> verdict with evidence table). Make sure the final verdict is emitted so the traveler stamp appears (e.g. the filter's outlet or a small `submit_verdict(verdict, process, summary)` tool — choose the most robust for DeepSeek V4.1 Flash; a tool is acceptable if it also helps structure the answer). Re-provision with provision.py, run e2e.py --temporary-collector on a temp port for bond_lift and stale_data, then confirm valves are back to 8790.
4. Tests/docs: update tests, README, INTEGRATION_GUIDE (remove handoff section or mark legacy), openwebui/README, PROJECT_STATE. `npm --prefix poc/web run build` at the end.

## Verify
All test suites (cd poc && .venv/bin/python -m unittest discover -s collector/tests; poc/.venv/bin/python -m unittest discover -s tests; poc/.venv/bin/python -m unittest discover -s openwebui/tests; npm --prefix poc/web test; typecheck), build, e2e results. Screenshots: screenshots/team-only-1.png (data team working) and team-only-2-verdict.png (verdict stamp) at 1440x970.
Report in Korean: what was removed/changed, new stage list, e2e results, screenshots, remaining issues.
