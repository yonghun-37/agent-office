# Agent Office

OpenAI 호환 서버와 Open WebUI에서 실행되는 에이전트의 후공정 이상감지 분석을 시각화하는 로컬 PoC다. FastAPI 수집기는 분석 이벤트를 받아 브라우저에 SSE로 전달한다. 리더가 관제 데스크에서 용어·카탈로그, SQL, 문서, FBGA 구조를 전문 담당자에게 배정하는 모습을 보여준다. 공정 인계는 사무실 엔지니어링 구역의 담당자 책상에 도착한다. 쿼리 엔지니어와 공정 담당자는 생산 SQL을 실행할 때 가운을 입고 에어샤워를 지나 데이터 팹에 들어간다. 팹의 스토커에는 테이블별 FOUP가 있고, OHT가 조회할 테이블의 캐리어를 조회 장비로 나른다. 오른쪽 LOT 트래블러에서 질문, 조사 단계, 근거와 최종 판정을 함께 확인한다.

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

브라우저에서 `http://127.0.0.1:5173/`을 열고 시뮬레이터를 시작한다. 기본 `--scenario auto`는 한국 날짜로 시나리오를 고른다. `--date YYYY-MM-DD`로 재현 날짜를 지정하고, `--scenario`로 사례를 선택할 수 있다. 분석 1건은 기본 속도에서 약 60~90초가 걸린다. 문서 검색과 제품 구조 조회가 겹치는 구간에서 두 담당자가 동시에 일하는 모습을 볼 수 있다. `--runs`는 동시 실행 수(1~3)이고 기본값은 분석 1건, 레거시 이벤트 데모 3건이다. `--speed 3`은 이벤트 사이의 대기를 3분의 1로 줄인다.

| 시나리오 | 핵심 근거와 조사 결과 |
| --- | --- |
| `bond_lift` | 캐필러리 교체와 본드 리프트 증가를 WIRE BOND에 인계한다. MOLD 단발 경보는 정상으로 판정한다. SQL 컬럼 수정, 과다 스캔, 빈 결과를 재현한다. |
| `mold_void` | 이송 압력 하향과 EMC 보이드율 증가를 MOLD에 인계한다. |
| `test_socket` | 빈 급증과 소켓 마모를 FINAL TEST에 인계한다. 정상 소켓 재검으로 제품 양품을 확인한다. |
| `daf_delam` | 경화 온도 저하와 DAF 박리를 DIE ATTACH에 인계한다. |
| `stale_data` | 54시간 지연된 FDC 원천을 찾아 최신 SPC와 대조한다. 공정 인계 없이 데이터 이상을 보고한다. |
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

`curl /stream`은 SSE를 열린 채로 두므로 지정한 제한 시간이 지나면 종료 코드 28을 반환한다. `web/dist/`가 있는 상태로 수집기를 시작하면 `http://127.0.0.1:8000/`에서 빌드된 웹을 제공한다. 개발 모드의 Vite는 수집기 API를 로컬 포트 8000으로 프록시한다.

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
| `step_type` | `turn`, `thinking`, `retrieval`, `tool`, `answer`, `verify`, `user_input`, `handoff`, `report` |
| `parent_run_id` | 선택. 엔지니어 자식 실행이 연결되는 분석가의 `run_id`. 자식에 별도 `run_id`를 부여한다. |
| `target_zone` | 선택. `handoff`의 도착 공정 또는 엔지니어 실행 담당 공정 ID. 예를 들어 `wire_bond`를 사용한다. |
| `role` | 선택. `analyst`는 분석실, `engineer`는 담당 공정에 표시한다. 인계 또는 분석 소견을 보낸 실행은 생략 시 `analyst`를 적용한다. 역할이 없는 기존 실행은 단계와 도구 이름에 따라 사무실 또는 데이터 팹에 표시한다. |
| `summary` | 선택. 최대 280자의 비민감 일반 텍스트. 분석가의 `thinking`·`answer` 요약은 화이트보드에, 엔지니어의 `report` 요약은 작업 전표에 공개된다. |
| `status` | `started`, `running`, `waiting`, `succeeded`, `failed`, `cancelled` |
| `tool_name`, `tool_call_id` | 선택적인 도구 이름과 호출 식별자. 예를 들어 `mcp:mes_query`와 `call-42`를 사용한다. |
| `tool_kind` | 선택. `glossary`, `catalog`, `sql`, `rag`, `structure`, `handoff`를 사용한다. |
| `artifact` | 선택. 공백 없는 UTF-8 JSON 기준 최대 2,048바이트의 공개 근거 객체. `kind`와 `title`은 필수다. `items` 문자열 최대 6개, `metrics` 객체, `sql` 최대 300자, `error` 최대 160자를 추가할 수 있다. |
| `stage` | 선택. 1 질문 해석, 2 데이터 탐색, 3 조회, 4 맥락 확인, 5 구조 연결, 6 혐의 판단, 7 공정 인계, 8 보고. 생략 시 화면이 도구 종류 또는 단계 유형으로 추론한다. |
| `label` | 선택적인 표시용 짧은 제목. 최대 160자. |
| `occurred_at` | 시간대가 포함된 ISO 8601 타임스탬프. 예를 들어 `2026-12-07T05:00:00Z`를 사용한다. |

공개 아티팩트에는 식별자와 요약만 담고 프롬프트, 문서 본문, 실제 도구 원본, 원본 예외는 제외한다. 정해진 필드 외의 키는 422로 거절한다. `event_id`가 이미 처리됐다면 기존 이벤트와 순번을 반환한다. `report`의 `succeeded`는 이상 확인, `failed`는 이상 미확인을 뜻한다. 조사 실행 자체의 오류는 도구 또는 자식 `turn`의 실패로 기록한다.

`GET /stream`의 첫 `snapshot`에는 실행별 최신 단계 상태와 최근 이벤트가 포함된다. 이후 `delta`는 `{"event": {...}, "replay": false}` 형태로 도착한다. 재연결 시 브라우저가 `Last-Event-ID`를 보내면 현재 스냅샷 다음에 해당 커서 이후 델타를 `replay: true`로 받는다. 현재 상태를 투영할 때 재생 델타는 건너뛴다. 커서가 최근 512개 버퍼 밖에 있거나 수집기가 재시작됐으면 새 스냅샷부터 재개한다.

## GLB 에셋 재생성

`web/public/assets/`에 배포용 GLB가 포함되어 있다. 모델을 다시 만들 때만 아래 원본을 내려받아 `assets-src/`에 지정된 이름으로 저장한다. ZIP은 풀지 않아도 된다. 원본 아카이브와 라이선스는 Git에서 제외한다.

| 저장할 파일 | 제작자 배포본 |
| --- | --- |
| `factory.zip` | [Kenney Factory Kit 3.0 ZIP](https://opengameart.org/sites/default/files/kenney_factory-kit_3.0.zip) |
| `modular.zip` | [Kenney Modular Space Kit 1.0 ZIP](https://opengameart.org/sites/default/files/kenney_modular-space-kit_1.0.zip) |
| `station.zip` | [Kenney Space Station Kit 1.0 ZIP](https://opengameart.org/sites/default/files/kenney_space-station-kit.zip) |
| `space.zip` | [Kenney Space Kit 2.0](https://kenney.nl/assets/space-kit)에서 **Download → Continue without donating** |
| `adventurers.zip` | [KayKit Adventurers](https://kaylousberg.itch.io/kaykit-adventurers)에서 **Download Now → No thanks, just take me to the downloads → Free 2.0** |
| `animations.zip` | [KayKit Character Animations](https://kaylousberg.itch.io/kaykit-character-animations)에서 **Download Now → No thanks, just take me to the downloads → Free 1.1** |
| `cleanroom-airlock-lod2.glb` | [tevy Cleanroom Airlock v1 LOD2 GLB](https://tevy.dev/models/cleanroom-airlock/v1/lod2.glb) |

```bash
npm --prefix tools/assets ci
node tools/assets/build.mjs
```

빌더는 [sources.json](tools/assets/sources.json)의 SHA-256을 확인하고 ZIP의 원본 라이선스를 `assets-src/`에 별도로 보존한다. tevy 원본에는 배포 ZIP이 없으며 라이선스 근거는 [제작자 모델 페이지](https://tevy.dev/models/cleanroom-airlock)에 있다. [recipes.mjs](tools/assets/recipes.mjs)에서 부품 배치와 치수를, [animations.json](tools/assets/animations.json)에서 작업자 클립 매핑을 관리한다. GLB와 함께 [THIRD_PARTY_ASSETS.md](THIRD_PARTY_ASSETS.md)와 화면에서 링크하는 로컬 크레딧 페이지를 생성한다.

### 매니페스트

리더 모델이 일반 도구를 직접 실행한다. 데이터 스튜어드·쿼리 엔지니어·문서 리서처·구조 분석가는 기존 도구 이벤트에서 배정, 작업, 보고를 표현하는 화면상의 역할이다. `handoff_to_engineer`는 기존 엔지니어 자식 실행을 호출한다. 자식 실행은 사무실 담당자에게 연결되며, 해당 공정 범위의 SQL도 에어샤워와 조회 장비를 이용한다.

[매니페스트](web/public/manifest.json)의 `team.members[]`에 팀원을 선언한다. `id: "leader"`의 `desk`가 관제 데스크 위치다.

| 필드 | 용도 |
| --- | --- |
| `id`, `label` | 고유 담당자 ID와 지도·말풍선에 표시할 이름 |
| `color`, `badge` | 캐릭터·작업표 강조색과 작업 보드의 짧은 담당자 명칭 |
| `desk` | 데스크 바닥 중앙 좌표 `[x, y, z]` |
| `target_zone` | 공정 담당자의 인계 및 자식 실행에 쓰는 공정 ID. 네 담당자의 사무실 책상은 각 팀원의 `desk`로 지정한다. |
| `tool_kinds[]` | 담당할 이벤트 종류. 기본값은 데이터 스튜어드 `glossary`·`catalog`, 쿼리 엔지니어 `sql`, 문서 리서처 `rag`, 구조 분석가 `structure` |
| `tool_name_patterns[]` | 도구명으로 담당자 재지정. 정확한 이름이나 `*` 패턴(예: `mcp:mes_*`)을 쓴다. 정확한 이름, 패턴, 도구 종류 순으로 확인하고 모두 일치하지 않으면 리더가 맡는다. |

`office.zones`는 용어 키오스크, 카탈로그 서가, 문서 라이브러리, 구조 테이블과 근거 보드를 배치한다. `office.engineering`은 공정 담당 구역이다. `airlock`은 데이터 접근 통로이고, `cleanroom.stocker`에 가상 카탈로그 테이블을 슬롯으로 등록한다. `cleanroom.oht_path`는 이송 궤도, `cleanroom.query_tool`은 조회 장비다. 이벤트 라우팅에서 `terminal`은 이 장비를 가리킨다. 명시적인 `tool_kind="sql"`은 도구명 재지정보다 우선한다. `characters.default`는 작업자 모델과 애니메이션을 지정한다.

### 화면 읽기

- 작업 전표 상단에는 공개된 질문과 조사 공정, 이상 확인 공정, 데이터 이상, 도구 호출, 데이터 팹 입실 횟수가 표시된다. 8개 단계의 도장으로 완료와 재방문을 구별한다. 공정 인계가 생략된 사례는 해당 단계에 미실행이 표시된다.
- 조회에 사용한 테이블은 공개된 `artifact.sql`과 `artifact.title`에서 판별한다. 식별 정보가 없으면 공용 FOUP를 사용한다. 신선도가 24시간을 넘은 테이블에는 보류 표시가 붙는다. 조회 장비의 신호등은 가동(녹색), 대기(황색), SQL 오류(적색)를 표시한다.
- 지도는 휠이나 핀치로 확대하고 드래그로 이동한다. 지도에 키보드 초점을 두면 방향키와 `+` / `-`를 사용할 수 있다. **전체 보기** 또는 `Home`으로 초기화하고 **따라가기**로 작업 중인 담당자를 볼 수 있다. 작업 보드와 이벤트 기록은 접을 수 있으며 모바일에서는 작업 전표를 하단에서 연다.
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

이상감지 분석에서 사용하는 `handoff()`, `child().step()/span()/report()`와 Open WebUI 연동 절차는 [이상감지 분석 시나리오 연결](docs/INTEGRATION_GUIDE.md#11-이상감지-분석-시나리오-연결)에 있다.
