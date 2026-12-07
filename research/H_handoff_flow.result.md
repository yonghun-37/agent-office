이상감지 이력 분석을 PoC의 기본 시나리오로 구현했습니다. 분석가가 이력을 조회하고 화이트보드에 의심 공정 순위를 적으면, OHT 두 대가 LOT을 각 공정으로 운반합니다. 상주 엔지니어의 조사 결과는 공정 위 카드와 최신순 **분석 리포트** HUD에 표시됩니다. 분석가는 결과를 취합하고 화면에 **답변 전달**을 표시합니다. 기존 공정 흐름은 `--scenario line`으로 실행할 수 있습니다.

- **스키마와 SDK** — v1에 `handoff`, `report` 단계와 선택 필드 `parent_run_id`, `target_zone`, `summary`, `role`을 추가했습니다. 자식 실행은 독립 순번을 가지며 기존 중복 제거 규칙을 유지합니다. `step()`과 `span()`에서 새 필드를 받을 수 있고, `handoff()`와 `child().step()/span()/report()`는 기존 비동기 전송 큐를 공유합니다.
- **검증** — Python 12개와 웹 12개 테스트, TypeScript 검사, 최종 빌드가 통과했습니다. 8790 데모가 실행 중인 상태에서 8811로 검증했으며, 기본 시나리오는 61.5초에 완료됐습니다. 새로고침 복구, 기존 라인 출하, OHT보다 먼저 도착한 조사 결과의 표시 순서도 확인했습니다.
- **문서** — OpenAI 호환 서버의 `handoff_to_engineer` 연동 예제와 `summary` 공개 범위를 추가했습니다. [연결 가이드](/home/yonghun/project/agent-office/poc/docs/INTEGRATION_GUIDE.md) · [README](/home/yonghun/project/agent-office/poc/README.md) · [프로젝트 상태](/home/yonghun/project/agent-office/poc/docs/PROJECT_STATE.md)

**1440×970 캡처** · [1차 소견](/home/yonghun/project/agent-office/screenshots/handoff-1-analysis.png) · [병렬 OHT 인계](/home/yonghun/project/agent-office/screenshots/handoff-2-transfer.png) · [공정 리포트](/home/yonghun/project/agent-office/screenshots/handoff-3-report.png)

실제 Open WebUI와 사내 MCP 연동은 서버 환경에서 확인이 필요합니다. Vite의 번들 크기 경고는 남아 있습니다.