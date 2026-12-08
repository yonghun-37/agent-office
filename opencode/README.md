# opencode 연동

opencode에서 질문 하나를 보내면 같은 Agent Office에 LOT 하나가 열린다. 파일 탐색, 셸, 원격 MCP 호출과 하위 에이전트가 실행한 도구를 원래 질문에서 볼 수 있다. 출처 배지는 `opencode`이고, 답변이 끝나면 7단계 **보고 완료**가 표시된다.

## 설치

Linux에서 **OpenCode 2.3.2** (`@opencode/cli`)의 CLI와 질문 서버를 검증했다. 2.3.0과 2.3.1은 호환을 예상하며 별도로 실측하지 않았다. 터미널과 질문 서버가 서로 다른 호스트에 있으면 양쪽에서 `opencode --version`을 확인한다. [마이그레이션 가이드](https://opencode.ai/docs/migrate-v1/) · [2.3.2 검증 기록](../research/AH.result.md)

데모용 CLI와 개발용 타입을 저장소 안에 설치한다. 회사에 같은 버전의 CLI가 이미 있으면 플러그인만 설치할 수 있다.

```bash
npm install --prefix poc/.tools/opencode-v2 --save-exact @opencode/cli@2.3.2 @opencode/plugin@2.3.2 @opencode/sdk@2.3.2
poc/.tools/opencode-v2/node_modules/.bin/opencode --version
```

저장소 루트에서 적용 범위 하나를 골라 복사한다. 프로젝트 설치 예제의 경로는 실제 opencode 작업 프로젝트로 바꾼다.

```bash
project_dir=/path/to/company-project
mkdir -p "$project_dir/.opencode/plugins"
cp opencode/agent-office.ts "$project_dir/.opencode/plugins/"
```

모든 프로젝트에 적용할 때는 사용자 설정 디렉터리를 사용한다.

```bash
plugin_dir="${XDG_CONFIG_HOME:-$HOME/.config}/opencode/plugins"
mkdir -p "$plugin_dir"
cp opencode/agent-office.ts "$plugin_dir/"
```

V2 서버가 `plugins/` 안의 로컬 TypeScript 파일을 자동 등록한다. 이 설치 방식에는 JSON 등록이 필요 없다. `plugins` 배열로 명시적으로 등록하려면 엔트리 파일을 `index.ts`로 둔 **디렉터리**를 지정한다. 한 설치 방식만 선택한다. 원격 서버를 쓰면 서버 프로세스 쪽에 파일과 환경 변수를 적용하고 재시작한다. [공식 플러그인 설치](https://opencode.ai/docs/plugins/)

**V1 기존 사용자**는 1.19.6용 [타임라인 플러그인](v1/agent-office.ts)을 같은 자동 탐색 경로에 복사한다. V1 가드와 회귀 테스트도 `opencode/v1/`에 있다. 현재 수집기의 `/ask`, 배포용 에이전트와 데모는 V2 전용이다. 기존 V1 질문 서버를 유지하는 배포는 V1 수집기·설정과 함께 사용한다. [V1 실측](../research/AF.result.md)

## 환경 변수

opencode를 시작할 셸이나 서비스에 설정한다. 참 값은 대소문자 구분 없이 `true`, `1`, `yes`, `on`이다.

| 이름 | 기본값 | 용도 |
|---|---|---|
| `AGENT_OFFICE_COLLECTOR_URL` | `http://127.0.0.1:8790` | opencode에서 도달할 수 있는 수집기 기준 주소. 플러그인이 끝에 `/events`를 붙인다. |
| `AGENT_OFFICE_ENABLED` | `true` | `false`로 설정하고 재시작하면 송신을 끈다. |
| `AGENT_OFFICE_TOOL_KIND_MAP` | `[]` | Open WebUI 필터와 같은 순서의 JSON 규칙 배열. 첫 일치 규칙을 사용한다. |
| `AGENT_OFFICE_SHARE_LABELS` | `true` | `0`으로 끄면 에이전트가 쓴 설명·할 일 제목·파일 도구 제목을 생략한다. 팀 대화에는 도구별 기본 문구나 회사 표시명을 쓴다. |
| `AGENT_OFFICE_AGENT_LABEL` | `사용자 질문 분석` | 질문 원문 자리에 쓸 공개 표시명. 출처 식별자는 항상 `opencode`다. |

### 수집기에 전송되는 정보

| 정보 | 기본값 | `SHARE_LABELS=0` |
|---|---|---|
| 실행·세션·단계·도구 호출 ID, 상위 단계 ID, 시각·상태, 출처, 도구 전체 이름·분류, 설정한 공개 표시명 | 전송 | 전송 |
| 구성된 MCP 서버 이름, 위임한 에이전트 유형, 할 일 전체·완료 개수 | 해당 호출에서 전송 | 동일 |
| 상위 인자 **키** 최대 6개, 결과 또는 오류 **텍스트 길이** | 전송 | 전송 |
| 모델이 작성한 위임의 `description`과 `todowrite`의 앞 6개 항목 제목 | 허용한 제목만 전송 | 생략 |
| 내장 `read`·`edit`·`write`·`glob`의 파일 표시명 | 성공한 호출에서만 `input.path`의 프로젝트 내부 경로를 상대 경로로 표시 | 생략 |
| 사용자 질문·위임 프롬프트·조사원 보고 본문, 답변·추론, 파일 본문, 셸 명령, SQL, 검색 패턴, 도구 출력·오류 본문, 기타 도구가 반환한 제목 | 생략 | 생략 |

에이전트가 쓴 제목은 제어 문자와 중복 공백을 정리하고 최대 80자로 줄인다. 플러그인은 명령·쿼리·자격 증명 형태를 걸러내고, 관찰한 질문이나 위임 프롬프트와 표시 문구가 일치하면 해당 제목을 생략한다. 에이전트가 새로 쓴 자연어 설명에는 프로젝트명이나 업무 정보가 들어갈 수 있다. `AGENT_OFFICE_SHARE_LABELS=0`은 이 설명과 상대 경로도 함께 숨긴다. 예전 opencode 옵션 `AGENT_OFFICE_INCLUDE_SQL_TEXT`와 `AGENT_OFFICE_INCLUDE_RESULT_PREVIEW`는 값을 지정해도 효과가 없다.

### MCP와 하위 에이전트

플러그인은 opencode에 등록된 MCP 서버 목록에서 호출 이름 앞부분과 일치하는 가장 긴 서버 이름을 찾는다. 예를 들어 `warehouse`와 `warehouse_eu.v2`가 함께 있으면 `warehouse_eu_v2_lookup`은 두 번째 서버로 표시한다. 서버 내부의 밑줄도 유지한다. 회사별 캐릭터·스테이션·동작은 매니페스트의 `mcp_servers`에서, 하위 에이전트 유형별 담당자는 `subagents`에서 설정한다. [매니페스트](../poc/web/public/manifest.json)

각 하위 세션의 도구에는 자신을 생성한 `subagent`의 단계 ID가 붙는다. 하위 에이전트가 다시 위임하면 그 위임 단계에 연결한다. 병렬 호출도 같은 LOT 안에서 각각의 담당자에게 연결된다. 2.3에서는 위임이 즉시 반환된다. 담당자 배정은 시작 시 표시하고 조사원 보고는 부모 받은편지함에 실제 종료 알림이 도착할 때 표시한다. 진행 중인 위임이 있으면 부모의 실행 종료만으로 LOT를 닫지 않는다. 프로세스 강제 종료나 이벤트 유실 시 보고가 누락될 수 있다. 할 일 도구를 쓰려면 서버 설정에 `"experimental": {"todo": true}`를 넣는다. [2.3.0 릴리스](https://opencode.ai/changelog/v2.3.0)

아래 예제는 MCP 서버 `warehouse`의 `lookup` 호출을 데이터 카탈로그로 보낸다. 규칙은 대소문자를 무시하고 호출 이름 또는 구성된 MCP 별칭 `서버:도구`와 비교한다. 셸 글로브와 `re:` 정규식을 지원한다. 회사 전용 분류를 쓰면 공개 이름과 레이블을 보내고, 매니페스트에서 `tool_name_patterns`로 분기한다. [스테이션 추가 방법](../poc/docs/ADD_A_TOOL.md)

```bash
export AGENT_OFFICE_COLLECTOR_URL=https://office.example.internal
export AGENT_OFFICE_TOOL_KIND_MAP='[{"pattern":"warehouse:lookup","tool_kind":"catalog","label":"사내 자료 조회"}]'
```

## 확인과 제거

1. opencode 실행 환경에서 `curl -fsS "${AGENT_OFFICE_COLLECTOR_URL:-http://127.0.0.1:8790}/healthz"`를 실행한다. 브라우저에서 같은 수집기의 화면을 연다.
2. 대상 프로젝트에 들어가 `opencode run 'glob으로 이 프로젝트의 파일 목록을 확인해 줘'`를 실행한다. 회사 모델을 평소와 같이 선택한다.
3. 화면의 **opencode** 배지, 도구의 시작·완료, **보고 완료**를 확인한다. 수집기의 `/debug/runs`에서 실행별 도구 이벤트 수와 수신 간격도 확인할 수 있다.
4. 제거할 때는 설치한 디렉터리에서 `agent-office.ts`만 삭제하고 opencode를 다시 시작한다. 이 연동 전용으로 추가한 환경 변수도 정리한다.

전송은 메모리 큐에 최대 128건을 대기시킨 뒤 순서대로 처리한다. 요청당 제한은 750ms이고 종료 시에는 최대 800ms 동안 남은 전송을 기다린다. 수집기 장애, 큐 포화, 프로세스 강제 종료 시 일부 단계가 누락될 수 있다. 설치 파일의 단위 테스트는 저장소에서 `npm --prefix opencode test`로 실행한다(Node 22.12 이상).

## 로컬 데모

PoC 가상 환경, 저장소의 opencode 바이너리와 웹 빌드를 준비한다. 저장소 루트에서 Hive 키 파일 경로를 지정해 데모를 시작한 뒤 질문 기능을 켠 수집기를 실행한다.

```bash
HIVE_KEY_FILE=/path/to/hive.key scripts/run-ask-demo.sh
AGENT_OFFICE_ASK_DEMO=1 scripts/run-live.sh
```

`http://127.0.0.1:8790`의 팀 대화에서 질문 토큰을 입력한다. 운영자는 `~/.local/share/agent-office/ask-v2/ask.token`에 보관된 토큰을 질문자에게 전달한다. 예를 들어 “2026-12-08 후공정 최종 검사 수율은 기준을 충족했나요?”라고 질문하면 합성 표와 한국어 기준 문서로 조사한다. Hive가 답변을 생성하며 키는 opencode의 파일 참조로 전달된다.

기본 포트는 opencode 8882, MCP 8883이다. 별도 실행은 `ASK_DEMO_OPENCODE_PORT`, `ASK_DEMO_MCP_PORT`, `ASK_DEMO_COLLECTOR_URL`, `ASK_DEMO_HOME`으로 지정한다. 수집기에도 같은 `ASK_DEMO_HOME`을 전달하고 해당 포트를 `scripts/run-live.sh`의 인자로 지정한다. 도구의 기본 지연은 호출당 2~6초이며, `MCP_DEMO_LATENCY=0`처럼 초 단위의 고정 지연을 설정할 수 있다.

로그는 `~/.local/state/agent-office/`에 쌓인다. `ASK_DEMO_HOME`을 지정한 실행은 그 디렉터리의 `logs/`에 기록한다. `scripts/run-ask-demo.sh stop`을 실행하면 이 데모의 MCP와 opencode를 종료한다. 별도 실행을 종료할 때는 같은 `ASK_DEMO_HOME`을 지정한다.
