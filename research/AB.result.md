반영했습니다.

- `/debug/runs`에 도구 이벤트 수, 종료 상태, 시작부터 종료까지의 시간을 추가했습니다. `diagnose.py`는 몇 초 안에 실패한 무도구 실행을 먼저 판별합니다.
- 가이드에 v0.13.4 Native 검증 결과와 웹/API 재확인 방법을 추가하고, 기존 스트리밍 설명을 조정했습니다.
- 결과를 [AB.result.md](/home/yonghun/project/agent-office/research/AB.result.md)에 기록했습니다.

Open WebUI 테스트 31개와 진단 타이밍 테스트 5개가 통과했습니다. 요청한 pytest 명령은 환경에 `python` 명령과 pytest가 없어 실행할 수 없었습니다. collector 전체를 unittest로 실행했을 때 네트워크를 사용하지 않는 테스트는 통과했으며, emitter 테스트 3개는 샌드박스가 로컬 소켓 열기를 막아 실패했습니다. `git diff --check`는 통과했습니다. 포트 8790/8791과 Open WebUI는 건드리지 않았습니다.