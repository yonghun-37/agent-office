공정 인계는 **사무실 담당자의 책상**에서, 생산 데이터 조회는 **에어샤워를 거친 데이터 팹**에서 이루어지도록 바꿨습니다. 쿼리 엔지니어와 공정 담당자 모두 SQL을 실행할 때 입실합니다.

- **매니페스트**에 공정 담당 데스크 4개, 가상 카탈로그와 일치하는 테이블 슬롯 15개, 공용 FOUP, OHT 경로와 조회 장비를 등록했습니다. OHT는 공개 SQL이나 제목에서 식별한 테이블의 FOUP를 로드 포트까지 운반합니다. 갱신이 지연된 테이블에는 황색 보류 태그가 붙습니다.
- **LOT 트래블러**에서 질문, 5개 지표, 8단계 완료·재방문 도장, 최종 판정과 근거를 확인할 수 있습니다. 지도에는 확대·이동·따라가기·전체 보기를 추가했고, 모바일 전표는 하단에서 펼칩니다.
- **디자인 토큰**은 배경 `#EEF2F2`, 패널 `#F8FAFA`, 본문 `#1D2529`, 스틸 `#6B7A80`을 적용했습니다. 가동은 녹색, 대기는 황색, 알람은 적색, 인계는 청색이며 데이터 접근 경계에는 `#F4C542`를 사용합니다. IBM Plex Sans KR 네 굵기는 배포본에 포함했습니다.

**검증**은 웹 테스트 31개와 Python 테스트 31개, TypeScript 검사, 최종 Vite 빌드까지 통과했습니다. 외부 요청을 차단한 Chromium에서 `bond_lift`, `stale_data`, `mold_void` 2건 동시 실행을 확인했습니다. 첫 촬영 후 중복 구역 범례를 제거하고 스토커 윗판과 명패 위치를 수정했습니다. 검증용 8850은 종료했고 8790·8791은 계속 실행 중입니다.

| 스크린샷 | |
|---|---|
| [전체 보기 1440×970](/home/yonghun/project/agent-office/screenshots/ui-1-overview.png) | [데이터 팹과 FOUP 이송](/home/yonghun/project/agent-office/screenshots/ui-2-datafab.png) |
| [공정 담당자 인계](/home/yonghun/project/agent-office/screenshots/ui-3-engineering.png) | [최종 판정 전표](/home/yonghun/project/agent-office/screenshots/ui-4-verdict.png) |
| [데이터 이상과 보류 태그 1920×1080](/home/yonghun/project/agent-office/screenshots/ui-wide-1920.png) | [모바일 390×844](/home/yonghun/project/agent-office/screenshots/ui-mobile.png) |

**남은 제약**은 종료된 조사에 처음 접속할 때 수집기 스냅샷에서 시작 이벤트가 빠졌다면 원래 질문을 복원할 수 없다는 점입니다. 빌드에는 Three.js를 포함한 기본 청크의 크기 경고가 남습니다. 실행법, 연동 필드와 검증 결과는 저장소에 반영했습니다. [PoC README](/home/yonghun/project/agent-office/poc/README.md) · [연동 가이드](/home/yonghun/project/agent-office/poc/docs/INTEGRATION_GUIDE.md) · [프로젝트 상태](/home/yonghun/project/agent-office/poc/docs/PROJECT_STATE.md) · [구현·검증 기록](/home/yonghun/project/agent-office/poc/docs/specs/data-fab-traveler/record.md)