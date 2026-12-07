# Open WebUI 후공정 이상감지 분석 에이전트

Open WebUI v0.13.4의 커스텀 모델이 Hive의 DeepSeek를 호출합니다. 분석가가 FDC·SPC·MES 도구를 조회하고 조사 공정을 선정합니다. 인계마다 별도 모델 호출이 공정별 증거 도구를 선택하고 판정합니다. FDC, SPC, MES 및 공정 증거는 같은 날짜로 재현되는 가상 데이터입니다.

```mermaid
flowchart LR
    U["Open WebUI 채팅"] --> A["후공정 이상감지 분석 에이전트"]
    A <-->|"Chat Completions"| H["Hive · DeepSeek Flash"]
    A --> T["네이티브 Python 도구"]
    T --> D["가상 FDC · SPC · MES"]
    T --> E["배정 공정 엔지니어"]
    E <-->|"Chat Completions"| H
    E --> S["설비 로그 · 레시피 변경 · SPC 추세"]
    A --> F["모델 전용 Filter"]
    F -->|"POST /events"| C["Agent Office 수집기"]
    T -->|"POST /events"| C
    C -->|"GET /stream"| W["Agent Office 웹"]
```

| 파일 | 역할 |
| --- | --- |
| [tools/backend_anomaly_tools.py](tools/backend_anomaly_tools.py) | 공개 조회 3종, 공정 인계, 엔지니어의 세 가지 증거 도구 및 Hive 조사 루프 |
| [functions/agent_office_filter.py](functions/agent_office_filter.py) | 턴 입구, 첫 추론 및 답변 청크, 턴 종료 계측 |
| [provision.py](provision.py) | 고정 ID로 OpenAI 연결, 도구, 필터, Native 커스텀 모델 등록 |
| [e2e.py](e2e.py) | 실제 채팅 생성, 모델 실행, 답변 출력, 같은 LOT의 SSE 단계 검증 |
| [tests/test_integration.py](tests/test_integration.py) | 가상 데이터, LOT 식별자, 필터 단계, 연결 추가 검증 |
| [../scripts/run-live.sh](../scripts/run-live.sh) | 지정된 로컬 포트에 수집기와 웹 빌드본 실행 |

가상 데이터의 기준일은 한국 시간입니다. 매일 실제 원인 역할을 하는 공정은 한 곳이며, 날짜에 따라 일시 센서 경보가 있는 공정도 나타납니다. 조사 대상은 매니페스트에 있는 `wire_bond`, `mold`, `final_test`입니다. 화면 리포트에는 모델 판정과 가상 설비·LOT 근거만 공개합니다. 상세 리포트는 채팅에 제공됩니다.

## 준비와 등록

1. Open WebUI 관리자로 로그인합니다. API 키 기능을 활성화한 인스턴스에서 **설정 → 계정**의 API 키 영역을 열고 관리용 키를 생성하거나 기존 키를 복사합니다. 버튼이 보이지 않으면 **관리 패널 → 설정 → 인증**의 API 키 기능과 권한을 확인합니다. 엔드포인트 제한을 사용하는 경우 등록에 사용되는 관리 API와 채팅 API를 관리자가 허용해야 합니다.
2. 저장소 루트의 gitignored `.env`에 `OPENWEBUI_API_KEY`를 넣습니다. 다른 인스턴스를 사용할 때는 `OPENWEBUI_URL`도 설정합니다. 기본 주소는 `http://127.0.0.1:3010`입니다.
3. Hive 키는 `DEPLOY_API_KEY` 환경 변수 또는 `~/.env`의 `thehiveapi:<secret>` 형식으로 제공합니다.
4. 저장소 루트에서 아래 명령으로 등록합니다. 동일 명령을 재실행하면 이 연동의 고정 ID에 대해 설정을 적용합니다.

```bash
python3 openwebui/provision.py --dry-run
python3 openwebui/provision.py
```

연결 접두사는 `agent_office_hive`이며 제공자 주소는 `https://api-sf1-cdn.deploy.com/api/v1`, 제공자 모델 ID는 `deepseek-ai/deepseek-v4.1-flash-1017`입니다. 도구 ID는 `agent_office_backend_anomaly_tools`, 필터 ID는 `agent_office_filter`, 모델 ID는 `agent_office_anomaly_analyst`입니다. 설치 대상에 이미 연동 ID가 있으면 등록 스크립트의 관리 표시를 확인합니다. 연결 배열 API의 읽기·갱신 사이에 다른 관리자의 연결 편집을 피합니다. [v0.13.4 연결 API](https://github.com/open-webui/open-webui/blob/v0.13.4/backend/open_webui/routers/openai.py#L503-L550)

## 채팅에서 실행

`poc` 의존성은 [PoC README](../poc/README.md#실행)를 따라 설치합니다. 웹을 빌드한 다음 운영 포트에서 수집기를 시작합니다. 해당 포트에 데모 수집기가 있으면 운영자가 교체할 때까지 데모를 유지합니다.

```bash
npm --prefix poc/web run build
scripts/run-live.sh 8790
```

`http://127.0.0.1:8790/`을 열고 Open WebUI의 새 채팅에서 **후공정 이상감지 분석 에이전트**를 선택한 뒤 **오늘 이상감지 이력 분석해줘**를 전송합니다. 채팅에는 조회 및 조사 상태가 한국어로 표시됩니다. 도구 승인 모드를 쓰는 계정은 채팅에 표시된 도구를 승인합니다.

## Valves

| 설정 | 적용 | 기본값 및 동작 |
| --- | --- | --- |
| `COLLECTOR_URL` | 도구·필터 | `http://127.0.0.1:8790`. 이벤트 경로는 자동으로 붙습니다. |
| `ENABLE_OFFICE_EVENTS` | 도구·필터 | `true`. 비활성화하면 해당 구성 요소의 Office 이벤트가 중단됩니다. |
| `HIVE_BASE_URL` | 도구 | Hive Chat Completions 기본 주소 |
| `HIVE_API_KEY` | 도구 | 관리자용 암호 입력 필드. 등록 시 런타임 키를 설정합니다. |
| `ENGINEER_MODEL` | 도구 | `deepseek-ai/deepseek-v4.1-flash-1017` |
| `TOOL_LATENCY_SCALE` | 도구 | `1.0`. 조회당 0.8~2.5초를 곱합니다. |

## 실환경 검증

별도 터미널에서 아래 명령을 실행합니다. `--temporary-collector`는 등록된 두 구성 요소의 수집기 주소를 테스트 중에 바꾸고 종료 시 이전 Valves를 복원합니다.

```bash
scripts/run-live.sh 8811
```

```bash
python3 openwebui/e2e.py --collector-url http://127.0.0.1:8811 --temporary-collector
```

테스트는 채팅을 생성하고 `chat_id`와 응답 `id`를 보내 Open WebUI가 등록된 도구를 실행하게 합니다. v0.13.4의 채팅 이벤트 경로에서는 채팅 API에 공개되는 답변 증분을 출력합니다. 서버에 응답 스트림 저장소가 없으면 API에는 저장된 최종 본문이 도착합니다. Office SSE는 턴 시작·종료, 이력 조회, 인계, 자식 조사와 리포트를 별도로 검증합니다. [채팅 API 소스](https://github.com/open-webui/open-webui/blob/v0.13.4/backend/open_webui/main.py#L1096) · [네이티브 실행 및 스트리밍 소스](https://github.com/open-webui/open-webui/blob/v0.13.4/backend/open_webui/utils/middleware.py#L4258-L4323)

## 문제 해결

| 증상 | 확인할 것 |
| --- | --- |
| 도구 호출이 텍스트로 나타남 | 커스텀 모델의 함수 호출 설정이 Native이고 **후공정 이상감지 Tools**가 선택됐는지 확인합니다. API에서는 `tool_ids`로 장착하고 `tools` 배열은 생략합니다. `chat_id`와 응답 `id`를 지정합니다. |
| 채팅에는 답변이 있지만 화면에 이벤트가 없음 | Open WebUI 컨테이너에서 수집기 `/healthz`가 열리는지 확인합니다. 호스트 네트워크 구성에서는 `127.0.0.1`을 사용합니다. 도구와 필터의 `COLLECTOR_URL`과 이벤트 활성화 값을 확인합니다. |
| 조회와 턴이 다른 LOT에 표시됨 | 도구와 필터에 같은 `__metadata__["message_id"]`와 `chat_id`가 전달되는지 확인합니다. 분석가 LOT은 메시지 ID 앞 8자리로 표시하고 자식은 `parent_run_id`로 연결합니다. |
| 조사 도구가 실패함 | 도구 Valves의 Hive 키, 모델 ID, 제공자 응답을 확인합니다. 화면의 `이상 없음`은 조사 완료 판정이며, 도구 실패는 별도 단계에 표시됩니다. |
| 턴 시작만 남음 | Filter가 해당 모델에서 활성화됐는지 확인합니다. Open WebUI가 공급자 오류로 스트림을 열기 전에 종료하는 경우에는 종료 훅이 호출되지 않을 수 있습니다. |
