# Open WebUI 후공정 이상감지 분석 에이전트

Open WebUI v0.13.4의 커스텀 모델이 Hive의 DeepSeek를 호출합니다. 분석가는 용어와 데이터 카탈로그를 확인하고 ClickHouse를 조회합니다. 문서와 FBGA 구조를 대조해 실측 이상이 있는 공정에 조사를 인계합니다. 상류 정보가 지연되어 최신 실측과 집계가 다르면 데이터 이상으로 보고합니다.

```mermaid
flowchart LR
    U["Open WebUI 채팅"] --> A["후공정 이상감지 분석 에이전트"]
    A <-->|"Chat Completions"| H["Hive · DeepSeek Flash"]
    A --> T["네이티브 Python 도구"]
    T --> D["가상 용어 · 카탈로그 · SQL · 문서 · BOM"]
    T --> E["배정 공정 엔지니어"]
    E <-->|"Chat Completions"| H
    E --> D
    A --> F["모델 전용 Filter"]
    F -->|"POST /events"| C["Agent Office 수집기"]
    T -->|"POST /events"| C
    C -->|"GET /stream"| W["Agent Office 웹"]
```

| 파일 | 역할 |
| --- | --- |
| [build_tool.py](build_tool.py), [도구 템플릿](tools/backend_anomaly_tools.template.py) | 공통 가상 데이터 모듈과 도구 로직으로 [단일 설치 파일](tools/backend_anomaly_tools.py) 생성 |
| [functions/agent_office_filter.py](functions/agent_office_filter.py) | 요청의 기준일, 턴 시작과 종료, 답변 단계 및 데이터 이상 판정 계측 |
| [provision.py](provision.py) | 전용 ID로 연결, 도구, 모델 전용 필터, Native 커스텀 모델 등록 |
| [e2e.py](e2e.py) | 실제 채팅 실행, 답변 확인, 동일 LOT의 SSE 근거와 판정 검증 |
| [tests/test_integration.py](tests/test_integration.py) | 생성물 일치 여부, 도구 이벤트, 엔지니어 유효성 검증, 연결 및 필터 확인 |

## 도구와 시나리오

| 도구 | 확인할 내용 | `tool_kind` |
| --- | --- | --- |
| `glossary_lookup(term)` | 업무 용어 정의, 표준 코드와 관련 열 | `glossary` |
| `catalog_search(query)` | OpenMetadata 테이블 후보 | `catalog` |
| `catalog_table(fqn)` | 스키마, 소유자, 계보, 적재 신선도, SQL 예시 | `catalog` |
| `clickhouse_query(sql)` | 최대 20행의 가상 결과와 스캔량, 조회 시간 또는 오류 | `sql` |
| `doc_search(query, top_k=5)` | 장비 매뉴얼, 4M 변경 기록, 과거 보고서와 SOP | `rag` |
| `product_structure(failure_mode=None, component=None)` | FBGA BOM, 실패 모드와 담당 공정 연결 | `structure` |
| `handoff_to_engineer(process, finding)` | 공정별 SQL·문서 조사와 검증된 리포트 | `handoff` |

기준일은 사용자 메시지의 `YYYY-MM-DD` 또는 한국 시간의 오늘입니다. 같은 날이면 시뮬레이터 기본 모드와 같은 가상 사례를 사용합니다. 날짜별로 본드 리프트, EMC 보이드, 검사 소켓 마모, DAF 박리, FDC 상류 적재 지연이 순환합니다. 연관 공정 ID는 `wire_bond`, `mold`, `final_test`, `die_attach`입니다.

엔지니어 SQL은 배정 공정의 테이블과 행만 조회하고, 문서는 해당 공정으로 제한합니다. Hive가 JSON 객체 응답 옵션을 거절하면 엄격한 JSON 파싱으로 전환합니다. 판정, 제목 또는 근거가 유효하지 않으면 최대 두 번 더 요청하고 SSE에 재시도 상태를 기록합니다. 검증에 실패하면 채팅에 조사 실패를 반환합니다. 엔지니어가 작성한 제목과 본문은 채팅에만 제공합니다. 화면 리포트에는 판정과 가상 설비·LOT·문서 식별자, 관리 상한과 초과 건수가 표시됩니다. 화면은 도구별 `tool_kind`, `artifact`, 선택적인 `stage`로 같은 흐름을 표시합니다. 실제 도구 이벤트 예제는 [연동 가이드](../poc/docs/INTEGRATION_GUIDE.md)를 참고합니다.

## 준비와 등록

1. Open WebUI 관리자로 로그인합니다. API 키 기능을 활성화한 인스턴스에서 **설정 → 계정**의 API 키 영역을 열고 관리용 키를 생성하거나 기존 키를 복사합니다. 버튼이 보이지 않으면 **관리 패널 → 설정 → 인증**의 API 키 기능과 권한을 확인합니다. 엔드포인트 제한을 사용하는 경우 등록에 사용되는 관리 API와 채팅 API를 관리자가 허용해야 합니다.
2. 저장소 루트의 gitignored `.env`에 `OPENWEBUI_API_KEY`를 넣습니다. 다른 인스턴스를 사용할 때는 `OPENWEBUI_URL`도 설정합니다. 기본 주소는 `http://127.0.0.1:3010`입니다.
3. Hive 키는 `DEPLOY_API_KEY` 환경 변수 또는 `~/.env`의 `thehiveapi:<secret>` 형식으로 제공합니다.
4. 저장소 루트에서 아래 명령으로 등록합니다. 동일 명령을 재실행하면 이 연동의 고정 ID에 대해 설정을 적용합니다.

```bash
python3 openwebui/build_tool.py
python3 openwebui/build_tool.py --check
python3 openwebui/provision.py --dry-run
python3 openwebui/provision.py
```

연결 접두사는 `agent_office_hive`이며 제공자 주소는 `https://api-sf1-cdn.deploy.com/api/v1`, 제공자 모델 ID는 `deepseek-ai/deepseek-v4.1-flash-1017`입니다. 도구 ID는 `agent_office_backend_anomaly_tools`, 필터 ID는 `agent_office_filter`, 모델 ID는 `agent_office_anomaly_analyst`입니다. 설치 대상에 이미 연동 ID가 있으면 등록 스크립트의 관리 표시를 확인합니다. 연결 배열 API의 읽기·갱신 사이에 다른 관리자의 연결 편집을 피합니다. [v0.13.4 연결 API](https://github.com/open-webui/open-webui/blob/v0.13.4/backend/open_webui/routers/openai.py#L503-L550)

## 채팅에서 실행

`poc` 의존성은 [PoC README](../poc/README.md#실행)를 따라 설치합니다. 운영 수집기가 없는 별도 설치에서는 웹을 빌드한 후 다음 명령으로 시작할 수 있습니다.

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
| `TOOL_LATENCY_SCALE` | 도구 | `1.0`. 도구 종류별 지연과 SQL 스캔량에 따른 지연에 곱합니다. |

## 실환경 검증

운영 수집기 8790과 데모 8791은 그대로 두고, 별도 수집기에서 검증합니다. 아래 첫 명령을 실행한 터미널은 테스트가 끝나면 Ctrl+C로 종료합니다.

```bash
poc/.venv/bin/python -m uvicorn collector.app:app --app-dir poc --host 127.0.0.1 --port 8821
```

```bash
python3 openwebui/e2e.py --collector-url http://127.0.0.1:8821 --temporary-collector \
  --scenario bond_lift --scenario stale_data
```

`--temporary-collector`는 관리 대상 도구와 필터의 Valves만 전환하고 종료 시 두 주소가 8790으로 복원됐는지 확인합니다. 테스트는 가상 요청마다 새 채팅을 만들고, 답변과 수집기 SSE를 함께 확인합니다. 본드 리프트에서는 용어부터 구조까지의 도구 순서, WIRE BOND 인계, 엔지니어 SQL·문서 근거와 리포트를 검증합니다. 데이터 이상에서는 원천 검증 SQL, 상류 적재 지연, 최종 판정과 인계 생략 여부를 검증합니다.

기존 수집기 프로세스가 v1 추가 필드만 거절하면 도구와 필터는 같은 이벤트의 기존 필드를 다시 전송합니다. 전체 앱이 새 근거와 단계 값을 표시하려면 운영 수집기에서도 업데이트된 스키마가 실행되어야 합니다.

## 문제 해결

| 증상 | 확인할 것 |
| --- | --- |
| 도구 호출이 텍스트로 나타남 | 커스텀 모델의 함수 호출 설정이 Native이고 **후공정 이상감지 Tools**가 선택됐는지 확인합니다. API에서는 `tool_ids`로 장착하고 `tools` 배열은 생략합니다. `chat_id`와 응답 `id`를 지정합니다. |
| 채팅에는 답변이 있지만 화면에 이벤트가 없음 | Open WebUI 컨테이너에서 수집기 `/healthz`가 열리는지 확인합니다. 호스트 네트워크 구성에서는 `127.0.0.1`을 사용합니다. 도구와 필터의 `COLLECTOR_URL`과 이벤트 활성화 값을 확인합니다. |
| 조회와 턴이 다른 LOT에 표시됨 | 도구와 필터에 같은 `__metadata__["message_id"]`와 `chat_id`가 전달되는지 확인합니다. 분석가 LOT은 메시지 ID 앞 8자리로 표시하고 자식은 `parent_run_id`로 연결합니다. |
| 조사 도구가 실패함 | 도구 Valves의 Hive 키, 모델 ID, 제공자 응답을 확인합니다. 화면의 `이상 없음`은 조사 완료 판정이며, 도구 실패는 별도 단계에 표시됩니다. |
| 턴 시작만 남음 | Filter가 해당 모델에서 활성화됐는지 확인합니다. Open WebUI가 공급자 오류로 스트림을 열기 전에 종료하는 경우에는 종료 훅이 호출되지 않을 수 있습니다. |
