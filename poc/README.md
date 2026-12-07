# Agent Office

OpenAI 호환 서버에서 실행되는 에이전트의 단계 이벤트를 반도체 후공정 라인과 분석실로 시각화하는 로컬 PoC다. 식별자와 단계 상태 등 메타데이터를 담은 이벤트를 FastAPI로 보내면 브라우저에 SSE로 전달된다. 화면은 사용자 요청을 LOT으로 표시한다. 이상감지 분석에서는 분석가가 1차 소견을 작성하고, OHT가 공정 엔지니어에게 LOT을 전달한다. 장비와 작업자는 로컬 CC0 GLB를 사용한다.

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

브라우저에서 `http://127.0.0.1:5173/`을 열고 시뮬레이터를 시작한다. 기본 시나리오는 이력 조회, 공정별 조사, 답변 전달까지 약 45~70초가 걸린다. `--seed 1`은 WIRE BOND와 MOLD 인계 및 이상 없음 결과를 재현한다. 기존 공정 흐름과 검증 재작업은 `--scenario line --seed 1`로 실행한다. `--runs`는 동시 요청 수(1~3)이며 기본값은 분석 1건, 라인 3건이다. `--speed 3`은 이벤트 간 대기 시간을 줄인다.

```bash
curl -fsS http://127.0.0.1:8000/healthz
curl -N --max-time 5 http://127.0.0.1:8000/stream
.venv/bin/python -m unittest discover -s collector/tests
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
| `role` | 선택. `analyst`는 분석실, `engineer`는 담당 공정에 표시한다. 인계 또는 분석 소견을 보낸 실행은 생략 시 `analyst`를 적용한다. 역할과 새 단계가 없는 기존 실행은 라인 경로를 따른다. |
| `summary` | 선택. 최대 280자의 비민감 일반 텍스트. 분석가의 `thinking`·`answer` 요약은 화이트보드에, 엔지니어의 `report` 요약은 지도와 HUD에 공개된다. |
| `status` | `started`, `running`, `waiting`, `succeeded`, `failed`, `cancelled` |
| `tool_name`, `tool_call_id` | 선택적인 도구 이름과 호출 식별자. 예를 들어 `mcp:mes_query`와 `call-42`를 사용한다. |
| `label` | 선택적인 표시용 짧은 제목. 최대 160자. |
| `occurred_at` | 시간대가 포함된 ISO 8601 타임스탬프. 예를 들어 `2026-12-07T05:00:00Z`를 사용한다. |

프롬프트, 문서, 도구 인자와 결과, 예외 메시지는 보내지 않는다. 정해진 필드 외의 키는 422로 거절한다. `event_id`가 이미 처리됐다면 기존 이벤트와 순번을 반환한다. `report`의 `succeeded`는 이상 확인, `failed`는 이상 미확인을 뜻한다. 조사 실행 자체의 오류는 도구 또는 자식 `turn`의 실패로 기록한다.

`GET /stream`의 첫 `snapshot`에는 실행별 최신 단계 상태와 최근 이벤트가 포함된다. 이후 `delta`는 `{"event": {...}, "replay": false}` 형태로 도착한다. 재연결 시 브라우저가 `Last-Event-ID`를 보내면 현재 스냅샷 다음에 해당 커서 이후 델타를 `replay: true`로 받는다. 현재 상태를 투영할 때 재생 델타는 건너뛴다. 커서가 최근 512개 버퍼 밖에 있거나 수집기가 재시작됐으면 새 스냅샷부터 재개한다. 수율은 성공한 검증 단계 수를 성공 또는 실패로 끝난 검증 단계 수로 나눈 값이다.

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

빌더는 [sources.json](tools/assets/sources.json)의 SHA-256을 확인하고 ZIP의 원본 라이선스를 `assets-src/`에 별도로 보존한다. tevy 원본에는 배포 ZIP이 없으며 라이선스 근거는 [제작자 모델 페이지](https://tevy.dev/models/cleanroom-airlock)에 있다. [recipes.mjs](tools/assets/recipes.mjs)에서 부품 배치와 치수를, [animations.json](tools/assets/animations.json)에서 작업자 클립 매핑을 관리한다. GLB와 함께 [THIRD_PARTY_ASSETS.md](THIRD_PARTY_ASSETS.md)와 HUD가 링크하는 로컬 크레딧 페이지를 생성한다.

### 매니페스트

`web/public/manifest.json`에서 장비와 작업자 GLB를 교체할 수 있다. 각 장비는 부품을 합친 GLB 하나를 사용한다. 예를 들어 자체 장비와 상태별 클립을 연결하려면 `stations.equip` 항목을 아래 값으로 바꾼다.

```json
{
  "asset": "/assets/equipment.glb",
  "fallback": "cabinets",
  "anim": {
    "idle": "Standby",
    "started": "Startup",
    "running": "Cycle",
    "waiting": "Hold",
    "failed": "Alarm",
    "succeeded": "Done"
  },
  "color": "#4d789e"
}
```

`characters.default.anim`은 `idle`, `walk`, `work`, `cheer`, `error`를 GLB 클립 이름에 연결한다. 특정 에이전트는 `characters.<agent_id>`로 덮어쓸 수 있다. 출하와 실패 반응은 한 번 재생하고 대기로 돌아간다. `environment` 배열의 `position`으로 셸, 에어록, IDLE BAY 소품을 배치한다. 모델은 +Y 위, +Z 앞, 미터 단위와 바닥 중앙 원점으로 맞춘다. Meshopt 압축은 로컬 번들에서 해제한다. 파일이 없거나 읽을 수 없으면 매니페스트의 기본 도형 또는 기존 바닥을 표시하며 라벨과 lot 경로는 유지된다.

작업자의 `scale` 기본값은 `1.5`다. `labelHeight`는 배율을 적용하기 전 모델 바닥에서 태그 연결점까지의 높이로 기본값은 `1.64`m다. 다른 모델로 바꿀 때 높이를 조정할 수 있다. 태그와 공정 이름은 투영한 화면 좌표에서 겹침을 피한다. 좁은 화면은 카메라 각도를 바꿔 전체 라인을 보여준다.

공정 자리는 `layout.workSpots`에서 공통으로 지정하며, 해당 공정의 `zones.<zone>.workSpots`로 덮어쓸 수 있다. 각 자리는 공정 원점 기준의 `[x, z]` 오프셋이다. 둘 다 생략하거나 빈 배열이면 작업 자리 네 개를 사용한다. 초과 lot은 `layout.queueOrigin`인 `[0.5, 4.3]`에서 시작해 `layout.queueStep`인 `[0, 1.02]` 간격으로 서며, 빈자리에는 가장 오래 기다린 lot부터 들어간다.

`stations.<id>.motion`으로 가동 중의 장비 동작을 지정한다. `node`에는 GLB 노드 이름 또는 이름 배열을 쓴다. `type`은 `rotate`, `slide`, `step`, `sweep`을 지원한다. `axis`는 `x`, `y`, `z`를 사용하며 `step`에서 `xy`로 두 축을 움직일 수 있다. `amp`는 라디안 또는 해당 노드의 로컬 이동 단위이고 `speed`는 초당 주기 수다. 기본값은 진폭 `0.25`, 속도 `1.5`, 회전은 Y축, 그 외는 X축이다. 노드를 찾지 못했거나 지정하지 않은 경우 `primitive.position`, `primitive.size`, `primitive.color`로 지정한 박스를 움직인다. 상태에 해당하는 GLB 클립이 있으면 그 클립을 재생한다. `motion`을 생략한 장비도 상태등을 표시하며 `layout.beaconPosition`과 장비별 `beaconPosition`으로 공정 원점 기준 위치를 조정할 수 있다. 동작 줄이기가 켜져 있으면 상태등은 상태별 색상으로 고정하고 장비와 작업자의 애니메이션을 멈춘다.

`zones`는 공정의 장비 ID, `[x, y, z]` 위치, 화면 이름을 정의한다. `tool_routing`은 정확히 일치하는 이름, 선언 순서의 `*` 패턴, `step_routing.tool` 순으로 조회한다. 병렬 호출은 모두 끝날 때까지 장비 셀에 모인다. 역할을 생략한 실행의 성공한 `turn`은 SHIPPING을 거쳐 IDLE BAY에 정차한다. 명시적인 `analyst`는 `roles.analyst`의 도구 패턴과 단계 경로에 따라 `analysis_room.spots`로 이동한다. `engineers`는 각 공정의 에셋, 링 색상, 대기·작업 위치를 정한다. OHT의 경로는 `oht.waypoints`의 출발점, 코너, 라인 종점으로 구성되며 `handoff`에서 차량 색상과 운행 시간을 조정한다.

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
