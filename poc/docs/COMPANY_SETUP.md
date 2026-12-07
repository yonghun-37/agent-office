# 사내 Open WebUI 모델에 Agent Office 붙이기

기존 Workspace 모델과 도구를 그대로 사용한다. 먼저 사내 서버 한 대에서 화면과 수집기를 띄우고 모델에 `agent_office_filter` 하나를 연결한다. 도구를 실행하는 서버에 코드를 추가하는 작업은 실제 처리 시간이나 업무 지표가 필요할 때 선택한다.

```mermaid
flowchart LR
    U["사용자"] -->|기존 채팅| OW["Open WebUI · 기존 모델 + Filter"]
    OW --> W["Workspace Python Tools"]
    OW --> A["OpenAPI 서버"]
    OW --> M["HTTP MCP 서버"]
    OW -->|"POST /events"| C["사내 Agent Office 서버 · FastAPI + 웹"]
    U -->|"GET / 및 /stream (SSE)"| C
    A -. 선택 계측 .-> C
    M -. 선택 계측 .-> C
```

## 설치 체크리스트

1. **서버와 네트워크를 준비한다.** Linux 사내 서버와 사용 가능한 TCP 포트를 정한다. Open WebUI **서버**에서 수집기의 `POST /events`로, 사용자 **브라우저**에서 웹의 `GET /` 및 `GET /stream`으로 연결되어야 한다. 두 주소는 달라도 된다. 컨테이너 안의 `127.0.0.1`은 그 컨테이너를 가리킨다.
2. **웹과 수집기를 배포한다.** 저장소 루트의 `.env.example`을 참고해 `.env`에 `PORT`, `AGENT_OFFICE_COLLECTOR_URL`(서버 기준), `AGENT_OFFICE_PUBLIC_URL`(브라우저 기준)을 설정한다. `docker compose up --build -d`로 시작한다. 폐쇄망에서는 준비한 이미지를 반입하거나 npm 캐시·사전 빌드한 dist와 Python wheels로 빌드한다. [폐쇄망 빌드 및 배포 명령](COMPANY_DEPLOYMENT.md)
3. **기존 모델에 필터를 설치한다.** `.env`에 `OPENWEBUI_URL`, `OPENWEBUI_API_KEY`를 설정한다. 아래에서 `your-workspace-model`은 표시 이름이 아닌 모델 ID다. API 키를 쓸 수 없으면 export 경로를 사용한다.
4. **도구 이름을 연결한다.** 실제 채팅에서 보이는 이름으로 아래 매핑을 설정한다. 미등록 도구는 기타 도구 스테이션에 표시된다. 분류를 재정의하거나 전용 스테이션을 배치할 수 있다.
5. **확인 채팅을 보낸다.** 업무 데이터가 없는 질문으로 회사 Python·OpenAPI·MCP 도구를 한 번씩 호출한다. Agent Office에서 질문 한 건의 LOT 안에 도구별 배정과 완료가 한 쌍씩 나타나는지 확인한다.

```bash
python3 openwebui/provision.py --filter-only --model your-workspace-model --dry-run
python3 openwebui/provision.py --filter-only --model your-workspace-model
# 주소를 명시하거나 관리 UI에서 수동으로 등록할 경우
python3 openwebui/provision.py --export /tmp/agent-office-import --collector-url http://office.internal:8940
```

설치 모드는 기존 모델의 `meta.filterIds`를 병합하며 같은 Function을 쓰는 모델은 Valves를 공유한다. 수동 설치는 관리 화면의 Functions에서 내보낸 Python 소스를 붙여 넣어 ID `agent_office_filter`로 저장·활성화한 뒤, Valves에 `valves.json` 값을 입력하고 Workspace 모델 편집 화면에서 필터를 선택한다. 전역 적용은 끈다.

## 어느 훅에서 무엇을 볼 수 있는가

0.13.4에서 저장한 채팅의 응답 한 건을 기준으로 한다. 세 도구를 실행하는 코드는 다르지만 모델에 넘기는 호출·결과 형식이 공통이다. 아래의 시작 시각은 필터가 **호출 제안을 관찰한 시각**이다. 승인 대기, 병렬 호출, 긴 실행의 경우 실제 서버 실행 시각과 다르다.

| 호출 모드와 도구 | inlet | stream | request | outlet |
| --- | --- | --- | --- | --- |
| Native · Workspace Python | 턴 시작 | 호출 이름·ID·인자 조각 | 다음 모델 요청의 assistant 호출 + tool 결과 | 현재 응답의 구조화된 호출·결과 |
| Native · OpenAPI | 턴 시작 | 동일 | 동일, 결과는 Open WebUI가 변환한 텍스트 | 동일 |
| Native · HTTP MCP | 턴 시작 | 서버 접두사가 붙은 호출 이름·ID·인자 조각 | 동일, MCP 텍스트 결과 | 동일 |
| Legacy · Workspace Python | 실행 전 턴 시작 | 실험에서 도구 정보 없음 | 선택·실행 후 첫 요청의 `metadata.sources` | 현재 응답의 도구 출처 |
| Legacy · OpenAPI | 동일 | 동일 | 도구 출처의 이름·매개변수·문서 | 동일 |
| Legacy · HTTP MCP | 동일 | 동일 | 도구 출처의 이름·매개변수·문서 | 동일 |

- **Native.** 앱은 호출 ID로 다음 요청의 결과를 묶고 성공·오류, 텍스트 크기와 선택한 미리보기를 전송한다. OpenAPI HTTP 200 오류 객체와 MCP의 `isError=true`도 실패로 관찰했다. 비정형 평문 오류는 성공 응답과 구별하기 어렵다. 다음 요청이 없더라도 outlet에 `function_call`과 `function_call_output`이 있으면 그곳에서 복구한다. 저장된 호출에는 `started_at`, `ended_at`, `duration`이 있기도 한다. 응답에 따라 이 값은 끝에서야 보인다. 필터는 대기와 서버 실행을 구분할 수 없는 구간에 처리 시간을 부여하지 않는다.
- **Legacy.** 서버 내부의 도구 선택기가 먼저 실행된다. `tool_result: true`로 표시된 출처만 읽는다. 출처가 생겼을 때 시작과 종료를 연달아 전송한다. 빈 결과여서 출처가 생기지 않았거나 호출 전 연결에 실패하면 이름·종료 상태를 모를 수 있다. `__event_emitter__`는 UI로 보내는 함수다. 다른 도구가 보내는 status의 구독 인터페이스는 제공하지 않는다.
- **버전과 경로.** 실험한 0.13.4에서 모드 생략 시 서버 기본값은 native이고, `legacy`가 과거 UI의 Default 방식에 해당한다. 회사 배포의 실제 버전과 모델 설정을 확인한다. 0.6.43에는 같은 `request` 훅이 없다. 필터는 다음 응답의 첫 스트림 프레임에 함께 온 `__body__.messages` 또는 표시된 출처가 있을 때 이를 사용한다. 구조화된 결과가 끝까지 오지 않는 호출은 성공으로 추정하지 않는다. 스트리밍을 끈 요청, 브라우저 직접 실행, API 전용 호출 및 다른 버전은 별도로 확인한다. [0.13.4 미들웨어](https://github.com/open-webui/open-webui/blob/v0.13.4/backend/open_webui/utils/middleware.py) · [0.6.43 미들웨어](https://github.com/open-webui/open-webui/blob/v0.6.43/backend/open_webui/utils/middleware.py) · [로컬 혼합 도구 실험](specs/company-integration-kit/experiment.md)

## 도구 이름 매핑과 선택 계측

`TOOL_KIND_MAP`은 JSON 배열을 담는 **문자열 Valve**다. 아래 배열을 Valves 입력란에 붙인다. 위부터 대소문자 구분 없이 처음 일치한 규칙을 쓴다. 기본 문법은 glob이고 `re:` 뒤는 Python 정규식 검색이다. 서버 또는 Workspace 툴킷 ID를 식별할 수 있으면 `서버ID:함수명`도 매칭한다. 긴 MCP 이름이 Open WebUI에서 잘린 경우에는 모델에 노출된 이름을 사용한다.

```json
[
  {"pattern":"corp_ch:*","tool_kind":"sql","label":"ClickHouse 조회"},
  {"pattern":"re:^(md_|om:find_)","tool_kind":"catalog","label":"테이블 카탈로그"},
  {"pattern":"*lookup_term*","tool_kind":"glossary","label":"사내 용어 확인"},
  {"pattern":"kb:*","tool_kind":"rag","label":"사내 문서 검색"},
  {"pattern":"*part_tree*","tool_kind":"structure","label":"제품 구성 조회"}
]
```

기본 분류는 catalog/metadata, glossary/term, rag/doc/knowledge, bom/structure/product, sql/clickhouse/query 순의 이름 단서를 사용한다. 예제 이름은 가상이다. 인식되지 않는 이름은 일반 도구로 남는다. `spc` 같은 회사 분류를 명시한 규칙은 도구 이름과 공개 레이블을 보내고 v1 `tool_kind`를 생략한다. 매니페스트의 `stations[].tool_name_patterns`에 모델의 실제 호출 이름을 등록해 전용 소품과 담당자를 지정한다. [SPC 도구 추가 예제](ADD_A_TOOL.md) SQL용 FOUP는 매니페스트에 있는 테이블만 개별 캐리어에 대응하며 그 외에는 공용 캐리어를 쓴다.

- **Workspace Python.** `office.py` 블록을 도구 파일에 복사하고 `office_step` 또는 `@office_tool`을 쓴다. `__metadata__`의 채팅·응답 ID를 공유한다.
- **OpenAPI / MCP.** 선택한 API 경로에 FastAPI 미들웨어를 붙이거나 Python FastMCP 도구에 데코레이터를 붙인다. 두 헤더 `X-OpenWebUI-Chat-Id`, `X-OpenWebUI-Message-Id`가 필요하다. 0.13.4에서는 해당 연결의 커스텀 헤더 값으로 각각 `{{CHAT_ID}}`, `{{MESSAGE_ID}}`를 지정할 수 있다. 전역 `ENABLE_FORWARD_USER_INFO_HEADERS=true`를 사용하면 사용자 정보도 함께 전달된다.
- **중복 방지.** 직접 이벤트를 보내는 회사 도구는 `RICH_TOOL_PATTERNS`에 이름을 등록한다(예: `["corp_ch:count_rows"]`). 실행 서버가 제공자의 도구 호출 ID를 받지 않으므로 이름·시각만으로 같은 호출을 추정하면 병렬 호출이나 재시도를 잃을 수 있다. 기존 데모 Toolkit은 소유 ID로 자동 판별한다. [복사할 코드와 전체 예제](../../openwebui/instrumentation/README.md)

## 연결 확인과 장애 진단

아래는 가상 확인 데이터다. `OFFICE`는 확인하는 머신에서 도달할 수 있는 기준 주소로 지정한다. Open WebUI 서버에서 POST를 확인하고, 브라우저 네트워크에서 GET을 확인한다.

```bash
OFFICE=http://office.internal:8940
curl -fsS "$OFFICE/healthz"
curl -fsS -X POST "$OFFICE/events" -H 'Content-Type: application/json' --data \
  '{"schema_version":1,"event_id":"office-install-check","session_id":"install-check","run_id":"LOT-CHECK","agent_id":"company-check","step_id":"turn","step_type":"turn","status":"succeeded","label":"설치 점검","occurred_at":"2026-01-01T00:00:00Z"}'
curl -fsS -o /dev/null -w '%{http_code}\n' "$OFFICE/"
curl -NsS --max-time 3 "$OFFICE/stream"
```

수집기는 같은 `event_id`를 한 번만 처리한다. 마지막 명령에서 `snapshot`을 받은 뒤 제한 시간으로 종료되는 것은 정상이다.

| 증상 | 확인할 곳 |
| --- | --- |
| 채팅은 되는데 LOT가 없음 | 필터 활성화와 모델 연결, Open WebUI에서 본 수집기 URL, 방화벽, `ENABLE_OFFICE_EVENTS`. 다중 워커에서는 각 노드의 모델 캐시를 확인한다. |
| LOT는 있으나 완료 뒤에만 도구가 보임 | legacy 모드인지, native 구조화 결과가 어느 훅에 도달했는지 확인한다. 실제 시작 시각이 필요하면 해당 도구만 직접 계측한다. |
| 한 도구가 두 번 보이거나 사라짐 | `RICH_TOOL_PATTERNS`와 실제로 이벤트를 보내는 도구가 일치하는지, 별도 서버에서 두 헤더가 치환되었는지 확인한다. |
| 화면은 뜨는데 갱신되지 않음 | 브라우저에서 같은 origin의 `/stream` 응답과 프록시 SSE 버퍼링·타임아웃을 확인한다. 단일 수집기 프로세스를 사용한다. |
| 도구가 다른 담당자에게 배정됨 | 모델에 실제 노출된 이름을 확인하고 필터의 `TOOL_KIND_MAP` 및 매니페스트의 `stations[].tool_name_patterns`를 확인한다. |

## 데이터 공개 범위

- 필터는 채팅·응답 기반 식별자, 호출 이름·ID, 상태, 관찰 시각, 공개 라벨, 인자 **키 이름**(최대 6개), 반환 텍스트 문자 수를 전송한다. 원래 질문·추론·답변 전체를 보내지 않는다. 기존 이상감지 답변에서 정해진 판정 양식을 쓰면 의심 공정과 공개 근거 요약도 전송한다.
- `INCLUDE_RESULT_PREVIEW=false`와 `INCLUDE_SQL_TEXT=false`가 기본이다. 전자를 켜면 텍스트 선두 최대 120자를, 후자를 켜면 SQL 종류의 `sql/query/statement` 인자에서 정리한 SQL 최대 250자를 보낸다. SQL에서 작은따옴표 문자열과 주석을 제거하고 흔한 인증 필드·토큰을 가린다. 테이블명·열명·숫자·사내 문구도 민감할 수 있으므로 공개 가능 범위를 확인하고 옵션을 켠다. 이 Valves는 Filter가 만드는 이벤트에 적용된다. 별도 발행 코드가 보내는 데이터는 그 코드에서 관리한다.
- 수집기는 인증 없이 메모리에 저장하며, 화면과 SSE에 접근하는 브라우저는 수집기의 다른 LOT도 볼 수 있다. 사내 인증 프록시와 접근 제어를 사용하고, 쓰기 경로는 허용한 송신 서버에만 연다. CORS는 접근 인증을 제공하지 않는다. 데이터 접근 범위가 다른 조직은 수집기를 분리한다. 재시작하면 상태가 사라진다.
- 큐는 최대 256건이며 수집기 장애나 포화 시 이벤트가 빠질 수 있다. 호출 ID는 응답별로 중복 제거한다. 기존 LOT 규약은 메시지 ID 앞 8자리를 쓰므로 장기·대규모 운용에서는 서로 다른 메시지 간 충돌 가능성이 있다.
