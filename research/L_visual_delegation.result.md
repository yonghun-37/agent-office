리더의 도구 호출을 **배정 → 담당자 작업 → 보고**로 시각화했습니다. 일반 도구는 리더 모델이 직접 실행하며, `handoff_to_engineer`만 실제 공정 엔지니어 자식 실행을 호출합니다.

관제 데스크와 작업 보드를 추가하고 3D 공간, 통로, 캐릭터와 라벨을 키웠습니다. 병렬 호출에서는 담당자들이 동시에 움직이고 `보고 대기 N`이 표시됩니다. 호출이 몰리면 담당자별 큐가 이동을 카드 전송으로 압축하며, 작업 보드는 최신 이벤트를 즉시 반영합니다. 쿼리 엔지니어는 에어샤워를 거쳐 클린룸 단말에서 작업합니다.

**매니페스트**의 `team.members[]`에서 `id`, `label`, `color`, `badge`, `desk`, `tool_kinds[]`, `tool_name_patterns[]`를 설정합니다. 도구명 일치와 패턴이 `tool_kind`보다 우선하며, 매핑이 없으면 리더가 맡습니다. [매니페스트](/home/yonghun/project/agent-office/poc/web/public/manifest.json) · [README](/home/yonghun/project/agent-office/poc/README.md) · [연동 가이드](/home/yonghun/project/agent-office/poc/docs/INTEGRATION_GUIDE.md) · [프로젝트 상태](/home/yonghun/project/agent-office/poc/docs/PROJECT_STATE.md)

**스크린샷**

- 1440×970 · [배정과 작업 보드](/home/yonghun/project/agent-office/screenshots/team-1-assign.png) · [병렬 작업](/home/yonghun/project/agent-office/screenshots/team-2-parallel.png) · [클린룸 조회](/home/yonghun/project/agent-office/screenshots/team-3-cleanroom.png) · [최종 보고](/home/yonghun/project/agent-office/screenshots/team-4-report.png)
- [1920×1080 전체 화면](/home/yonghun/project/agent-office/screenshots/team-wide-1920.png) · [390×844 모바일](/home/yonghun/project/agent-office/screenshots/team-mobile.png)

**검증** 웹 테스트 21개, Python 테스트 22개, `tsc`, 최종 빌드가 통과했습니다. 임시 수집기에서 `bond_lift`의 공정 리포트 2건과 `stale_data`의 공정 인계 없는 데이터 이상 판정을 브라우저로 확인했습니다. 나머지 시뮬레이터 시나리오도 SSE에서 정상 종료를 확인했습니다.

**남은 사항** Vite 메인 청크가 약 615 kB여서 500 kB 경고가 남습니다. 같은 LOT에서 같은 공정으로 인계가 겹치면 기존 이벤트의 공정 ID와 시각으로 자식 리포트를 연결하므로, 개별 인계의 정확한 구분에는 한계가 있습니다.