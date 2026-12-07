# Agent Office 연결 가이드

이상감지 분석의 기본 연동은 [Open WebUI 네이티브 설치 가이드](../../openwebui/README.md)를 따릅니다. Open WebUI에 커스텀 모델, Python 도구, 모델 전용 Filter를 등록하면 조회와 엔지니어 조사 및 답변이 Agent Office 이벤트를 보냅니다.

아래는 별도의 사내 **OpenAI 호환 에이전트 서버**(tool·MCP 포함)가 실행을 소유하는 경우에 사용하는 SDK 연동입니다. 공정별 조사 위임 예제는 11장에 있습니다.

```
[Open WebUI] ──chat/completions──▶ [사내 에이전트 서버] ──tool / MCP 호출
                                         │
                                         │ emitter.step()/span()   (비동기 큐, 실패해도 무시)
                                         ▼
                                  [Collector :8000]  POST /events
                                         │ SSE  GET /stream
                                         ▼
                                  [Agent Office 웹 화면]
```

---

## 1. 준비

### 1-1. Collector 실행

```bash
cd poc
.venv/bin/python -m uvicorn collector.app:app --host 127.0.0.1 --port 8000
npm --prefix web run build      # 한 번만. 이후 http://127.0.0.1:8000/ 에서 화면 제공
```

에이전트 서버가 **다른 머신이나 Docker 컨테이너**에 있으면 아래 항목을 확인합니다.

| 상황 | 설정 |
|---|---|
| 같은 머신, 일반 프로세스 | `http://127.0.0.1:8000/events` 그대로 사용 |
| 에이전트 서버가 Docker 컨테이너 | collector를 `--host 0.0.0.0`으로 띄우고, 서버에서는 `http://host.docker.internal:8000/events` 사용 (Linux는 `--add-host=host.docker.internal:host-gateway` 필요) |
| 다른 서버 | collector를 `--host 0.0.0.0`으로 띄우고 방화벽에서 8000 포트 허용 |

> ⚠️ 현재 collector에는 **인증이 없습니다.** 사내망 안에서만 열어 두세요.

### 1-2. emitter 파일 복사

`poc/sdk/emitter.py` **파일 하나**만 에이전트 서버 프로젝트에 복사하면 됩니다. 외부 의존성 없이 표준 라이브러리만 씁니다. 아래 예제에서는 `agent_office_emitter.py`라는 이름으로 복사했다고 가정합니다.

```bash
cp poc/sdk/emitter.py <서버 프로젝트>/agent_office_emitter.py
```

### 1-3. emitter의 동작 보장

- `step()`은 큐에 넣기만 하고 바로 반환합니다(`put_nowait`). 네트워크 전송은 백그라운드 스레드가 맡습니다.
- 큐가 가득 차거나(기본 256개) collector가 꺼져 있어도 **이벤트만 버리고 예외는 절대 던지지 않습니다.** 전송 타임아웃은 기본 0.5초입니다.
- `span()`은 감싼 코드에서 발생한 예외를 **그대로 다시 던집니다.** 서버의 에러 처리 흐름은 바뀌지 않습니다.

---

## 2. 초기화 (프로세스당 1회)

```python
# office.py
import os
from agent_office_emitter import Emitter

office = Emitter(
    os.getenv("AGENT_OFFICE_URL", "http://127.0.0.1:8000/events"),
    session_id=os.getenv("AGENT_OFFICE_SESSION", "agent-server-1"),
    agent_id=os.getenv("AGENT_OFFICE_AGENT", "line-agent-1"),
)
```

| 인자 | 의미 | 권장값 |
|---|---|---|
| `session_id` | 이벤트를 보내는 주체 묶음 | 서버 인스턴스 이름 |
| `agent_id` | 화면의 **캐릭터** 단위. `manifest.json`의 `characters.<agent_id>`로 외형을 따로 지정할 수 있음 | 모델·에이전트 이름 (예: `pkg-assistant`) |

> 같은 `run_id`는 항상 같은 `session_id`·`agent_id`로 보내야 합니다. 다르면 collector가 **409**를 반환하고, emitter는 그 이벤트를 조용히 버립니다.

---

## 3. `run_id` 정하기 = 화면의 LOT 번호

`run_id`는 **사용자 요청 1건(assistant 응답 1개)** 단위로 새로 만듭니다. 화면에는 이 값이 로트 번호로 표시되므로 짧고 고유한 값이 좋습니다.

### 방법 A — Open WebUI의 메시지 ID 사용 (권장)
Open WebUI 관리자 화면의 **연결(Connections) → 해당 OpenAI 연결 → 커스텀 헤더**에 아래처럼 템플릿 변수를 넣으면 요청마다 채팅·메시지 ID를 받을 수 있습니다.

```json
{ "X-Chat-Id": "{{CHAT_ID}}", "X-Message-Id": "{{MESSAGE_ID}}" }
```

> 리서치 단계에서 Open WebUI v0.13.5 소스(`backend/open_webui/utils/headers.py`)로 확인한 내용이며, **실제 인스턴스에서는 아직 검증하지 않았습니다.** 적용 후 서버 로그로 헤더가 들어오는지 먼저 확인하세요. 버전에 따라 헤더 설정 위치나 변수 이름이 다를 수 있습니다.

```python
def make_run_id(headers) -> str:
    msg_id = headers.get("x-message-id")
    if msg_id and "{{" not in msg_id:          # 치환이 안 된 경우 대비
        return f"LOT-{msg_id.replace('-', '')[:8].upper()}"
    return f"LOT-{uuid.uuid4().hex[:8].upper()}"
```

### 방법 B — 서버에서 직접 생성
헤더를 쓸 수 없으면 요청을 받을 때마다 `uuid4()`로 만듭니다(위 함수의 fallback과 같습니다).

---

## 4. 어디에 무엇을 보내나

| 서버의 실제 동작 | `step_type` | 화면 구역 | 보내는 방법 |
|---|---|---|---|
| 요청 수신 ~ 응답 완료 | `turn` | 근거 보드 | 시작에 `started`, 끝에 `succeeded`, `failed` 또는 `cancelled` |
| 문서 검색·RAG·벡터 검색 | `retrieval` 또는 `tool` | 문서 라이브러리 | `tool_kind="rag"` |
| 도구·MCP 호출 | `tool` | 담당자 배정과 작업 구역 또는 데이터 팹 조회 장비 | `tool_kind`, `tool_call_id`에 OpenAI `tool_call.id` |
| 혐의 판단 및 근거 정리 | `thinking` | 근거 보드 | `stage=6`과 공개 `summary` |
| 엔지니어에게 조사 위임 | `handoff` | 관제 데스크에서 사무실 공정 담당자에게 작업표 전달 | `tool_kind="handoff"`, `target_zone` |
| 조사 결과·최종 답변 | `report` 또는 `answer` | 담당자 작업 전표 또는 근거 보드 | `stage=8`, 공개 `artifact` 또는 `summary` |
| 사용자 입력·승인 대기 | `user_input` | 근거 보드 | `waiting` 이후 종료 상태 |

실행 상태에는 `started`, `running`, `waiting`, `succeeded`, `failed`, `cancelled`를 쓸 수 있습니다. 처음에는 `turn`과 `tool`을 보내면 됩니다. 도구별 필드와 완성된 예제는 11장을 참고하세요.

---

## 5. 전체 예제 — tool-calling 루프

OpenAI SDK 형태의 일반적인 루프를 예로 들었습니다. **`office.` 로 시작하는 줄과 `with office.span(...)`만** 추가된 코드입니다.

```python
import asyncio, json, uuid
from office import office

MCP_TOOLS = {"mes_query", "spc_lookup"}          # MCP에서 온 도구 이름
TOOL_KINDS = {"mes_query": "sql", "spc_lookup": "sql"}   # 서버의 도구 등록 정보
MAX_ROUNDS = 8

def office_tool_name(name: str) -> str:
    # 로그에서 실제 MCP 도구를 식별합니다.
    return f"mcp:{name}" if name in MCP_TOOLS else name

async def run_agent(messages, run_id):
    turn_id = uuid.uuid4().hex
    office.step(run_id, "turn", "started", step_id=turn_id, label="요청 접수")
    try:
        # (선택) RAG
        with office.span(run_id, "retrieval", tool_kind="rag", parent_step_id=turn_id, label="사내 문서 검색"):
            context = await search_documents(messages)

        for round_no in range(MAX_ROUNDS):
            with office.span(run_id, "thinking", parent_step_id=turn_id,
                             stage=1, label=f"다음 행동 결정 ({round_no + 1})"):
                resp = await llm.chat.completions.create(
                    model=MODEL, messages=messages, tools=TOOLS)
            msg = resp.choices[0].message
            if not msg.tool_calls:
                break
            messages.append(msg)

            async def run_one(tc):
                with office.span(run_id, "tool",
                                 tool_name=office_tool_name(tc.function.name),
                                 tool_kind=TOOL_KINDS.get(tc.function.name),
                                 tool_call_id=tc.id,
                                 parent_step_id=turn_id,
                                 label=f"{tc.function.name} 실행"):
                    return tc, await dispatch_tool(tc)      # 기존 tool/MCP 디스패처

            # 각 병렬 호출의 수명과 결과는 고유한 호출 ID로 연결합니다.
            for tc, result in await asyncio.gather(*(run_one(tc) for tc in msg.tool_calls)):
                messages.append({"role": "tool", "tool_call_id": tc.id,
                                 "content": json.dumps(result, ensure_ascii=False)})

        with office.span(run_id, "verify", parent_step_id=turn_id, label="답변 검증"):
            check_answer(msg)                               # 실패 시 예외 → failed 기록

        office.step(run_id, "turn", "succeeded", step_id=turn_id, label="응답 완료")
        return msg
    except asyncio.CancelledError:
        office.step(run_id, "turn", "cancelled", step_id=turn_id)
        raise
    except Exception:
        office.step(run_id, "turn", "failed", step_id=turn_id)
        raise
```

### 스트리밍 응답일 때 (`stream=True`)

Open WebUI는 보통 스트리밍으로 요청합니다. 제너레이터 안에서는 `with office.span()` 대신 **같은 `step_id`로 `step()`을 직접 호출**하는 편이 안전합니다. 클라이언트가 중간에 연결을 끊으면 `GeneratorExit`나 `CancelledError`가 들어오는데, 이 경우를 `cancelled`로 구분해서 기록할 수 있습니다.

```python
async def stream_answer(run_id, turn_id, llm_stream):
    answer_id = uuid.uuid4().hex
    started = False
    status = "succeeded"
    try:
        async for chunk in llm_stream:
            delta = chunk.choices[0].delta if chunk.choices else None
            if delta and delta.content and not started:
                office.step(run_id, "answer", "started", step_id=answer_id,
                            parent_step_id=turn_id, label="답변 작성")
                started = True
            yield chunk
    except (GeneratorExit, asyncio.CancelledError):
        status = "cancelled"
        raise
    except Exception:
        status = "failed"
        raise
    finally:
        if started:
            office.step(run_id, "answer", status, step_id=answer_id, parent_step_id=turn_id)
        office.step(run_id, "turn", status, step_id=turn_id)
```

> `span()`은 `CancelledError`를 `failed`로 기록합니다(`BaseException`을 일괄 처리하기 때문). 취소가 잦은 구간이라면 위처럼 `step()`을 직접 쓰세요.

---

## 6. 도구 종류와 화면 구역

도구 등록부나 MCP 어댑터가 실제 도구의 역할을 알 때 `tool_kind`를 지정합니다. 이름이 바뀌거나 공급자가 교체돼도 같은 종류를 보내면 같은 구역이 반응합니다. 특정 도구의 목적지는 `web/public/manifest.json`의 `tool_routing`에서 지정할 수 있습니다.

```json
"tool_routing": {
  "legacy_mes_lookup": "terminal",
  "mcp:recipe_*": "library"
}
```

화면에서 `team.members[]`의 `tool_name_patterns[]`(정확한 이름 우선, `*` 패턴 지원)과 `tool_kinds[]`로 담당자를 찾습니다. 일치하는 담당자가 없으면 `id: "leader"`가 관제 데스크에서 처리합니다. 예를 들어 아래 항목을 [매니페스트](../web/public/manifest.json)의 `team.members[]`에 둘 수 있습니다.

```json
{
  "id": "query",
  "label": "쿼리 엔지니어",
  "badge": "SQL",
  "color": "#43c7ee",
  "desk": [-12, 0, 4.1],
  "tool_kinds": ["sql"],
  "tool_name_patterns": ["legacy_mes_lookup", "mcp:mes_*"]
}
```

`id`는 고유 값, `label`은 표시 이름, `badge`는 작업표의 짧은 표기, `color`는 강조색, `desk`는 `[x, y, z]` 좌표입니다. 명시적인 SQL은 항상 데이터 팹의 조회 장비로, 유효한 공정 인계는 해당 사무실 책상으로 갑니다. 그 외 작업 구역은 이름 라우팅(`tool_routing`), 종류(`tool_kind_routing`), 이전 도구명(`legacy_tool_routing`), 단계(`step_routing`) 순으로 결정합니다. 분석실의 경로 ID는 `glossary`, `catalog`, `library`, `structure`, `board`이며 데이터 팹 조회 장비는 `terminal`입니다.

리더 모델이 일반 도구 호출을 직접 실행합니다. 팀 위임은 그 호출의 시작과 결과를 배정 카드, 담당자 작업과 보고로 표현하는 시각화입니다. `handoff_to_engineer`는 공정 엔지니어 자식 실행을 호출합니다. `target_zone`과 같은 키를 가진 `team.members[]`의 사무실 책상에 인계가 도착합니다. 자식의 `tool_kind="sql"`은 같은 담당자가 가운을 입고 데이터 팹으로 이동하는 작업으로 표시합니다. 팀을 수정할 때는 매니페스트의 화면 설정을 편집합니다. 도구 이벤트는 기존 스키마로 전송합니다.

## 7. 보안·운영 규칙

1. 프롬프트, 문서 본문, tool 인자·결과, 예외 메시지는 전송 대상에서 제외합니다. `label`은 화면 표시용 제목(최대 160자)에 사용합니다. **`summary`는 오피스를 보는 모든 사람에게 표시됩니다.** 공개 가능한 짧은 일반 텍스트(최대 280자)만 사용하고, 고객명·실제 로트 식별자·사번·장비 로그 등 민감정보를 제거하세요. `artifact`의 식별자·요약·SQL 예시도 같은 기준으로 작성하세요.
2. 스키마에 없는 필드를 보내면 collector가 **422**로 거절합니다. emitter는 그 이벤트를 조용히 버리므로, 화면에 아무것도 안 나오면 8장의 curl 테스트로 확인하세요.
3. `Emitter`는 **프로세스당 하나**만 만드세요. 요청마다 만들면 스레드가 계속 늘어납니다.
4. gunicorn·uvicorn 워커가 여러 개여도 됩니다. 워커마다 Emitter가 하나씩 생기고, 같은 `run_id`는 한 워커 안에서만 처리되므로 문제없습니다.
5. collector는 상태를 메모리에만 보관합니다. 재시작하면 화면이 초기화됩니다(PoC 한계).

---

## 8. 연결 확인

```bash
# 1) collector 상태
curl -fsS http://127.0.0.1:8000/healthz            # {"ok":true}

# 2) 수동 이벤트 1건 (서버 연결 전 네트워크 확인용)
curl -sS -X POST http://127.0.0.1:8000/events -H 'Content-Type: application/json' -d '{
  "schema_version": 1, "event_id": "manual-1", "session_id": "test",
  "run_id": "LOT-TEST1", "step_id": "s1", "agent_id": "line-agent-1",
  "step_type": "tool", "status": "started", "tool_name": "mcp:mes_query",
  "tool_kind": "sql", "stage": 3, "artifact": {"kind": "sql", "title": "로트 집계 조회"},
  "occurred_at": "2026-12-07T05:00:00Z" }'

# 3) 스트림 관찰 (다른 터미널에서 Open WebUI로 질문을 보내 본다)
curl -N http://127.0.0.1:8000/stream
```

브라우저에서 `http://127.0.0.1:8000/`(빌드본) 또는 `http://127.0.0.1:5173/`(개발 서버)을 엽니다. SQL 이벤트로 클린룸 출입과 조회 상태가 표시되는지 확인합니다. 역할이 없는 이전 형식 이벤트는 단계와 도구 이름의 매핑으로 표시합니다.

## 9. 문제 해결

| 증상 | 확인할 것 |
|---|---|
| 화면에 아무것도 안 뜸 | 서버에서 collector 주소로 `curl /healthz`가 되는지. Docker라면 `127.0.0.1`이 아니라 `host.docker.internal` |
| 일부 이벤트만 보임 | 수동 POST로 422(필드 오류)·409(`run_id`의 session/agent 불일치)가 나는지 확인 |
| 로트가 완료되지 않음 | `turn`의 종료 상태를 **같은 `step_id`** 로 보냈는지 |
| 조회 후 담당자가 데이터 팹에 남음 | 다음 분석실 이벤트 또는 `turn` 종료가 왔는지, 동시 호출 중 열려 있는 SQL이 있는지 |
| 근거 카드가 없음 | 새 스키마를 실행하는 수집기인지, `artifact`가 2,048바이트 이하이고 검증을 통과하는지 |
| 로트 번호가 너무 김 | 3장의 `make_run_id`처럼 앞 8자리만 사용 |

## 10. 적용 체크리스트

- [ ] collector를 띄우고 서버에서 `/healthz` 접근 확인
- [ ] `emitter.py`를 복사하고 프로세스당 1회 초기화
- [ ] 요청마다 `run_id` 생성 (Open WebUI 헤더 또는 uuid)
- [ ] `turn` 시작·종료 (스트리밍이면 제너레이터 `finally`에서 종료)
- [ ] tool / MCP 디스패처를 `span(..., "tool", tool_call_id=tc.id)`로 감싸기
- [ ] (선택) LLM 호출 `thinking`, RAG `retrieval`, 검증 `verify`, 답변 `answer`
- [ ] `tool_kind`를 등록하고 `label`, `summary`, `artifact`와 표시용 식별자에서 민감정보를 제거
- [ ] Open WebUI에서 질문해 보고 화면에서 흐름 확인

## 11. 이상감지 분석 시나리오 연결

각 도구의 실제 실행 지점에서 분류, 시작, 종료를 계측합니다. 같은 호출의 시작과 종료에는 동일한 `step_id`와 `tool_call_id`를 사용합니다. 컬럼을 수정해 다시 호출하면 새 ID를 발급합니다. 실제 프롬프트, 문서 본문과 결과 행은 서버 내부에 보관하고 화면에는 공개 요약을 전송합니다.

| 분류 | 기본 단계 | 구역 | 공개 아티팩트 예 |
|---|---:|---|---|
| `glossary` | 1 질문 해석 | 용어 키오스크 | `{"kind":"glossary","title":"표준 용어","items":["본드 리프트 → BOND_LIFT"]}` |
| `catalog` | 2 데이터 탐색 | 데이터 카탈로그 서가 | `{"kind":"catalog","title":"fab.fdc_alarm_daily","items":["← fab.fdc_trace_raw","→ fab.anomaly_mart"],"metrics":{"freshness_hours":53}}` |
| `sql` | 3 조회 | 데이터 팹 조회 장비 | `{"kind":"sql","title":"일별 OOC 집계","sql":"SELECT process, ooc_count FROM fab.anomaly_mart WHERE day = ?","metrics":{"rows":2,"rows_scanned":300,"ms":56}}` |
| `rag` | 4 맥락 확인 | 문서 라이브러리 | `{"kind":"rag","title":"관련 변경 기록","items":["WB-03 캐필러리 교체 · 4M 변경 기록"],"metrics":{"score":0.89}}` |
| `structure` | 5 구조 연결 | 구조 분석 테이블 | `{"kind":"structure","title":"FBGA 제품 구조","items":["Au/Cu 와이어 [wire]","담당 공정 WIRE BOND"]}` |
| `handoff` | 7 공정 인계 | 사무실의 공정 담당 데스크 | `{"kind":"handoff","title":"공정 조사 인계","items":["WIRE BOND"]}` |

`stage`가 없으면 화면이 표의 기본 단계를 적용합니다. 혐의 판단은 `thinking`에 6, 리포트와 답변은 `report` 또는 `answer`에 8을 사용합니다. 구조에서 담당 공정을 연결할 때는 이벤트의 `target_zone="wire_bond"`처럼 공정 ID를 보내고, `items[0]` 끝의 대괄호에 구성품 ID를 넣습니다. 지원하는 ID는 `substrate`, `daf`, `die`, `wire`, `emc`, `solder_ball`, `test_socket`입니다. 카탈로그 계보는 `←`와 `→` 방향이 붙은 FQN을 보내면 읽기 쉽습니다. `freshness_hours`가 24시간을 넘으면 화면에 지연 경고가 켜집니다.

아티팩트의 필수 필드는 문자열 `kind`와 `title`입니다. `items`는 최대 6개의 문자열입니다. `metrics`의 `rows`와 `rows_scanned`는 음수가 아닌 정수입니다. `ms`와 `freshness_hours`는 음수가 아닌 유한한 수, `score`는 유한한 수를 사용합니다. `sql`은 최대 300자, `error`는 최대 160자입니다. 전체 객체는 공백 없는 UTF-8 JSON 기준 2,048바이트 이하여야 합니다. SQL은 값과 주석을 제거한 조회 예시를 사용하고 오류는 공개 가능한 정규화 코드만 보냅니다.

작업 전표와 상단 질문에는 부모 `turn`을 시작할 때 보낸 공개 `label`을 사용합니다. 최초 연결이 조사 종료 후이고 스냅샷의 최근 이벤트에서도 시작 제목이 사라졌다면 원래 질문을 복원할 수 없습니다. `answer`의 공개 `artifact.kind="verdict"`와 판정 제목으로 최종 도장을 표시합니다.

스토커 슬롯에는 `agent_office_world` 카탈로그의 테이블명이 지정되어 있습니다. 조회 시작 이벤트에 공개 SQL을 포함하면 OHT가 처음부터 해당 테이블의 FOUP를 운반합니다. SQL에서 확인할 수 없으면 아티팩트 제목에서 테이블명을 찾고, 둘 다 없으면 공용 캐리어를 사용합니다. 카탈로그의 테이블 제목과 `metrics.freshness_hours`를 함께 보내면 24시간을 넘긴 테이블의 보류 표시도 재현됩니다. 조회 종료 시 `metrics.rows`, `metrics.ms`를 보내면 장비에 결과가 표시됩니다.

### 실제 ClickHouse 연결 예

```python
async def run_query(office, run_id, turn_id, call, sql):
    fields = {
        "role": "analyst",
        "parent_step_id": turn_id,
        "step_id": call.id,
        "tool_call_id": call.id,
        "tool_name": call.function.name,
        "tool_kind": "sql",
        "stage": 3,
    }
    office.step(run_id, "tool", "started", **fields, label="ClickHouse 조회")
    try:
        result = await clickhouse.query(sql)
    except asyncio.CancelledError:
        office.step(run_id, "tool", "cancelled", **fields)
        raise
    except Exception:
        office.step(run_id, "tool", "failed", **fields, artifact={
            "kind": "sql", "title": "조회 실패", "error": "QUERY_ERROR · 스키마를 확인하세요",
        })
        raise
    else:
        office.step(run_id, "tool", "succeeded", **fields, artifact={
            "kind": "sql", "title": "일별 OOC 집계",
            "sql": "SELECT process, ooc_count FROM fab.anomaly_mart WHERE day = ?",
            "metrics": {"rows": result.row_count, "rows_scanned": result.rows_scanned, "ms": result.elapsed_ms},
        })
        return result
```

카탈로그로 돌아가 열을 확인하면 조회 → 탐색 → 조회 순서가 작업표에 찍힙니다. 서로 이어지는 SQL 호출은 담당자의 연속된 데이터 팹 입실로 집계합니다. 공정 담당자의 범위 제한 조회도 집계에 포함합니다. 도구 인자가 고정된 활동은 `span(..., tool_kind="catalog", stage=2, artifact=...)`로 시작·종료를 전송할 수 있습니다. 실행 후 통계와 근거를 알게 되는 도구는 예제처럼 종료 시점에 넣습니다.

### 공정 인계와 판정

공정 ID는 `die_attach`, `wire_bond`, `mold`, `final_test`입니다. 모델의 공정 인자를 검증하고 아래 예제의 SQL과 문서 검색은 서버에서 배정된 공정의 테이블·행과 문서로 제한합니다. 반려된 모델 출력 재시도는 자식 실행의 독립 단계로 기록합니다.

```python
office.handoff(run_id, "wire_bond", artifact={
    "kind": "handoff", "title": "공정 조사 인계", "items": ["WIRE BOND"],
})
engineer = office.child(run_id, "wire_bond")
with engineer.span("turn", label="WIRE BOND 조사") as child_turn:
    with engineer.span("tool", tool_kind="sql", parent_step_id=child_turn):
        evidence = await query_wire_bond_scope()
    report = await validate_process_report(evidence)
    engineer.report(
        "변경 이후 SPC 관리 상한 초과 3건",
        confirmed=report.confirmed,
        label="이상 확인" if report.confirmed else "이상 없음",
        parent_step_id=child_turn,
    )
```

자식에게는 `parent_run_id`, `role="engineer"`, `target_zone`이 붙습니다. 조사를 완료했으나 이상을 확인하지 못하면 `report`의 종료 상태를 `failed`로 보냅니다. 도구나 조사 실행 자체가 실패하면 해당 `tool`이나 자식 `turn`을 실패로 종료합니다.

상류 적재 지연과 최신 실측으로 데이터 이상을 판정했다면 인계 없이 부모의 답변에 판정을 남깁니다. 보고가 끝나면 부모 `turn`을 종료합니다.

```python
office.step(run_id, "answer", "succeeded", role="analyst", parent_step_id=turn_id,
            stage=8, artifact={"kind": "verdict", "title": "데이터 이상", "items": ["fab.fdc_trace_raw"]})
office.step(run_id, "turn", "succeeded", role="analyst", step_id=turn_id, stage=8)
```
