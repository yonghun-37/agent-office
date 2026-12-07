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
| 요청 수신 ~ 응답 완료 전체 | `turn` | RECEIVING → (완료 시) SHIPPING | 시작에 `started`, 끝에 `succeeded`/`failed`/`cancelled` |
| 문서 검색·RAG·벡터 검색 | `retrieval` | AOI | `span` |
| LLM 호출(다음 행동 결정) | `thinking` | WIRE BOND | `span` |
| tool / MCP 호출 1건 | `tool` | EQUIP CELL (`tool_routing`으로 변경 가능) | `span`, `tool_call_id`에 OpenAI `tool_call.id` |
| 최종 답변 생성(스트리밍) | `answer` | MOLD | 첫 토큰에 `started`, 끝에 `succeeded` |
| 자체 검증·가드레일·평가 | `verify` | FINAL TEST (수율 집계에 사용) | `span`. 실패하면 `failed` |
| 사용자 입력·승인 대기 | `user_input` | RECEIVING | `waiting` → 이후 종료 상태 |

- `status`에 쓸 수 있는 값: `started`, `running`, `waiting`, `succeeded`, `failed`, `cancelled`
- 수율 = `verify` 중 `succeeded` 수 ÷ (`succeeded` + `failed`) 수
- 실제로 하지 않는 단계는 보내지 않아도 됩니다. 처음에는 `turn`과 `tool`만 보내도 화면이 동작합니다.

---

## 5. 전체 예제 — tool-calling 루프

OpenAI SDK 형태의 일반적인 루프를 예로 들었습니다. **`office.` 로 시작하는 줄과 `with office.span(...)`만** 추가된 코드입니다.

```python
import asyncio, json, uuid
from office import office

MCP_TOOLS = {"mes_query", "spc_lookup"}          # MCP에서 온 도구 이름
MAX_ROUNDS = 8

def office_tool_name(name: str) -> str:
    # 화면 라우팅용 이름. manifest.json의 tool_routing 패턴("mcp:*")과 맞춥니다.
    return f"mcp:{name}" if name in MCP_TOOLS else name

async def run_agent(messages, run_id):
    turn_id = uuid.uuid4().hex
    office.step(run_id, "turn", "started", step_id=turn_id, label="요청 접수")
    try:
        # (선택) RAG
        with office.span(run_id, "retrieval", parent_step_id=turn_id, label="사내 문서 검색"):
            context = await search_documents(messages)

        for round_no in range(MAX_ROUNDS):
            with office.span(run_id, "thinking", parent_step_id=turn_id,
                             label=f"다음 행동 결정 ({round_no + 1})"):
                resp = await llm.chat.completions.create(
                    model=MODEL, messages=messages, tools=TOOLS)
            msg = resp.choices[0].message
            if not msg.tool_calls:
                break
            messages.append(msg)

            async def run_one(tc):
                with office.span(run_id, "tool",
                                 tool_name=office_tool_name(tc.function.name),
                                 tool_call_id=tc.id,
                                 parent_step_id=turn_id,
                                 label=f"{tc.function.name} 실행"):
                    return tc, await dispatch_tool(tc)      # 기존 tool/MCP 디스패처

            # 병렬 호출: 화면에서는 모두 끝날 때까지 EQUIP CELL에 머뭅니다.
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

## 6. tool·MCP 이름과 화면 구역

도구별로 서 있을 장비를 바꾸고 싶으면 **서버 코드는 그대로 두고** `web/public/manifest.json`의 `tool_routing`만 수정합니다.

```json
"tool_routing": {
  "mcp:mes_query": "equip",
  "search_spec_db": "aoi",
  "mcp:*": "equip"
}
```

- 조회 순서: **정확히 일치하는 이름 → 선언 순서대로 `*` 패턴 → `step_routing.tool`**
- 구역 ID: `receiving`, `aoi`, `equip`, `wire_bond`, `mold`, `final_test`, `shipping`

---

## 7. 보안·운영 규칙

1. 프롬프트, 문서 본문, tool 인자·결과, 예외 메시지는 전송 대상에서 제외합니다. `label`은 화면 표시용 제목(최대 160자)에 사용합니다. **`summary`는 오피스를 보는 모든 사람에게 표시됩니다.** 공개 가능한 짧은 일반 텍스트(최대 280자)만 사용하고, 고객명·실제 로트 식별자·사번·장비 로그 등 민감정보를 제거하세요.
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
  "occurred_at": "2026-12-07T05:00:00Z" }'

# 3) 스트림 관찰 (다른 터미널에서 Open WebUI로 질문을 보내 본다)
curl -N http://127.0.0.1:8000/stream
```

브라우저에서 `http://127.0.0.1:8000/`(빌드본) 또는 `http://127.0.0.1:5173/`(개발 서버)을 엽니다. 역할을 생략한 실행은 RECEIVING에서 SHIPPING까지, 아래 방식으로 연결한 이상감지 실행은 ANALYSIS ROOM에서 답변 전달까지 진행됩니다.

## 9. 문제 해결

| 증상 | 확인할 것 |
|---|---|
| 화면에 아무것도 안 뜸 | 서버에서 collector 주소로 `curl /healthz`가 되는지. Docker라면 `127.0.0.1`이 아니라 `host.docker.internal` |
| 일부 이벤트만 보임 | 수동 POST로 422(필드 오류)·409(`run_id`의 session/agent 불일치)가 나는지 확인 |
| 로트가 SHIPPING으로 안 감 | `turn`의 종료(`succeeded`)를 **같은 `step_id`** 로 보냈는지 |
| 캐릭터가 EQUIP CELL에서 안 떠남 | 병렬 tool 중 종료 이벤트가 빠진 호출이 있는지. 모든 tool span이 끝나야 이동합니다 |
| 로트 번호가 너무 김 | 3장의 `make_run_id`처럼 앞 8자리만 사용 |

## 10. 적용 체크리스트

- [ ] collector를 띄우고 서버에서 `/healthz` 접근 확인
- [ ] `emitter.py`를 복사하고 프로세스당 1회 초기화
- [ ] 요청마다 `run_id` 생성 (Open WebUI 헤더 또는 uuid)
- [ ] `turn` 시작·종료 (스트리밍이면 제너레이터 `finally`에서 종료)
- [ ] tool / MCP 디스패처를 `span(..., "tool", tool_call_id=tc.id)`로 감싸기
- [ ] (선택) LLM 호출 `thinking`, RAG `retrieval`, 검증 `verify`, 답변 `answer`
- [ ] `label`, `summary`와 화면에 표시되는 실행 식별자에 민감정보가 없는지 확인
- [ ] Open WebUI에서 질문해 보고 화면에서 흐름 확인

## 11. 이상감지 분석 시나리오 연결

Open WebUI에서 “오늘 이상감지 이력 분석해줘”를 보내면 OpenAI 호환 서버가 분석가 실행을 시작합니다. 이력 도구의 실제 디스패치 지점에서 `role="analyst"`를 지정합니다. `mcp:fdc_alarm_history`와 `mcp:spc_ooc_query`는 데이터 월, `mcp:mes_lot_history`는 데스크로 연결됩니다. 아래 예제의 서버 함수는 기존 LLM 호출부와 도구 디스패처에 연결합니다.

### 분석가 도구와 1차 소견

```python
async def dispatch_history(run_id, turn_id, tc):
    with office.span(run_id, "tool", role="analyst", parent_step_id=turn_id,
                     tool_name=f"mcp:{tc.function.name}", tool_call_id=tc.id):
        return await dispatch_tool(tc)

# 공개할 수 있는 1차 소견이 확정된 시점에 기록합니다.
office.step(run_id, "thinking", "succeeded", role="analyst", parent_step_id=turn_id,
            label="의심 공정 순위", summary="1. WIRE BOND 62%\n2. MOLD 21%")
```

### 공정 조사 위임 도구

분석가 LLM에 아래 함수를 OpenAI `tools` 항목으로 등록합니다. LLM이 `handoff_to_engineer(process, finding)`을 호출하면 서버가 공정 ID를 검증하고, 공정별 엔지니어 서브에이전트를 실행합니다. 여러 공정의 tool call은 병렬로 처리하고 결과를 각 `tool_call_id`로 모델에 반환합니다.

```python
HANDOFF_TOOL = {
    "type": "function",
    "function": {
        "name": "handoff_to_engineer",
        "description": "이상 원인 가설을 공정 엔지니어에게 전달해 조사합니다.",
        "parameters": {
            "type": "object",
            "properties": {
                "process": {"type": "string", "enum": ["wire_bond", "mold", "final_test"]},
                "finding": {"type": "string", "description": "공정별 초기 원인 가설"},
            },
            "required": ["process", "finding"],
            "additionalProperties": False,
        },
    },
}

ENGINEER_TOOLS = {
    "wire_bond": ("equipment_log", "recipe_diff", "spc_chart"),
    "mold": ("equipment_log", "recipe_diff", "spc_chart"),
    "final_test": ("equipment_log", "spc_chart"),
}

async def handoff_to_engineer(run_id, process, finding):
    tool_names = ENGINEER_TOOLS[process]   # 허용된 공정만 실행
    office.handoff(run_id, process)        # finding은 서버 내부 인자로 전달
    engineer = office.child(run_id, process)
    with engineer.span("turn", label="공정 조사") as child_turn:
        async def dispatch_engineer_tool(tc):
            name = tc.function.name
            if name not in tool_names:
                raise ValueError("Unsupported engineer tool")
            with engineer.span("tool", tool_name=f"mcp:{name}", tool_call_id=tc.id,
                               parent_step_id=child_turn):
                return await dispatch_process_tool(process, tc)

        result = await run_process_agent(process, finding, tool_names, dispatch_engineer_tool)
        engineer.report(
            make_public_summary(result),  # 비민감 내용만 추출해 280자 이내로 작성
            confirmed=result.confirmed,
            label="이상 확인" if result.confirmed else "이상 없음",
            parent_step_id=child_turn,
        )
        return result
```

`office.handoff()`는 공정별 완료 이벤트를 큐에 넣습니다. 화면은 LOT 운반을 재생하고, 먼저 도착한 리포트는 화면의 인계가 끝난 뒤 표시합니다. 인계의 시작과 종료를 직접 기록하려면 같은 `step_id`로 `step(..., "handoff", ...)`을 호출하거나 `span(..., "handoff", role="analyst", target_zone=process)`를 사용합니다. `office.child()`는 새 실행 ID를 만들고 같은 큐를 사용합니다. 원하면 `run_id=`로 고유한 자식 ID를 지정할 수 있습니다. 자식의 단계에는 `role="engineer"`, `agent_id="eng-<process>"`, `parent_run_id`, `target_zone`이 자동으로 붙습니다. `confirmed=False`는 조사를 마쳤으나 이상이 확인되지 않은 경우에 사용합니다. 도구나 조사 실행이 실패하면 해당 `tool` 또는 `turn`의 실패를 보냅니다.

### 리포트 취합과 최종 응답

서버가 최종 응답에 반영할 공정 조사를 모두 기다립니다. 아래 `deliver_answer()`는 기존 OpenAI 호환 응답 전송부입니다. 스트리밍 응답에서는 5장의 `finally` 패턴에 `role="analyst"`를 추가하고 마지막 청크를 전송한 뒤 부모 실행을 종료합니다.

```python
with office.span(run_id, "turn", role="analyst", label="이상감지 이력 분석") as turn_id:
    # 기존 LLM 루프에서 이력 도구와 1차 소견을 처리한 후 위임 요청을 받습니다.
    handoff_message = await get_handoff_message(messages, run_id, turn_id)
    handoff_calls = handoff_message.tool_calls
    messages.append(handoff_message)
    results = await asyncio.gather(*(
        handoff_to_engineer(run_id, **json.loads(tc.function.arguments))
        for tc in handoff_calls
    ), return_exceptions=True)
    for tc, result in zip(handoff_calls, results):
        messages.append({
            "role": "tool", "tool_call_id": tc.id,
            "content": format_engineer_tool_result(result),
        })
    with office.span(run_id, "answer", role="analyst", parent_step_id=turn_id,
                     label="공정 리포트 취합"):
        answer = await consolidate_reports(messages)
        await deliver_answer(answer)
```

`format_engineer_tool_result()`는 서버의 모델 입력용 포맷터입니다. 조사 오류가 있으면 모델에 해당 공정의 조사 실패를 알립니다. 화면에 공개할 요약은 `make_public_summary()`에서 별도로 작성합니다.
