팀 대화에서 질문을 보내면 **질문마다 새 opencode 세션이 열리고, 답변을 전달한 뒤 삭제됩니다.** 질문자는 해당 LOT의 팀 대화와 복사 가능한 Markdown 답변을 보고, 다른 시청자는 공개 작업 현황만 봅니다. opencode 주소와 질문 토큰을 설정하면 데스크톱·모바일 입력창이 활성화됩니다. [설치 및 운영 가이드](/home/yonghun/project/agent-office/poc/docs/COMPANY_GUIDE.md#직접-질문)

opencode 1.19.6과 Hive로 실제 검증했습니다. 두 MCP와 하위 에이전트가 합성 수율 **99.1%**를 기준 **99.5%**와 비교했고, 토큰 없는 브라우저와 공개 스트림에는 질문 원문과 두 수치가 없었습니다. [답변 화면](/home/yonghun/project/agent-office/screenshots/ask-answer.png) · [관전자 화면](/home/yonghun/project/agent-office/screenshots/ask-observer.png)

모바일에서 두 번째 질문의 **대기 1번 → 실행 → 취소**를 확인했습니다. 읽기 전용 에이전트는 파일 생성과 bash 실행을 거절했습니다. 검증한 상위 세션 3개와 하위 세션은 종료 후 모두 API 조회에서 404를 반환했습니다. [모바일 대기](/home/yonghun/project/agent-office/screenshots/ask-queued-mobile.png) · [삭제 확인](/home/yonghun/project/agent-office/screenshots/ask-session-deleted.png)

LOT 칩, 리더석의 ‘기타 도구’ 표시, 도구 자료의 한국어 이름도 수정했습니다. **자동 테스트 225개**, TypeScript 검사, 프로덕션 빌드가 통과했습니다. 임시 서비스는 종료했고 변경 사항은 커밋하지 않았습니다. [전체 검증 결과와 운영상 한계](/home/yonghun/project/agent-office/research/AF.result.md)