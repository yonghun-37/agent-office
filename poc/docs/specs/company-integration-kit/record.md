# 사내 모델의 혼합 도구 연동

기존 모델에 Filter 하나를 붙여 Workspace Python, OpenAPI, MCP 도구의 작업을 같은 LOT에 표시한다. 회사별 이름 매핑과 선택적 실행 지점 계측을 지원하고 내부 서버 하나에서 화면과 수집기를 배포한다.

## 구현 전략과 검증 범위

- Open WebUI가 제공하는 호출 ID, 도구 레지스트리, 현재 메시지의 결과를 관찰한다. 모델 요청, 도구 구현, 승인 흐름은 그대로 둔다.
- 호출 제안과 실제 실행은 시간이 다르다. 모델 요청 사이에서 결과를 관찰할 때와 뒤늦게 완료 기록을 재구성할 때를 구분한다.
- 툴킷이 이미 발행하는 이벤트를 우선하고 출력 원문 및 SQL 전송을 기본 차단한다. 회사 도구는 이름으로 분류한다.
- 기존 모델 설정 보존, 폐쇄망 배포, HTTP 헤더 기반 연결, 혼합 채팅과 정리 상태를 검증한다. [혼합 도구 실험](experiment.md)과 [회사 Open WebUI 연동 가이드](../../COMPANY_GUIDE.md)에 절차를 기록한다.


## 결과

Filter의 관찰 위치와 선택 계측을 도구별로 분담하는 이유는 [ADR-001](../../adr/ADR-001-openwebui-tool-observation.md)에 있다. 설치 스크립트는 기존 모델의 다른 필터와 도구를 보존한다. 배포 이미지는 단일 FastAPI 프로세스가 빌드된 웹과 SSE를 함께 제공한다. Docker 일반 빌드와 네트워크를 끈 두 빌드(npm 캐시 + wheels, dist tarball + wheels)에서 실제 HTTP 응답을 확인했다.

검증 명령은 저장소 루트 기준이다.

```bash
(cd poc && .venv/bin/python -m unittest discover -s collector/tests)
poc/.venv/bin/python -m unittest discover -s tests
poc/.venv/bin/python -m unittest discover -s openwebui/tests
npm --prefix poc/web test
npm --prefix poc/web run typecheck
npm --prefix poc/web run build
```

회사 설치본의 버전·도구 이름·권한은 미확인이다. 현재 재생 버퍼를 줄여도 전체 실행 상태와 이벤트 ID 보관량은 제한되지 않는다. 선택적 SQL 미리보기는 기본 매니페스트에 없는 사내 테이블에 개별 FOUP를 생성하지 않는다.

위 명령으로 수집기 16건, 루트 8건, Open WebUI 30건, 웹 43건이 통과했고 typecheck와 웹 빌드가 성공했다. Vite는 번들 크기 경고를 출력했다. 기존 브라우저 회귀 검사도 포트만 8957/8958로 바꾸고 설치된 Chromium 경로를 명시한 임시 사본으로 통과했다. 3010 실험에서는 정상·실패 결과, 자체 계측 중복 방지, 기존 분석가 복원을 검증했다.

## 회사용 문서

[회사 Open WebUI 연동 가이드](../../COMPANY_GUIDE.md)에 사전 확인, 배포, 도구 확인 및 운영 절차를 통합했다. 기존 설치·배포 문서에서는 같은 절차로 연결한다. 명령과 Valve 기본값을 구현 및 Open WebUI v0.13.4 소스와 대조했다. 로컬 문서 검증에서 필터 계획과 내보내기, Compose 구성, 합성 POST의 v1 스키마와 수집기 내부 SSE 스냅샷·델타를 확인했다. Open WebUI 테스트 31건과 수집기 로직 테스트 13건이 통과했다. 소켓 제한으로 emitter HTTP 테스트 3건은 완료하지 못했다. 회사 실인스턴스, Docker 이미지 실행 및 Nginx·SSO 적용은 이번 검증 범위에서 확인되지 않았다.
