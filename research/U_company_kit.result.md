기존 사내 모델에 **Filter 하나를 연결하는 방식**으로 통합 키트를 구현했습니다. 로컬 Open WebUI 0.13.4에서 Workspace Python, OpenAPI, HTTP MCP를 한 채팅에서 호출했고, 세 도구의 시작·종료가 같은 LOT에 각각 한 쌍씩 표시됐습니다. [실제 화면](/home/yonghun/project/agent-office/screenshots/kit-mixed-tools.png) · [실험 기록](/home/yonghun/project/agent-office/poc/docs/specs/company-integration-kit/experiment.md)

### 필터가 관찰하는 범위

| 도구 | Native `stream` | Native `request` / `outlet` | Legacy 방식 |
|---|---|---|---|
| Workspace Python | 호출 이름·ID와 인자 조각 | 다음 요청에서 결과 확인. 최종 응답에서 호출 상태와 결과 확인 | 실행 후 첫 `request`의 도구 출처에서 이름·인자·결과 확인 |
| OpenAPI 서버 | 모델에 노출된 함수 이름·ID와 인자 조각 | 같은 방식. HTTP 200으로 반환한 업무 오류도 실패로 확인 | 실행 후 서버 ID·함수명·인자·결과 확인 |
| HTTP MCP 서버 | 서버 접두사가 붙은 함수 이름·ID와 인자 조각 | 같은 방식. `isError=true`도 실패로 확인 | 실행 후 접두사가 붙은 함수명·인자·결과 확인 |

Native의 시작 이벤트는 **모델이 호출을 요청한 시점**입니다. 승인이나 대기가 있으면 실제 실행 시각과 다릅니다. Legacy에서는 세 도구 모두 스트림에 호출 정보가 없어서, 필터가 실행 결과를 처음 본 시점에 시작·종료를 함께 기록합니다. 실제 서버 처리 시간이 필요할 때는 선택 계측을 사용할 수 있습니다.

### 회사에서 할 일

1. **사내 서버에 배포합니다.** `.env.example`에 따라 Open WebUI 서버가 접근할 `AGENT_OFFICE_COLLECTOR_URL`과 브라우저가 접근할 `AGENT_OFFICE_PUBLIC_URL`을 설정하고 `docker compose up --build -d`를 실행합니다. 폐쇄망용 이미지 반입과 오프라인 빌드 절차도 포함했습니다. [배포 가이드](/home/yonghun/project/agent-office/poc/docs/COMPANY_DEPLOYMENT.md)
2. **기존 모델에 필터를 연결합니다.** `python3 openwebui/provision.py --filter-only --model <모델_ID> --dry-run`으로 대상을 확인한 뒤 `--dry-run`을 빼고 실행합니다. 기존 도구·프롬프트·다른 필터는 보존합니다. 관리 API를 사용할 수 없으면 `--export <디렉터리>`로 Python 파일과 Valves JSON을 생성합니다.
3. **회사 도구 이름을 매핑합니다.** `TOOL_KIND_MAP`에 실제 함수명 또는 `서버ID:함수명` 규칙을 넣습니다. 기본 전송 범위는 도구 이름, 인자 키, 결과 문자 수와 상태입니다. 결과 미리보기와 SQL 본문은 기본으로 꺼져 있습니다.
4. **채팅 한 건으로 확인합니다.** `/healthz`, `/stream` 연결을 확인하고 회사 모델에서 세 종류의 도구를 호출합니다. 수집기에는 자체 인증이 없으므로 화면과 SSE 접근 범위도 함께 설정해야 합니다. [한국어 설치 체크리스트와 장애 진단](/home/yonghun/project/agent-office/poc/docs/COMPANY_SETUP.md)

### 추가 파일과 검증 결과

- 배포용 [Dockerfile](/home/yonghun/project/agent-office/Dockerfile), [docker-compose.yml](/home/yonghun/project/agent-office/docker-compose.yml), [.env.example](/home/yonghun/project/agent-office/.env.example)을 추가했습니다. 일반 Docker 빌드와 두 오프라인 빌드가 모두 통과했습니다.
- [선택 계측 코드와 예제](/home/yonghun/project/agent-office/openwebui/instrumentation/README.md)를 추가했습니다. Python용 `@office_tool(kind=...)`, FastAPI 미들웨어, FastMCP 데코레이터를 제공합니다. OpenAPI와 MCP 양쪽에서 연결별 헤더 템플릿으로 실제 채팅·응답 ID가 전달되는 것을 확인했습니다.
- **자동 테스트 97건**이 통과했습니다. 수집기 16건, 루트 8건, Open WebUI 30건, 웹 43건입니다. TypeScript 검사와 웹 빌드도 성공했습니다. 별도 브라우저 회귀 검사는 허용된 임시 포트와 설치된 Chromium 경로로 실행해 통과했습니다.
- [실험 재현 스크립트](/home/yonghun/project/agent-office/openwebui/experiments/mixed_tools/run.py)로 Python 자체 계측을 껐을 때의 일반 포착과 켰을 때의 중복 방지를 모두 확인했습니다. 실험 뒤 임시 모델·서버·진단 필터·채팅을 삭제하고 두 `COLLECTOR_URL`을 `http://127.0.0.1:8790`으로 복원했습니다. 기존 분석가도 별도 실제 채팅에서 도구 호출과 최종 판정까지 성공했습니다.

실환경 검증 버전은 **0.13.4**입니다. 0.6.43은 소스에서 확인한 훅 차이에 맞춰 대체 경로를 구현하고 단위 테스트했습니다. 회사 설치본의 정확한 버전, 취소 처리, 오류 표시가 없는 평문 결과는 현장에서 확인할 항목입니다. [0.6.43 미들웨어 소스](https://github.com/open-webui/open-webui/blob/v0.6.43/backend/open_webui/utils/middleware.py)