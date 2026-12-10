# opencode 연동

opencode에서 질문 하나를 보내면 같은 Agent Office에 LOT 하나가 열린다. 파일 탐색, 셸, 원격 MCP 호출과 하위 에이전트가 실행한 도구를 원래 질문에서 볼 수 있다. 출처 배지는 `opencode`이고, 답변이 끝나면 7단계 **보고 완료**가 표시된다.

## 설치

Linux에서 **OpenCode 2.3.2** (`@opencode/cli`)의 CLI와 질문 서버를 검증했다. 2.3.0과 2.3.1은 호환을 예상하며 별도로 실측하지 않았다. 터미널과 질문 서버가 서로 다른 호스트에 있으면 양쪽에서 `opencode --version`을 확인한다. [마이그레이션 가이드](https://opencode.ai/docs/migrate-v1/)

질문 서버에는 저장소에 설치한 CLI를 사용한다. 이미 준비한 실행 파일은 `AGENT_OFFICE_OPENCODE_BIN`으로 지정할 수 있다.

```bash
npm install --cache "$PWD/.agent-office/cache/npm" --prefix poc/.tools/opencode-v2 --save-exact @opencode/cli@2.3.2 @opencode/plugin@2.3.2 @opencode/sdk@2.3.2
scripts/run-opencode.sh check
```

### 모델과 도구 설정

첫 `check` 또는 `serve`에서 [팀 예제](team.example.json)를 `.agent-office/team.json`으로 복사한다. 이 파일이 팀을 편집하는 곳이다. `scripts/run-opencode.sh check`는 각 에이전트의 모델 별칭, 실제 ID, 도구와 위임 대상을 출력한다. 키 파일이나 MCP 연결 없이 실행할 수 있다. [팀 설정 스키마](team.schema.json)

| 바꿀 항목 | 설정 방법 |
| --- | --- |
| 질문을 받을 리더 | `default_agent`에 `role: "leader"`인 팀원 이름을 적는다. |
| 팀원의 모델 | `models`에 별칭과 `공급자/모델ID`를 연결한 뒤 `agents.<이름>.model`에 별칭을 적는다. |
| 도구와 위임 | `tools`에 내장 조회 도구나 등록된 MCP의 전체 도구명을 적는다. `plant_catalog_*`는 해당 접두사의 도구를 허용한다. `delegates_to`에는 위임할 조사원의 이름을 적는다. |
| 새 팀원 | `agents`에 이름, 역할, 모델 별칭, 도구 목록을 추가한다. 필요하면 저장소 기준 Markdown 경로를 `prompt`로 지정한다. |
| 공급자와 인증 | `providers`의 `package`는 v2 공급자 패키지다. API 키와 인증 헤더에 `{env:변수명}` 또는 `{file:/절대/경로}`를 쓴다. 예제와 데모 팀은 OpenAI 호환 공급자 `llm` 하나를 쓰고, 주소·키·모델 ID를 저장소 `.env`의 `OFFICE_LLM_BASE_URL`, `OFFICE_LLM_API_KEY`, `OFFICE_LLM_MODEL`, `OFFICE_LLM_MODEL_FAST`에서 읽는다. 모델 ID 안의 `{env:...}`는 설정 생성 시 해석한다. 예제의 `OFFICE_CATALOG_MCP_URL`, `OFFICE_CLICKHOUSE_MCP_URL` 및 각 `*_READ_TOKEN`은 서버를 실행할 환경에 지정한다. |

생성기는 모든 도구를 기본 거부하고 비밀 경로 읽기 거부 규칙을 마지막에 적용한다. 쓰기·실행·미등록 도구를 선언하려면 해당 팀원에 `"allow_write": true`가 필요하다. 질문 서버에서는 가드가 이 도구들의 실행을 계속 거부한다. MCP 서버에는 읽기 전용 권한을 부여한다.

```bash
AGENT_OFFICE_PROJECT_DIR=/path/to/approved-data scripts/run-opencode.sh serve
scripts/run-live.sh 8790
```

런처는 팀 설정에서 `.agent-office/opencode/`의 설정·에이전트·플러그인과 공개 명단을 생성한다. 기본 작업 디렉터리는 합성 자료만 있는 `opencode/demo/project`다. 서버의 HOME과 XDG 디렉터리, 캐시, 로그, 인증 파일은 모두 `.agent-office/`에 둔다. 전역 opencode 설정을 읽거나 수정할 필요가 없다. 설정을 바꾸면 `scripts/run-opencode.sh stop` 후 `serve`로 다시 생성한다. 서버의 기본 포트는 4096이며 `AGENT_OFFICE_OPENCODE_PORT`로 변경한다. 로컬 수집기 런처가 같은 디렉터리의 URL과 인증 파일을 읽어 연결한다. Linux의 OpenCode 2.3.2는 시스템 경로 `/etc/opencode`도 자동으로 읽는다. 해당 경로가 있으면 런처가 경고를 출력한다(수정하지는 않는다).

수집기 `GET /team`에는 이름·역할·모델 별칭과 ID·도구·위임 대상이 담긴다. 웹에서 팀원을 선택하거나 가리키면 모델과 허용 도구를 볼 수 있다. [회사 운영 안내](../poc/docs/COMPANY_GUIDE.md#직접-질문)

**V1 기존 사용자**는 1.19.6용 [타임라인 플러그인](v1/agent-office.ts)을 같은 자동 탐색 경로에 복사한다. V1 가드와 회귀 테스트도 `opencode/v1/`에 있다. 현재 수집기의 `/ask`, 배포용 에이전트와 데모는 V2 전용이다. 기존 V1 질문 서버를 유지하는 배포는 V1 수집기·설정과 함께 사용한다.

## 환경 변수

opencode를 시작할 셸이나 서비스에 설정한다. 참 값은 대소문자 구분 없이 `true`, `1`, `yes`, `on`이다.

| 이름 | 기본값 | 용도 |
|---|---|---|
| `AGENT_OFFICE_COLLECTOR_URL` | `http://127.0.0.1:8790` | opencode에서 도달할 수 있는 수집기 기준 주소. 플러그인이 끝에 `/events`를 붙인다. |
| `AGENT_OFFICE_ENABLED` | `true` | `false`로 설정하고 재시작하면 송신을 끈다. |
| `AGENT_OFFICE_TOOL_KIND_MAP` | `[]` | Open WebUI 필터와 같은 순서의 JSON 규칙 배열. 첫 일치 규칙을 사용한다. |
| `AGENT_OFFICE_SHARE_LABELS` | `true` | `0`으로 끄면 에이전트의 발언·설명·할 일 제목·파일 도구 제목을 생략한다. 팀 대화에는 도구별 기본 문구나 회사 표시명을 쓴다. |
| `AGENT_OFFICE_SHARE_SPEECH` | `true` | 리더의 중간 발언·최종 답변과 조사원의 보고를 팀 대화에 공유한다. `0`이면 기존 작업 문구를 표시한다. `AGENT_OFFICE_SHARE_LABELS=0`이면 이 설정과 관계없이 발언 공유를 끈다. |
| `AGENT_OFFICE_SHARE_THINKING` | `false` | 발언 공유가 켜져 있고 공급자가 명시적인 추론 요약을 제공할 때만 그 요약을 최대 200자까지 공유한다. |
| `AGENT_OFFICE_SHARE_QUESTION` | `true` | 사용자 질문 원문(최대 280자)을 팀 대화에 그대로 표시한다. `0`으로 끄면 `AGENT_OFFICE_AGENT_LABEL` 표시명만 보낸다. |
| `AGENT_OFFICE_AGENT_LABEL` | `사용자 질문 분석` | 질문 공유를 끈 경우 질문 원문 자리에 쓸 공개 표시명. 출처 식별자는 항상 `opencode`다. |

### 수집기에 전송되는 정보

| 정보 | 기본값 | `SHARE_LABELS=0` |
|---|---|---|
| 실행·세션·단계·도구 호출 ID, 상위 단계 ID, 시각·상태, 출처, 도구 전체 이름·분류, 설정한 공개 표시명 | 전송 | 전송 |
| 구성된 MCP 서버 이름, 위임한 에이전트 유형, 할 일 전체·완료 개수 | 해당 호출에서 전송 | 동일 |
| 상위 인자 **키** 최대 6개, 결과 또는 오류 **텍스트 길이** | 전송 | 전송 |
| 모델이 작성한 위임의 `description`과 `todowrite`의 앞 6개 항목 제목 | 허용한 제목만 전송 | 생략 |
| 내장 `read`·`edit`·`write`·`glob`의 파일 표시명 | 성공한 호출에서만 `input.path`의 프로젝트 내부 경로를 상대 경로로 표시 | 생략 |
| 사용자 질문 (최대 280자) | `SHARE_QUESTION`에 따라 전송 | 동일 |
| 모델의 대화 본문 (리더 발언·답변, 조사원 보고) | 전송 | 생략 |
| 공급자가 별도로 제공하는 추론 요약 | `SHARE_THINKING=1`일 때만 전송 | 생략 |
| 위임 프롬프트, 추론 원문, 파일 본문, 셸 명령, SQL, 검색 패턴, 도구 출력·오류 본문, 기타 도구가 반환한 제목 | 직접 전송하지 않음 | 동일 |

모델이 대화에서 인용한 질문, 문서 또는 도구 결과도 발언 본문의 일부로 모든 시청자에게 보인다. 플러그인은 제어 문자를 정리하고 Markdown과 줄바꿈을 보존한다. 중간 발언과 조사원 보고는 말줄임표를 포함해 1,500자까지 전송한다. 리더의 긴 최종 답변은 이벤트당 1,500자씩 나눠 보내 화면에서 이어 붙인다. 작성 중에는 같은 단계의 누적 본문을 약 1.5초 간격으로 갱신한다. 도구 없이 끝난 인사에는 질문과 리더의 실제 답변이 표시된다. 질문한 탭은 기존 `POST /ask` 응답으로도 최종 답변 전문을 받는다.

에이전트가 쓴 제목은 제어 문자와 중복 공백을 정리하고 최대 80자로 줄인다. 플러그인은 명령·쿼리·자격 증명 형태를 걸러내고, 관찰한 질문이나 위임 프롬프트와 표시 문구가 일치하면 해당 제목을 생략한다. 에이전트가 새로 쓴 자연어 설명에는 프로젝트명이나 업무 정보가 들어갈 수 있다. `AGENT_OFFICE_SHARE_LABELS=0`은 이 설명과 상대 경로도 함께 숨긴다. 예전 opencode 옵션 `AGENT_OFFICE_INCLUDE_SQL_TEXT`와 `AGENT_OFFICE_INCLUDE_RESULT_PREVIEW`는 값을 지정해도 효과가 없다.

### MCP와 하위 에이전트

플러그인은 opencode에 등록된 MCP 서버 목록에서 호출 이름 앞부분과 일치하는 가장 긴 서버 이름을 찾는다. 예를 들어 `warehouse`와 `warehouse_eu.v2`가 함께 있으면 `warehouse_eu_v2_lookup`은 두 번째 서버로 표시한다. 서버 내부의 밑줄도 유지한다. 회사별 캐릭터·스테이션·동작은 매니페스트의 `mcp_servers`에서, 하위 에이전트 유형별 담당자는 `subagents`에서 설정한다. [매니페스트](../poc/web/public/manifest.json)

각 하위 세션의 도구에는 자신을 생성한 `subagent`의 단계 ID가 붙는다. 하위 에이전트가 다시 위임하면 그 위임 단계에 연결한다. 병렬 호출도 같은 LOT 안에서 각각의 담당자에게 연결된다. 2.3에서는 위임이 즉시 반환된다. 위임이 시작되면 담당자를 배정한다. 발언 공유가 켜져 있으면 조사원이 마지막 메시지를 마칠 때 그 본문을 보고로 표시한다. 위임 단계 자체는 부모 받은편지함에 종료 알림이 도착할 때 완료된다. 진행 중인 위임이 있으면 부모의 실행 종료만으로 LOT를 닫지 않는다. 프로세스 강제 종료나 이벤트 유실 시 보고가 누락될 수 있다. 할 일 도구를 쓰려면 서버 설정에 `"experimental": {"todo": true}`를 넣는다. [2.3.0 릴리스](https://opencode.ai/changelog/v2.3.0)

아래 예제는 MCP 서버 `warehouse`의 `lookup` 호출을 데이터 카탈로그로 보낸다. 규칙은 대소문자를 무시하고 호출 이름 또는 구성된 MCP 별칭 `서버:도구`와 비교한다. 셸 글로브와 `re:` 정규식을 지원한다. 회사 전용 분류를 쓰면 공개 이름과 레이블을 보내고, 매니페스트에서 `tool_name_patterns`로 분기한다. [스테이션 추가 방법](../poc/docs/ADD_A_TOOL.md)

```bash
export AGENT_OFFICE_COLLECTOR_URL=https://office.example.internal
export AGENT_OFFICE_TOOL_KIND_MAP='[{"pattern":"warehouse:lookup","tool_kind":"catalog","label":"사내 자료 조회"}]'
```

### 도구별 화면 활동

수집기는 처음 시작할 때 저장소의 `.agent-office/activity-map.json`을 예제에서 생성한다. 다른 파일을 쓰려면 수집기 환경에 `AGENT_OFFICE_ACTIVITY_MAP=/절대/경로/activity-map.json`을 지정한다. [전체 예제](activity-map.example.json)

```json
{
  "rules": [
    {"match": "plant_catalog:search", "activity": "catalog"},
    {"match": "plant_clickhouse:*", "activity": "terminal"},
    {"match": "plant_docs:*", "activity": "library", "label": "작업 지침 검토"},
    {"match": "*:*query*", "activity": "terminal", "motions": {"working": "typing_fast"}},
    {"match": "read", "activity": "other"},
    {"match": "corp_search_manual", "activity": "library"}
  ]
}
```

`match`는 대소문자를 구분하고 `*`는 임의 길이의 문자열에 대응한다. 위에서 처음 일치한 규칙을 쓰므로 세부 도구를 서버 전체 규칙보다 위에 둔다. 예를 들어 이벤트의 서버가 `plant_docs`, 도구가 `plant_docs_doc_search`이면 키는 `plant_docs:doc_search`다. 내장 도구와 서버 정보가 없는 Open WebUI 호출에는 공개된 `tool_name`을 그대로 쓴다. 예를 들어 `keyword:outlier`는 도구 이름이나 검색된 설명에 outlier가 있는지 대소문자를 구분하지 않고 검사한다. 미매핑 도구는 `other`(책상 작업)를 수행한다. 위임·인계는 전용 절차를 따른다.

`activity`에는 아래 ID를 쓴다.

| 사무실 활동 | 팹 활동 |
| --- | --- |
| 용어 확인 `glossary` | 데이터 조회 `terminal` |
| 자료 조사 `catalog` | 검증 `validation` |
| 문서 검토 `library` | 분포 분석 `histogram` |
| 구조 분석 `structure` | 이상 탐지 `anomaly` |
| 책상 작업 `other` | |

`motions`로 작업·성공·오류 동작(`working`, `success`, `error`)을 개별 지정할 수 있다. **설정 → 도구 매핑**에서 규칙을 편집하고 미매핑 도구를 확인한다. 도구 실행 권한은 계속 팀 파일의 `tools`와 질문 서버 가드가 관리한다.

## 확인과 제거

아래는 기존 작업 프로젝트에서 타임라인만 관찰할 때의 절차다. 해당 프로젝트의 `.opencode/plugins/`에 `agent-office.ts`를 복사한 뒤 실행한다.

1. opencode 실행 환경에서 `curl -fsS "${AGENT_OFFICE_COLLECTOR_URL:-http://127.0.0.1:8790}/healthz"`를 실행한다. 브라우저에서 같은 수집기의 화면을 연다.
2. 대상 프로젝트에 들어가 `opencode run 'glob으로 이 프로젝트의 파일 목록을 확인해 줘'`를 실행한다. 회사 모델을 평소와 같이 선택한다.
3. 화면의 **opencode** 배지, 도구의 시작·완료, **보고 완료**를 확인한다. 수집기의 `/debug/runs`에서 실행별 도구 이벤트 수와 수신 간격도 확인할 수 있다.
4. 제거할 때는 설치한 디렉터리에서 `agent-office.ts`만 삭제하고 opencode를 다시 시작한다. 이 연동 전용으로 추가한 환경 변수도 정리한다.

전송은 메모리 큐에 최대 128건을 대기시킨 뒤 순서대로 처리한다. 요청당 제한은 750ms이고 종료 시에는 최대 800ms 동안 남은 전송을 기다린다. 수집기 장애, 큐 포화, 프로세스 강제 종료 시 일부 단계가 누락될 수 있다. 설치 파일의 단위 테스트는 저장소에서 `npm --prefix opencode test`로 실행한다(Node 22.12 이상).

## 로컬 데모

PoC 가상 환경과 웹 빌드를 준비한 뒤 저장소 루트에서 실행한다. 첫 명령은 [데모 팀](demo/team.demo.json)과 같은 생성기를 사용해 MCP 세 곳과 질문 서버를 기동한다.

```bash
scripts/run-ask-demo.sh   # .env의 OFFICE_LLM_* 사용
AGENT_OFFICE_ASK_DEMO=1 scripts/run-live.sh 8790
```

브라우저에서 `http://127.0.0.1:8790`을 열고 팀 대화에 질문을 보낸다. 토큰 없이 바로 질문할 수 있다. 토큰을 요구하려면 `AGENT_OFFICE_ASK_USE_TOKEN=1`로 수집기를 실행하고 `.agent-office/demo/ask.token` 값을 입력한다. 예를 들어 “2026-12-08 후공정 최종 검사 수율이 기준을 충족했나요? 조사원에게 기준 확인을 위임해 주세요.”라고 질문한다. 조회 데이터는 합성이며 모델 호출은 데모 팀에 지정한 Hive 키 파일 참조를 사용한다.

데모 수집기와 런처는 팀 스튜디오 설정도 같은 데모 디렉터리에 보관한다. 데모의 기본 포트는 opencode 8902, MCP 8903이다. `ASK_DEMO_OPENCODE_PORT`, `ASK_DEMO_MCP_PORT`, `ASK_DEMO_COLLECTOR_URL`로 변경할 수 있다. `MCP_DEMO_LATENCY=0`으로 모의 지연을 끈다. 로그와 세션 상태는 `.agent-office/demo/`에 있으며 `scripts/run-ask-demo.sh stop`으로 데모 서비스를 종료한다.

## 팀 스튜디오 설정

**설정 → 에이전트**에서 작성한 팀원은 `.agent-office/agents/<id>.md`에 저장한다. YAML 헤더는 역할·모델 별칭·도구·위임·배역을, 본문은 프롬프트를 담는다. `team.json`은 팀원 파일을 참조한다. 기존 인라인 정의도 생성기가 읽는다. 저장 전에 같은 생성기로 검증하며 변경한 팀·팀원 파일의 이전 내용은 `.bak`에 보관한다. 생성기는 본문의 `{{team}}`, `{{tools}}`, `{{activities}}`를 치환한다.

- **공급자·모델 / MCP 서버**에서 연결 정보와 허용 모델을 관리한다. UI에 입력한 인증값은 프로젝트의 `secrets.env`(0600)에 저장하고 팀 설정에는 환경 변수 참조를 사용한다. 기존 `OFFICE_LLM_*` 구성도 사용할 수 있다. 대체 모델은 첫 모델이 내용을 내기 전 공급자 가용성 오류가 발생한 경우 한 번 시도한다.
- **도구 매핑**은 위에서 처음 일치하는 규칙을 사용한다. **활동·장소**의 활동 ID를 대상으로 지정한다. 수집기는 opencode 2.3.2의 플러그인 RPC `POST /api/rpc/agent-office-tools/list`를 통해 현재 작업공간의 도구 ID·설명과 MCP 서버 이름을 조회한다. `GET /studio/tools`가 실행 서버에서 목록을 얻지 못하면 팀과 최근 이벤트로 구성한 목록임을 표시한다. 규칙·활동 변경은 수집기의 다음 화면 설정 갱신에 반영된다.
- **워크스페이스** 선택은 2.3.2의 `POST /api/session` 본문 `location.directory`로 전달한다. 디렉터리는 저장소와 관리자가 `AGENT_OFFICE_WORKSPACE_ROOTS`에 추가한 루트 아래에서 고른다.
- 팀 권한·연결 변경을 적용하려면 `scripts/run-opencode.sh restart`를 실행한다. 로컬 런처를 운영하는 수집기는 `AGENT_OFFICE_UI_APPLY=1`에서 UI 재시작을 지원한다. 읽기 전용 배포는 `AGENT_OFFICE_UI_EDIT=0`으로 실행한다.

꾸미기 편집기는 `GET /studio/activities`의 `activities` 배열을 읽고, 편집한 배열을 `PUT /studio/activities`에 `{"activities":[…]}`로 보낸다. 각 활동은 `id, label, chat_verb, zone, places`와 선택 필드 `motion, owner`를 갖는다. 장소 선택자는 배치 ID, `tag:이름`, `type:이름`을 사용한다. 한 활동의 담당자는 한 명이다. GET에서 받은 `revision`을 PUT에 포함하면 다른 편집기의 저장과 충돌할 때 409를 받는다.
