# opencode 연동

opencode에서 질문 하나를 보내면 같은 Agent Office에 LOT 하나가 열린다. 파일 탐색, 셸, 원격 MCP 호출과 하위 에이전트가 실행한 도구를 원래 질문에서 볼 수 있다. 출처 배지는 `opencode`이고, 답변이 끝나면 7단계 **보고 완료**가 표시된다.

## 설치

검증한 환경은 Linux의 `opencode-ai` **1.19.6**이다. 먼저 회사 환경에서 `opencode --version`을 확인한다. 이 파일은 V1 서버 플러그인이다. [공식 V1 플러그인 문서](https://opencode.ai/v1/docs/plugins/)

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

실행 중인 opencode를 다시 시작한다. 원격 서버에 `--attach`로 접속하는 구성에서는 서버 프로세스 쪽에 파일과 환경 변수를 적용한다. 프로젝트와 전역 양쪽에 설치하면 같은 훅이 두 번 등록될 수 있다.

**폐쇄망**에서는 이미 설치한 opencode에 `agent-office.ts` 한 파일만 반입한다. 플러그인 코드가 사용하는 런타임 기능은 내장 `node:crypto`, 전역 `fetch`, 타이머다. 개발용 타입 import는 실행 시 제거된다. 1.19.6에서 빈 npm 캐시와 연결할 수 없는 레지스트리로 복사 설치를 검증했다. opencode 자체는 설정 디렉터리에 SDK 설치를 시도할 수 있고, 회사의 모델 공급자·다른 플러그인·MCP는 각자의 연결과 의존성이 필요하다. [버전별 구현](https://github.com/anomalyco/opencode/blob/v1.19.6/packages/opencode/src/config/config.ts#L452-L472) · [실측 결과](../research/AC.result.md)

## 환경 변수

opencode를 시작할 셸이나 서비스에 설정한다. 참 값은 대소문자 구분 없이 `true`, `1`, `yes`, `on`이다.

| 이름 | 기본값 | 용도 |
|---|---|---|
| `AGENT_OFFICE_COLLECTOR_URL` | `http://127.0.0.1:8790` | opencode에서 도달할 수 있는 수집기 기준 주소. 플러그인이 끝에 `/events`를 붙인다. |
| `AGENT_OFFICE_ENABLED` | `true` | `false`로 설정하고 재시작하면 송신을 끈다. |
| `AGENT_OFFICE_TOOL_KIND_MAP` | `[]` | Open WebUI 필터와 같은 순서의 JSON 규칙 배열. 첫 일치 규칙을 사용한다. |
| `AGENT_OFFICE_INCLUDE_SQL_TEXT` | `false` | SQL 분류의 `sql`, `query`, `statement`에서 주석과 작은따옴표 문자열을 가린 SQL 일부를 공개한다. |
| `AGENT_OFFICE_INCLUDE_RESULT_PREVIEW` | `false` | 도구 결과의 첫 텍스트에서 최대 120자를 공개한다. SQL 키워드나 데이터 URI가 보이면 생략하고 인식한 자격 증명은 가린다. |
| `AGENT_OFFICE_AGENT_LABEL` | `사용자 질문 분석` | 질문 원문 자리에 쓸 공개 표시명. 출처 식별자는 항상 `opencode`다. |

기본 송신 내용은 실행·호출 ID, 시각, 상태, 도구 이름과 분류, 최대 여섯 개의 인자 키, 결과 텍스트 길이다. 질문, 추론, 답변, 경로 값, 파일 내용, 셸 명령, SQL, 도구의 제목·출력·오류 본문은 기본 페이로드에서 제외한다. 미리보기를 켜면 파일이나 명령의 출력과 오류 메시지 일부가 화면에 보일 수 있으므로 열람 범위에 맞춰 설정한다.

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
