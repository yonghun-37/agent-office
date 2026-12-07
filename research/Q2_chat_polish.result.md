채팅 가로 잘림을 수정했습니다. 긴 식별자는 줄바꿈되고, 진행 막대 7단계가 패널 안에 표시됩니다. 판정 사유는 최대 3줄로 표시되며 펼치면 전체를 읽을 수 있습니다. 리더 메시지는 공개 이벤트에 근거한 자연스러운 한국어 문장으로 바꿨고, 같은 `event_id`에는 같은 문구가 선택됩니다.

100% 지도 여백을 줄이고 세로 중심을 맞췄습니다. 1440×970, 1920×1080, 모바일 390×844에서 전체 지도가 잘리지 않는 것을 확인했습니다.

웹 단위 테스트 43개, `bond_lift` 전체 실행 Playwright 회귀 검사, 타입 검사, 빌드, Python 테스트 30개가 통과했습니다. 기존 번들 크기 경고는 남아 있습니다. 임시 서버는 종료했습니다. [구현 및 검증 기록](/home/yonghun/project/agent-office/poc/docs/specs/office-interior-chat/record.md)

**1440×970 재촬영** · [전체 배치](/home/yonghun/project/agent-office/screenshots/office-1-overview.png) · [업무 중](/home/yonghun/project/agent-office/screenshots/office-2-working.png) · [판정 회의](/home/yonghun/project/agent-office/screenshots/office-3-meeting.png)