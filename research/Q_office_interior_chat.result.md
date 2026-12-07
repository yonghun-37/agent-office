사무실을 **2×2 팀 데스크, 유리 회의실, 라운지, 자료실, 리셉션**으로 재배치하고, 오른쪽 LOT 트래블러를 **한국어 팀 대화**로 교체했습니다.

- **평면과 동선** — 중앙에는 팀을 향한 리더석과 네 개의 업무석을, 북쪽 창가에는 서가·구조 테이블·근거 보드를 배치했습니다. 서쪽 회의실과 라운지는 중앙 통로로 연결되고, 동쪽 리셉션에서 기존 에어샤워와 데이터 팹으로 이어집니다. 판정 때는 리더와 실제 보고자가 회의실에 모이고, 벽면 스크린에 판정이 뜬 뒤 자리로 돌아갑니다. [ASCII 평면도와 구현 기록](/home/yonghun/project/agent-office/poc/docs/specs/office-interior-chat/record.md)
- **팀 대화** — 공개 질문, 리더의 배정, 담당자의 착수·결과·오류, 최종 판정을 시간순으로 보여 줍니다. 판정 카드를 펼치면 전체 사유와 근거를 확인할 수 있습니다. 메시지를 누르면 지도가 담당자를 따라갑니다. 기존 작업 보드의 진행 정보는 대화 상단에 합쳤고, 원본 이벤트는 접힌 디버그 메뉴에 두었습니다.
- **에셋** — Kenney Space Station Kit의 CC0 팔걸이 의자를 로컬 원본에서 재사용했습니다. Meshopt 압축 후 추가 배포 용량은 **15,416바이트**입니다. 기존 캐릭터 모델을 유지했고, 나머지 가구와 바닥 무늬는 로컬에서 생성합니다. [에셋 출처와 라이선스](/home/yonghun/project/agent-office/poc/THIRD_PARTY_ASSETS.md)

**검증** — Python 30개와 웹 42개 테스트, TypeScript 검사, 프로덕션 빌드가 통과했습니다. 격리 수집기 8890에서 `bond_lift`의 SQL 오류·재조회, `stale_data`의 데이터 이상 판정, 두 실행의 교차 대화, 회의 후 복귀와 모바일 조작을 확인했습니다. 검증용 수집기는 종료했습니다.

**남은 제약** — GPU가 없는 1920×1080 환경에서 SwiftShader 평균은 최적화 전 5.00 FPS에서 **8.78 FPS**로 개선됐습니다. 이 환경에서는 60 FPS 목표에 미달했고, 하드웨어 GPU 성능은 미확인입니다. 또한 현재 Open WebUI 필터는 `turn.label`에 고정된 공개 업무 제목을 보내므로, 실제 연동의 첫 메시지에는 그 제목이 표시됩니다.

**스크린샷**　[전체 배치](/home/yonghun/project/agent-office/screenshots/office-1-overview.png) · [업무와 대화](/home/yonghun/project/agent-office/screenshots/office-2-working.png) · [판정 회의](/home/yonghun/project/agent-office/screenshots/office-3-meeting.png) · [데이터 팹과 SQL 재조회](/home/yonghun/project/agent-office/screenshots/office-4-datafab.png) · [1920×1080](/home/yonghun/project/agent-office/screenshots/office-wide-1920.png) · [모바일](/home/yonghun/project/agent-office/screenshots/office-mobile.png)