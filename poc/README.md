# Agent Office

기존 사내 모델과 도구를 연결하려면 [회사 Open WebUI 연동 가이드](docs/COMPANY_GUIDE.md)를 사용한다.

OpenAI 호환 서버와 Open WebUI에서 실행되는 에이전트의 후공정 이상감지 분석을 시각화하는 로컬 PoC다. FastAPI 수집기는 분석 이벤트를 받아 브라우저에 SSE로 전달한다. 리더가 관제 데스크에서 용어·카탈로그, SQL, 문서, FBGA 구조를 전문 담당자에게 배정하는 모습을 보여준다. 리더는 데이터 팀의 보고를 대조해 판정한다. 데이터 도구를 배정받은 팀원은 에어샤워에서 방진복으로 갈아입고 팹에 들어간다. 조회·통계·검증·이상 탐지에 따라 서로 다른 설비를 방문한다. 팹의 스토커에는 테이블별 FOUP가 있고, OHT가 조회할 테이블의 캐리어를 조회 장비로 나른다. 오른쪽 팀 대화에서 질문, 담당자 배정, 조회 결과와 최종 판정을 읽는다.

## 실행

Python 3.12, Node.js 22.12 이상, npm, uv가 필요하다. `poc/`에서 최초 한 번 설치한다.

```bash
uv venv --python 3.12
uv pip install -r collector/requirements.txt
npm --prefix web ci
```

이후 인터넷 연결 없이 각 명령을 별도 터미널에서 실행한다.

```bash
# 1. 수집기
.venv/bin/python -m uvicorn collector.app:app --host 127.0.0.1 --port 8000

# 2. 웹 개발 서버
npm --prefix web run dev -- --host 127.0.0.1

# 3. 시뮬레이터
.venv/bin/python collector/simulator.py --seed 1
```

브라우저에서 `http://127.0.0.1:5173/`을 열고 시뮬레이터를 시작한다. 기본 `--scenario auto`는 한국 날짜로 시나리오를 고른다. `--date YYYY-MM-DD`로 재현 날짜를 지정하고, `--scenario`로 사례를 선택할 수 있다. 분석 1건은 기본 속도에서 약 45~75초가 걸린다. 문서 검색과 제품 구조 조회가 이어지며 각 담당자의 작업과 보고를 볼 수 있다. `--runs`는 동시 실행 수(1~3)이고 기본값은 분석 1건, 레거시 이벤트 데모 3건이다. `--speed 3`은 이벤트 사이의 대기를 3분의 1로 줄인다.

| 시나리오 | 핵심 근거와 조사 결과 |
| --- | --- |
| `bond_lift` | 캐필러리 교체 후 본드 리프트 증가와 WIRE BOND 관리 상한 초과를 확인한다. MOLD의 단발 경보는 SPC 정상 범위와 대조한다. SQL 컬럼 수정, 과다 스캔, 빈 결과를 재현한다. |
| `mold_void` | 이송 압력 하향 뒤 MOLD의 EMC 보이드율 상승을 확인한다. |
| `test_socket` | FINAL TEST의 빈 급증을 테스트 소켓 마모와 연결한다. 정상 소켓 재검은 제품 상태를 구분하는 근거다. |
| `daf_delam` | DIE ATTACH의 경화 온도 저하와 DAF 박리를 대조한다. |
| `stale_data` | 54시간 지연된 FDC 원천을 찾아 최신 SPC와 대조한다. 리더가 데이터 이상으로 보고한다. |
| `line` | 기존 생산 이벤트와 검증 재시도를 보낸다. 사무실과 데이터 팹에서 이전 이벤트 형식을 확인할 수 있다. |

[공통 가상 데이터 패키지](../agent_office_world/__init__.py)는 표준 라이브러리만 사용한다. 같은 날짜와 시나리오에서 용어·카탈로그·합성 SQL·문서·BOM과 공정 이력이 일치한다. SQL은 메모리 내 단일 테이블 SELECT를 지원하며 결과는 최대 20행이다. 계측에 표시하는 스캔 건수와 시간은 합성 값이다.

```bash
curl -fsS http://127.0.0.1:8000/healthz
curl -N --max-time 5 http://127.0.0.1:8000/stream
.venv/bin/python -m unittest discover -s collector/tests
(cd .. && poc/.venv/bin/python -m unittest discover -s tests)
npm --prefix web test
npm --prefix web run typecheck
npm --prefix web run build
```

`curl /stream`은 SSE를 열린 채로 두므로 지정한 제한 시간이 지나면 종료 코드 28을 반환한다. `web/dist/`가 있는 상태로 수집기를 시작하면 `http://127.0.0.1:8000/`에서 빌드된 웹을 제공한다. 개발 모드의 Vite는 기본적으로 수집기 API를 로컬 포트 8000으로 프록시한다. 다른 수집기 주소는 `AGENT_OFFICE_DEV_COLLECTOR_URL`로 지정한다.

## 이벤트 스키마 v1

`POST /events`에 한 번에 JSON 객체 하나를 보낸다. 같은 실행에는 동일한 `session_id`와 `agent_id`를 사용하고, 단계가 진행되는 동안 동일한 `step_id`를 유지한다. 검증 재시도처럼 새로 수행하는 단계에는 새 `step_id`를 사용한다.

| 필드 | 값 |
| --- | --- |
| `schema_version` | 정수 `1` |
| `event_id` | 전역 고유 이벤트 ID. 같은 이벤트를 재시도할 때 재사용한다. |
| `session_id` | 세션 식별자 |
| `run_id` | 전역 고유 실행 식별자. 화면에서는 lot ID가 된다. |
| `step_id`, `parent_step_id` | 단계 식별자와 선택적인 부모 단계 식별자. `parent_step_id`는 생략하거나 `null`을 보낼 수 있다. |
| `seq` | 전송 시 생략 가능. 수집기가 `run_id`별로 1부터 부여하고 응답과 SSE에 포함한다. |
| `agent_id` | 에이전트 식별자 |
| `step_type` | `turn`, `thinking`, `retrieval`, `tool`, `speech`, `answer`, `verify`, `user_input`. 레거시 `handoff`와 `report`도 지원한다. |
| `parent_run_id` | 선택. 이전 자식 실행을 부모 `run_id`에 연결한다. |
| `target_zone` | 선택. 레거시 기록의 공정 ID다. 현재 제작하는 이벤트에는 공정명을 근거의 텍스트로 넣는다. |
| `role` | 선택. 새 분석 실행은 `analyst`를 사용한다. 레거시 `engineer` 실행은 이전 기록으로 표시한다. |
| `summary` | 선택. 최대 280자의 비민감 일반 텍스트. `thinking`은 리더의 소견, `answer`는 최종 판정 근거로 표시한다. |
| `speech` | `speech` 단계의 공개 발언 객체. `kind`는 `say`(중간 발언), `report`(조사원 보고), `answer`(최종 답변), `thinking`(공급자 요약)이다. `text`는 Markdown을 포함해 최대 1,500자, 요약은 최대 200자다. 선택적인 `streaming: true`는 같은 `step_id`에 대한 작성 중 누적 본문이다. 조사원 발언의 `parent_step_id`는 해당 위임 단계를 가리킨다. |
| `status` | `started`, `running`, `waiting`, `succeeded`, `failed`, `cancelled` |
| `tool_name`, `tool_call_id` | 선택적인 도구 이름과 호출 식별자. 예를 들어 `mcp:mes_query`와 `call-42`를 사용한다. |
| `tool_kind` | 선택. `glossary`, `catalog`, `sql`, `rag`, `structure`를 사용한다. 레거시 `handoff`도 수집한다. |
| `artifact` | 선택. 공백 없는 UTF-8 JSON 기준 최대 2,048바이트의 공개 근거 객체. `kind`와 `title`은 필수다. `items` 문자열 최대 6개, `metrics` 객체, `sql` 최대 300자, `error` 최대 160자를 추가할 수 있다. |
| `stage` | 선택. 1 질문 해석, 2 데이터 탐색, 3 조회, 4 맥락 확인, 5 구조 연결, 6 판정, 7 보고. 생략 시 도구 종류 또는 단계 유형으로 추론한다. 레거시 보고 단계 8은 7로 표시한다. |
| `label` | 선택적인 표시용 짧은 제목. 최대 160자. |
| `occurred_at` | 시간대가 포함된 ISO 8601 타임스탬프. 예를 들어 `2026-12-07T05:00:00Z`를 사용한다. |

opencode는 같은 발언의 `step_id`로 본문과 종류를 갱신한다. 최종 답변이 길면 첫 조각에 원래 ID를 쓰고 다음 조각부터 `-cont-2`, `-cont-3`을 붙인다. 숫자 순서대로 각 조각의 최신 본문을 공백 추가 없이 이어 붙이면 원래 Markdown이 된다.

공개 아티팩트에는 식별자와 요약만 담고 프롬프트, 문서 본문, 실제 도구 원본, 원본 예외는 제외한다. 정해진 필드 외의 키는 422로 거절한다. `event_id`가 이미 처리됐다면 기존 이벤트와 순번을 반환한다. 이전 인계·보고·자식 실행도 원본 이벤트에서 확인할 수 있다.

`GET /stream`의 첫 `snapshot`에는 실행별 최신 단계 상태와 최근 이벤트가 포함된다. 이후 `delta`는 `{"event": {...}, "replay": false}` 형태로 도착한다. 재연결 시 브라우저가 `Last-Event-ID`를 보내면 현재 스냅샷 다음에 해당 커서 이후 델타를 `replay: true`로 받는다. 현재 상태를 투영할 때 재생 델타는 건너뛴다. 커서가 최근 512개 버퍼 밖에 있거나 수집기가 재시작됐으면 새 스냅샷부터 재개한다.

## 장면 에셋과 매니페스트

설비·가구 원본과 라이선스는 `assets/sources/`에, 자체 제작 캐릭터의 Meshopt 원본은 `assets/sources/characters/meshopt/`에 있다. 아래 명령은 `poc/` 기준이며 npm 의존성을 설치한 뒤에는 인터넷 연결 없이 GLB를 만들 수 있다.

```bash
npm --prefix tools/assets ci
npm --prefix tools/assets run build
```

매니페스트의 `stations[]`에 도구 이름, 분류, 담당자, 소품, 작업 위치와 팹 출입 여부를 지정한다. `team.members[]`는 화면상의 담당자를 구성하며 실제 호출은 연결된 모델이 실행한다. 미등록 도구는 기본 스테이션으로 배정된다. 시뮬레이터는 `--extra-tool <도구명>`으로 추가 호출을 보낸다.

매니페스트는 로드 시 JSON Schema와 팀원·웨이포인트 참조를 검사한다. Vite 개발 서버의 `?debug=layout`에서 미터 좌표와 통로를 확인할 수 있다. [에셋 재생성 및 좌표 편집](docs/ASSETS.md) · [사내 도구 추가 예제](docs/ADD_A_TOOL.md) · [원본 모델 출처](THIRD_PARTY_ASSETS.md)

### 화면 읽기

- 팀 대화의 첫 줄은 공개 질문이다. 담당자가 연달아 실행한 도구는 작업 메시지 한 줄에 활동별 건수와 결과로 표시한다. 발화와 업무 인계는 별도 메시지로 보이며 오류가 나면 상세 메시지가 남는다. 상단 막대에서 현재 조사 단계를 보고, 리더의 판정 카드에서 근거 목록을 펼친다. 대화 메시지를 선택하면 해당 담당자를 따라간다.
- 명시적인 판정 단계나 검증·답변 작성이 시작되면 리더와 보고에 참여한 사람이 회의실에 모인다. 회의실 화면에는 수신한 판정이 뜬다. 회의가 끝나면 자리로 복귀하고, 일이 없는 팀원은 잠시 후 라운지로 이동한다. 동작 줄이기를 사용하면 업무 위치가 즉시 바뀌며 라운지 산책을 생략한다.
- 조회에 사용한 테이블은 공개된 `artifact.sql`과 `artifact.title`에서 판별한다. 식별 정보가 없으면 공용 FOUP를 사용한다. 신선도가 24시간을 넘은 테이블에는 보류 표시가 붙는다. 조회 장비의 신호등은 가동(녹색), 대기(황색), SQL 오류(적색)를 표시한다.
- 지도는 휠이나 핀치로 확대하고 드래그로 이동한다. 지도에 키보드 초점을 두면 방향키와 `+` / `-`를 사용할 수 있다. **전체 보기** 또는 `Home`으로 초기화하고 **따라가기**로 작업 중인 담당자를 볼 수 있다. 진행 중인 작업은 팀 대화의 작성 표시로 확인한다. **원본 이벤트**는 필요할 때 연다. 상단의 **팀 대화** 버튼을 누르면 패널을 접거나 펼친다. 좁은 화면에서는 기본으로 접히며, 접힌 동안 새 메시지가 오면 버튼에 점이 나타난다. 브라우저는 화면 크기별로 마지막 선택을 기억한다.
- [IBM Plex Sans KR](web/public/IBM-Plex-LICENSE.txt) 400·500·600·700과 GLB를 로컬에서 제공한다. 폐쇄망 배포에는 준비된 `web/dist/` 전체를 복사한다. 처음부터 폐쇄망에서 다시 빌드할 때는 lockfile에 고정된 npm 패키지의 캐시 또는 사내 미러가 필요하다.

## OpenAI 호환 서버에 연결

서버에서 `poc/`를 Python 모듈 검색 경로에 추가하거나 `sdk/emitter.py`를 프로젝트에 포함한다. 프로세스를 시작한 뒤 SDK 인스턴스를 한 번 생성하고, 각 실행에서 새 `run_id`를 만든다. 로컬 도구와 MCP 도구의 실제 디스패치 지점에서 같은 방식으로 감싼다.

```python
from uuid import uuid4
from sdk.emitter import Emitter

emitter = Emitter("http://127.0.0.1:8000/events", "server-session", "line-agent-1")

async def handle_turn(tool_call_id):
    run_id = uuid4().hex
    with emitter.span(run_id, "turn", label="Handle turn") as turn_id:
        with emitter.span(
            run_id,
            "tool",
            tool_name="mcp:mes_query",
            tool_kind="sql",
            stage=3,
            tool_call_id=tool_call_id,
            parent_step_id=turn_id,
            label="Query lot history",
        ):
            result = await call_mcp_tool("mes_query")
        emitter.step(run_id, "answer", "succeeded", parent_step_id=turn_id,
                     label="Prepare release disposition")
        return result
```

`span`은 시작과 종료 상태를 보내고 원래 호출 예외를 그대로 전달한다. 직접 `step`을 호출할 때 `step_id`를 생략하면 실행·단계 유형·도구 호출 ID 또는 이름에서 같은 ID를 만든다. 동일한 유형의 여러 호출이나 재시도에는 명시적인 `step_id`, 고유 `tool_call_id` 또는 `span`을 사용한다. 큐가 가득 차거나 HTTP 전송에 실패하면 SDK는 이벤트를 버린다. 수집기 데이터와 중복 제거 기록은 프로세스 메모리에 있으며 종료하면 초기화된다.

이상감지 도구 계측과 최종 판정 이벤트 예제는 [이상감지 분석 시나리오 연결](docs/INTEGRATION_GUIDE.md#11-이상감지-분석-시나리오-연결)에 있다.
