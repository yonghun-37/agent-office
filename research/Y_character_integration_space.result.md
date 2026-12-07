자체 제작 캐릭터를 앱에 통합하고 사무실·데이터 팹 평면을 가로 **1.42배**, 깊이 **1.50배**로 넓혔습니다. 변경분은 커밋하지 않았습니다.

- 기본 팀원 5명과 예비·공통 배역의 의상 24벌을 배포했습니다. 한 페이지에서 공용 동작 GLB를 한 번만 읽고, 각 팀원이 독립적으로 재생합니다. 환복은 회전 중간에 같은 자세를 유지하며 이뤄집니다.
- 기본 속도의 `bond_lift`에서 배정 대화, 착석·클릭·타이핑, 에어샤워, FOUP 운반, 구조 검토, 회의 발표와 환호까지 확인했습니다. `stale_data`, 두 LOT 동시 실행, 임시 매니페스트의 여섯 번째 SPC 분석가도 검증했습니다.
- 가장 좁은 주요 통로는 **3.348m**로, 보행 중 측정한 최대 캐릭터 폭 **1.318m의 2.54배**입니다. 1440×970 기본 줌에서 서 있는 인물은 44–45px, 착석한 인물은 39–41px였고 대화 열은 약 367px입니다.

**SwiftShader 성능**은 같은 조건에서 **7.74 → 11.50 FPS**로 개선됐고, 프레임당 그리기 호출 중앙값은 **480 → 252회**로 줄었습니다. 소프트웨어 렌더링에서는 여전히 프레임 지연이 보입니다.

Python 테스트 **56개**, 웹 단위 테스트 **62개**, Playwright 회귀 검사, 타입 검사와 프로덕션 빌드가 모두 통과했습니다. 임시 서버는 종료했습니다. 측정 조건과 보행 오차, 화면 검토 후 수정한 내용은 [구현·검증 기록](/home/yonghun/project/agent-office/poc/docs/specs/authored-characters/record.md)에 정리했습니다.

**스크린샷 7장** · [전체 평면](/home/yonghun/project/agent-office/screenshots/chars-1-overview.png) · [업무와 배정](/home/yonghun/project/agent-office/screenshots/chars-2-working.png) · [환복](/home/yonghun/project/agent-office/screenshots/chars-3-airshower.png) · [FOUP 운반](/home/yonghun/project/agent-office/screenshots/chars-4-datafab.png) · [판정 회의](/home/yonghun/project/agent-office/screenshots/chars-5-meeting.png) · [1920px](/home/yonghun/project/agent-office/screenshots/chars-wide-1920.png) · [모바일](/home/yonghun/project/agent-office/screenshots/chars-mobile.png)