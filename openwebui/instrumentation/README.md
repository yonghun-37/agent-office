# 도구 실행 위치에서 실제 소요 시간과 조회 건수 보내기

도구 시작·완료와 분류만 필요하면 모델에 Filter를 붙여 사용합니다. 실제 서버 처리 시간이나 조회 건수가 필요한 도구에는 아래 방법 중 하나를 적용합니다. 이벤트를 받을 수집기 주소를 **도구 코드를 실행하는 프로세스**에 설정합니다.

```bash
export AGENT_OFFICE_COLLECTOR_URL=http://collector.internal:8790
```

기본 경로는 `/events`입니다. 전체 경로를 지정하는 기존 SDK 설정 `AGENT_OFFICE_URL`이 있으면 그 값이 우선합니다. 두 설정을 생략하면 전송을 끕니다. 주소는 모듈을 읽을 때 적용합니다. Open WebUI의 Filter Valve인 `COLLECTOR_URL`도 같은 수집기를 가리켜야 합니다. 외부 도구 서버와 Open WebUI가 다른 컨테이너라면 두 곳에서 접근할 수 있는 주소를 사용하세요.

**중복 방지**를 위해 Filter의 `RICH_TOOL_PATTERNS`에 직접 계측한 도구만 등록합니다. 예를 들어 Workspace 함수 `find_tables`, OpenAPI의 `equipment_count`, MCP 서버 `kb`의 `find_manual`을 계측했다면 다음 값을 사용합니다.

```json
["find_tables", "equipment_count", "kb:find_manual"]
```

도구 서버의 송신을 끄거나 헤더를 전달할 수 없으면 해당 항목을 목록에서 제거해 Filter 관찰을 다시 사용합니다. 로컬 함수에 전달되는 메타데이터와 외부 HTTP 헤더에는 제공자의 도구 호출 ID가 없습니다. 각 실행에 고유 ID를 발급해 시작과 종료를 묶고, 같은 도구의 재시도와 병렬 호출을 구분합니다.

## Workspace Python 도구

[office.py](office.py) 전체를 기존 Workspace 도구 파일의 모듈 수준에 복사하세요. 파일 상단의 Open WebUI 메타데이터와 `from __future__` import가 있으면 그 아래, `class Tools` 위에 붙입니다. 파이썬 표준 라이브러리만 사용합니다. 공개할 도구 메서드의 시그니처에 `__metadata__`를 추가하면 Open WebUI가 주입합니다.

```python
class Tools:
    @office_tool(kind="catalog", label="테이블 검색")
    async def find_tables(self, prefix: str, __metadata__: dict = None) -> list:
        """이름 접두사로 테이블을 찾습니다."""
        return await catalog.find_tables(prefix)   # 기존 구현
```

`@office_tool(kind=...)`은 `glossary`, `catalog`, `sql`, `rag`, `structure`, `handoff`를 인식합니다. 생략하거나 다른 값을 주면 일반 도구로 표시합니다. 전송하는 도구 이름은 128자, 공개 라벨은 160자로 제한합니다.

조회 건수까지 보내려면 아래처럼 데코레이터를 생략하고 본문에서 `office_step`을 사용합니다. `with` 블록은 일반 함수와 async 함수에서 모두 작동합니다.

```python
class Tools:
    async def equipment_count(self, group: str, __metadata__: dict = None) -> list:
        """장비 그룹별 집계 결과를 조회합니다."""
        with office_step(__metadata__, "equipment_count", tool_kind="sql", label="장비 집계") as step:
            rows = await database.count_by_group(group)  # 기존 구현
            step["rows"] = len(rows)
            return rows
```

`rows`, `rows_scanned`에는 0 이상의 정수를 넣을 수 있습니다. 업무 오류를 결과로 반환하는 코드는 `step["failed"] = True`로 표시할 수 있습니다. 데코레이터는 예외와 `{"error": "…"}` 형태의 오류 반환을 감지합니다. 예외와 취소는 호출자에게 그대로 전달합니다. 완료 아티팩트에는 경과 시간 `metrics.ms`가 들어갑니다. 도구 이름과 라벨에는 공개할 수 있는 고정 문자열을 사용하세요. 조회 값, SQL, 본문, 예외 내용은 이벤트에 복사하지 않습니다.

## OpenAPI와 HTTP MCP의 LOT 연결

Open WebUI 0.13.4에서 관리자가 설정한 서버 연결은 다음 두 방법으로 채팅·응답 ID를 보낼 수 있습니다.

1. **대상 도구 서버의 연결 설정에만** 다음 커스텀 헤더를 지정합니다. OpenAPI 호출과 MCP HTTP 연결의 헤더 생성 시 요청 메타데이터가 치환됩니다.

   ```json
   {
     "X-OpenWebUI-Chat-Id": "{{CHAT_ID}}",
     "X-OpenWebUI-Message-Id": "{{MESSAGE_ID}}"
   }
   ```

2. 기존 배포에서 Open WebUI 환경 변수 `ENABLE_FORWARD_USER_INFO_HEADERS=true`를 사용하는 경우, 사용자가 있고 메타데이터에 각 값이 있으면 같은 헤더가 자동으로 붙습니다. 이 설정은 사용자 정보도 전달하므로 신뢰한 대상에 사용합니다. 키 이름을 바꿨다면 `FORWARD_SESSION_INFO_HEADER_CHAT_ID`와 `FORWARD_SESSION_INFO_HEADER_MESSAGE_ID`를 수신 프로세스에도 동일하게 설정합니다.

`message_id`는 assistant 응답 메시지 ID입니다. 같은 채팅에서 매 응답마다 달라집니다. 현재 수집기와 Filter의 규약에 따라 `chat_id`를 세션으로 사용하고 응답 ID의 하이픈을 뺀 앞 8자리를 LOT에 사용합니다. 외부 서버는 두 값이 모두 있는 요청만 전송합니다. 브라우저에서 직접 호출하는 연결, stdio, 템플릿이 치환되지 않은 요청은 이 방식으로 연결할 수 없습니다. Workspace에서는 Filter가 같은 메타데이터에 부여한 `agent_office_message_id`도 사용할 수 있습니다. HTTP 헤더의 ID는 추적용이므로 도구 접근 권한은 서버의 기존 인증으로 확인하세요.

설치된 0.13.4의 `utils/tools.py`에서 `build_tool_server_headers`를 호출하는 OpenAPI 실행 경로와 `connect_mcp_server`를 확인했습니다. MCP HTTP 클라이언트는 생성한 헤더를 streamable HTTP 요청에 사용합니다. [헤더 템플릿](https://github.com/open-webui/open-webui/blob/v0.13.4/backend/open_webui/utils/headers.py) · [도구 서버 연결](https://github.com/open-webui/open-webui/blob/v0.13.4/backend/open_webui/utils/tools.py) · [MCP 클라이언트](https://github.com/open-webui/open-webui/blob/v0.13.4/backend/open_webui/utils/mcp/client.py)

### FastAPI OpenAPI 서버

[office.py](office.py)와 [external.py](external.py)를 외부 서버 프로젝트의 `office_instrumentation/`에 함께 복사합니다. 요청과 응답 본문을 건드리지 않는 ASGI 미들웨어이며, 등록한 HTTP 메서드와 고정 경로의 조합만 계측합니다. 경로 매개변수가 필요한 도구는 실제 핸들러에서 `office_step`으로 감쌀 수 있습니다.

```python
from fastapi import FastAPI
from office_instrumentation.external import OfficeOpenAPI

app = FastAPI()
app.add_middleware(OfficeOpenAPI, operations={
    ("POST", "/equipment/count"): {
        "name": "equipment_count", "tool_kind": "sql", "label": "장비 집계",
    },
})

@app.post("/equipment/count", operation_id="equipment_count")
async def equipment_count(group: str):
    return await database.count_by_group(group)
```

HTTP 4xx·5xx 응답과 예외는 실패로 표시합니다. 응답 본문 전송까지 포함해 측정하므로 스트리밍 응답은 마지막 본문을 보낸 뒤 완료됩니다.

### Python MCP SDK의 FastMCP 서버

같은 두 파일을 MCP 서버로 복사합니다. 아래 예제는 Python SDK 1.x의 `mcp.server.fastmcp` API입니다. HTTP 전송에서 FastMCP가 주입한 `Context`로 해당 호출의 헤더를 읽습니다. 서버 등록 데코레이터를 바깥에 두고, 컨텍스트 매개변수가 `ctx`가 아니면 `context_parameter`로 이름을 지정합니다.

```python
from mcp.server.fastmcp import Context, FastMCP
from office_instrumentation.external import office_mcp_tool

mcp = FastMCP("kb")

@mcp.tool()
@office_mcp_tool(tool_kind="rag", label="매뉴얼 검색")
async def find_manual(term: str, ctx: Context) -> str:
    return await library.find_manual(term)

if __name__ == "__main__":
    mcp.run(transport="streamable-http")
```

SDK 1.30.0의 HTTP 전송에서 `list_tools`가 `term`만 공개하고 `call_tool` 실행 중 전달된 두 헤더로 같은 LOT에 시작·성공 이벤트가 기록되는 것을 확인했습니다. Open WebUI 쪽 MCP 클라이언트와 회사 MCP 서버는 서로 다른 프로세스에서 각각의 SDK를 사용합니다.

전송은 모듈 인스턴스당 데몬 스레드 하나와 최대 256건의 큐를 사용합니다. 도구 실행 경로는 네트워크와 큐 여유 공간을 기다리지 않습니다. 큐 포화, 수집기 오류 또는 프로세스 종료로 개별 이벤트가 유실될 수 있습니다.
