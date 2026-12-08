opencode에서 MCP 서버별 담당자가 작업하고, 하위 에이전트가 같은 LOT 안에서 위임을 받아 직접 도구를 사용한 뒤 리더에게 보고하도록 구현했습니다. 팀 대화에는 실제 작업 제목, 읽은 파일명, 할 일 진행률이 표시됩니다. `AGENT_OFFICE_SHARE_LABELS=0`으로 제목 공유를 끌 수 있습니다.

[매니페스트](/home/yonghun/project/agent-office/poc/web/public/manifest.json)에는 최상위 키 세 개만 추가했습니다.

| 키 | 추가한 내용 |
|---|---|
| `mcp_servers` | 서버별 담당자·스테이션·작업·성공·오류 동작을 지정하는 예시 6개 |
| `subagents` | `explore`, `general`의 기본 담당자 매핑 |
| `spare_members` | 예비 캐릭터 7명의 표시명·색·근무 위치·라운지 위치 |

미등록 서버도 담당자를 배정받고, 자리가 소진되면 서버별 고정 색상의 공용 캐릭터를 사용합니다. 기존 fab 배치와 좌표는 보존했습니다.

**실제 검증**에서 opencode 1.19.6이 두 MCP 서버를 호출하고, 두 `explore`가 3.93초 동안 겹쳐 실행됐습니다. 각 파일 읽기는 해당 위임에 연결됐고, 한 LOT가 30.79초 후 **보고 완료**로 끝났습니다. 별도 실행에서는 `north`와 `north_ops`가 서로 다른 담당자로 표시됐습니다. [병렬 위임 화면](/home/yonghun/project/agent-office/screenshots/opencode-subagent-parallel.png) · [보고 대화 확대](/home/yonghun/project/agent-office/screenshots/opencode-subagent-report-chat.png)

자동 테스트 **199개**, TypeScript 검사 2종, 프로덕션 빌드가 통과했습니다. 실험적 백그라운드 위임은 단위 테스트로 검증했으며, opencode의 종료 알림이 유실되면 LOT가 열린 상태로 남을 수 있습니다. 임시 서비스는 종료했고 커밋은 만들지 않았습니다. [검증 보고서](/home/yonghun/project/agent-office/research/AD.result.md) · [실측 이벤트 44개](/home/yonghun/project/agent-office/research/AD.timeline.jsonl)