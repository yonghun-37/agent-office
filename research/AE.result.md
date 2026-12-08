데이터 팹 면적을 **589㎡에서 1,098㎡로 약 1.86배** 넓히고, 기존 조회 장비에 분포·상관·시계열·이상 탐지·검증·샘플링·시각화 설비 7종을 추가했습니다. 모두 자체 제작했으며 압축 모델 합계는 222KB입니다. [설비 7종 보기](/home/yonghun/project/agent-office-fab/screenshots/fab-instrument-lineup.png)

담당자는 에어샤워에서 방진복으로 갈아입고 도구별로 2~4개 설비를 방문합니다. 실제 LOT에서 쿼리 엔지니어가 분포를 분석하는 동안 스튜어드가 검증 벤치에서 작업하고, 각자 결과에 반응한 뒤 퇴실하는 것을 확인했습니다. 빠른 호출은 주 설비 한 곳으로 단축되고, 동작 줄이기에서는 주 설비에 바로 배치됩니다. [동시 분석 장면](/home/yonghun/project/agent-office-fab/screenshots/fab-tour-04-validation.png) · [도구별 경로 설정](/home/yonghun/project/agent-office-fab/poc/docs/ADD_A_TOOL.md)

팀 대화를 접으면 장면이 넓어지고 선택이 저장됩니다. 모바일은 기본으로 접히며 새 메시지는 점으로 표시됩니다. [모바일 따라가기](/home/yonghun/project/agent-office-fab/screenshots/fab-mobile-follow-unread.png)

웹 테스트 87개, Python 테스트 61개, 브라우저 회귀 테스트, TypeScript 검사와 배포 빌드가 통과했습니다. SwiftShader에서는 드로 호출이 **252→178**로 줄었지만 FPS 중앙값도 **10.44→9.29**로 낮아졌습니다. 실제 GPU와 휴대폰 성능은 미측정입니다.

변경 사항은 `fab-expansion` 작업 트리에 커밋 없이 남겼습니다. [전체 결과와 화면 기록](/home/yonghun/project/agent-office-fab/research/AE.result.md)