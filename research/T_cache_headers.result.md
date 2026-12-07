캐시 헤더 수정과 단위 테스트를 추가했습니다. [app.py](/home/yonghun/project/agent-office/poc/collector/app.py)에서 해시가 포함된 `/assets/` 파일은 `public, max-age=31536000, immutable`, 나머지 파일과 SPA 경로는 `no-cache`로 응답합니다. 관련 테스트는 통과했습니다.

지정하신 전체 테스트 명령은 16개 중 13개가 통과했지만, emitter 테스트 3개가 샌드박스의 로컬 소켓 생성 제한으로 실패했습니다. `npm --prefix poc/web run build`는 성공했습니다.

`package.json`의 build는 `vite build`만 실행하며, 웹 테스트와 브라우저 스크립트도 `dist`를 오래된 빌드로 덮어쓰지 않습니다. 확인한 스크립트에서는 `dist`가 소스보다 오래될 원인을 찾지 못했습니다. 기존 미추적 `research/` 파일은 보존했습니다.