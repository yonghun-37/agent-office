# Open WebUI 에이전트 단계 시각화 조사

**권장 구조는 Pipe, Tool, 외부 에이전트가 실제 작업 경계에서 단계 이벤트를 발행하고, 별도 수집기가 가상 오피스에 SSE로 전달하는 방식입니다.** Open WebUI 채팅에는 같은 단계에서 `status`를 보내고, Open WebUI가 직접 실행하는 내장 도구나 RAG처럼 계측 지점을 소유하지 않는 경우에는 Filter와 Socket.IO 신호로 보완합니다.

**검증 기준**은 2026년 12월 7일 기준 GitHub 최신 안정 릴리스 **`v0.13.5`**, 커밋 `926f826`, 공개일 2026년 11월 25일입니다. 공식 문서와 해당 태그의 소스를 대조했습니다. 실제 인스턴스에서의 종단 간 동작은 **미검증**입니다. [최신 안정 릴리스](https://github.com/open-webui/open-webui/releases/tag/v0.13.5) · [GitHub 릴리스 API](https://api.github.com/repos/open-webui/open-webui/releases/latest)

## 1. 단계 이벤트를 포착하는 경로

| 경로 | 포착할 수 있는 신호와 한계 |
|---|---|
| **Pipe Function 및 네이티브 Python Tool** | 자신이 실행하는 모델 호출, 검색, 도구 실행, 답변 스트리밍, 입력 대기, 실패를 코드의 시작·종료 지점에서 직접 기록할 수 있습니다. `__event_emitter__`는 채팅에 단방향 이벤트를 보내고, `__event_call__`은 브라우저의 응답을 기다립니다. `__metadata__`, `__user__`, `__chat_id__`, `__message_id__`를 상관관계에 활용할 수 있습니다. 전용 `__session_id__` 인자는 Pipe에서 지원되고 Filter는 메타데이터를 읽습니다. [예약 인자](https://docs.openwebui.com/features/extensibility/plugin/development/reserved-args/) · [Pipe 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/functions.py#L200-L244) |
| **Filter Function** | `inlet()`은 턴 시작에 한 번, `request()`는 공급자 호출 직전에 매번, `stream()`은 스트리밍 청크마다, `outlet()`은 최종 응답 후 한 번 실행됩니다. Native 도구 루프에서는 `request()`와 `stream()`이 반복됩니다. 도구 호출 델타, 첫 응답 텍스트, RAG 전처리 후 공급자에게 넘어가는 내용을 관찰할 수 있습니다. 청크로는 도구가 실제 실행에 들어간 시각까지 확정할 수 없습니다. 기본 문서 사전 로딩은 `inlet()` 이후에 실행되고, 제목 생성 등 내부 작업은 일반 Filter를 거치지 않습니다. 직접 API 호출의 `outlet()`은 기본 활성화된 `ENABLE_API_OUTLET_FILTERS`에 따르며, 세션 없는 호출에서는 UI emitter 가용성이 훅마다 다릅니다. [Filter 문서](https://docs.openwebui.com/features/extensibility/plugin/functions/filter/) · [스트림 훅 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/utils/middleware.py#L4618-L4659) |
| **Native function calling** | Open WebUI가 도구를 실행하는 경로에서는 `chat:completion`의 `data.output`에 `function_call`과 `function_call_output`이 나타납니다. `call_id`, 도구 이름, 상태로 연결하고 스냅샷을 비교하면 도구 요청, 승인 대기, 결과를 구분할 수 있습니다. 공급자의 `delta.tool_calls`는 도구 요청 신호입니다. API 호출자가 `tools`를 직접 보내면 서버 측 도구 해석을 건너뛰며, Native API 요청에 `chat_id`와 `id`가 없으면 호출자가 미실행 `tool_calls`를 받는 경로가 있습니다. Legacy는 별도의 모델 호출로 도구를 선택하는 단일 라운드 방식입니다. [서버 측 도구 호출 API](https://docs.openwebui.com/reference/server-side-tool-calling/) · [Native 실행 루프 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/utils/middleware.py#L5476-L5704) |
| **Open WebUI 내장 RAG·웹 검색** | 일부 경로의 `status.data.action`, 예를 들어 `knowledge_search`나 웹 검색 진행 상태, 그리고 `source`·`citation`으로 관찰할 수 있습니다. Native 모드에서 지식 검색을 도구로 실행한다면 도구 호출과 결과도 활용할 수 있습니다. 인용 도착은 근거가 전달됐다는 신호이며, 검색 시작·종료나 성공 여부는 별도 경계에서 확보해야 합니다. [검색 상태 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/utils/middleware.py#L1240-L1339) · [지식 검색 상태 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/utils/middleware.py#L2190-L2213) · [Filter의 RAG 처리 순서](https://docs.openwebui.com/features/extensibility/plugin/functions/filter/) |
| **별도 Pipelines 서버** | Pipeline의 `pipe()`와 원격 Filter의 `inlet()`·`outlet()`에서 자체 이벤트를 발행할 수 있습니다. Open WebUI는 원격 Filter에 `{user, body}`를 HTTP로 전달하므로 프로세스 내부 Python 콜백은 주입되지 않습니다. Pipeline 모델이 반환하는 SSE도 아래의 버전별 UI 이벤트 경로를 활용할 수 있습니다. 공식 문서는 Pipelines를 레거시로 분류하고 신규 배포에는 내장 Pipe·Filter를 안내합니다. [Pipelines 공식 안내](https://docs.openwebui.com/features/extensibility/pipelines/tutorials/) · [원격 Filter 라우터](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/routers/pipelines.py#L51-L149) · [Pipelines 서버 소스](https://github.com/open-webui/pipelines/blob/main/main.py) |
| **외부 OpenAI 호환 모델 서버** | 외부 서버가 에이전트 루프를 소유하면 서버 내부의 검색·도구·모델 호출을 직접 발행할 수 있습니다. Open WebUI 연결별 커스텀 헤더에서 `{{CHAT_ID}}`, `{{MESSAGE_ID}}`, 필요 시 `{{USER_ID}}`를 전달해 연계할 수 있습니다. Open WebUI 측에서만 관찰하면 공급자가 노출하는 텍스트·도구·reasoning 이벤트 범위로 제한됩니다. [헤더 치환 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/utils/headers.py#L110-L140) · [공급자 프록시 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/routers/openai.py#L1420-L1539) |
| **외부 OpenAPI·MCP Tool** | 자체 서비스에서 시작·진행·종료를 발행할 수 있습니다. Open WebUI 채팅에도 표시하려면 `POST /api/v1/chats/{chat_id}/messages/{message_id}/event`에 `{type, data}`를 보낼 수 있습니다. 채팅 소유자 또는 `ENABLE_ADMIN_CHAT_ACCESS`가 허용된 관리자 인증이 필요합니다. 전역 도구 서버는 연결별 ID 헤더를 쓸 수 있으며, `ENABLE_FORWARD_USER_INFO_HEADERS`는 이름·이메일 등도 전달할 수 있습니다. 사용자 추가 OpenAPI 서버는 브라우저가 직접 호출하므로 헤더 조건이 다릅니다. MCP 사용자 입력 요청인 elicitation은 소스에서 확인했습니다. MCP `notifications/progress`의 채팅 상태 자동 변환은 **미검증**입니다. [외부 도구 이벤트](https://docs.openwebui.com/features/extensibility/plugin/development/events/#external-tool-events) · [REST 권한 검사](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/routers/chats.py#L1629-L1678) · [MCP 클라이언트 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/utils/mcp/client.py#L75-L165) |

### 채팅 이벤트와 Socket.IO

- **`__event_emitter__`**는 `{"type":"status","data":{"description":"문서 검색 중","done":false}}` 같은 이벤트를 보냅니다. `source`·`citation`은 근거, `message`·`chat:message:delta`는 본문 추가, `replace`·`chat:message`는 본문 교체에 쓰입니다. `files`, `embeds`, `notification`, `chat:message:error`도 있습니다. 저장된 채팅에서 어떤 이벤트가 DB에 반영되는지는 타입에 따라 다릅니다. Pipe의 답변은 `return`·`yield`로 전달하고, 진행 표시에는 `status`를 쓰는 편이 본문 중복이나 Native 모드의 덮어쓰기를 피하기 쉽습니다. 임의 타입도 소켓으로 전달할 수 있지만 기본 UI 렌더링과 저장은 타입별 구현에 따릅니다. [이벤트 문서](https://docs.openwebui.com/features/extensibility/plugin/development/events/) · [저장 처리 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/socket/main.py#L1545-L1628)
- **`__event_call__`**은 `input`, `confirmation`, `execute` 등에 대한 브라우저 응답을 기다립니다. 입력 대기 애니메이션은 호출 직전에 발행하고 응답·취소·타임아웃을 각각 기록하면 됩니다. 일반 호출의 대기 시간은 `WEBSOCKET_EVENT_CALLER_TIMEOUT`으로 제한할 수 있고, 일부 승인·elicitation 경로에는 자체 제한이 있습니다. 브라우저 연결이 없는 실행은 동일한 상호작용을 전제할 수 없습니다. [이벤트 호출 구현](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/socket/main.py#L1643-L1748)
- **Socket.IO를 직접 구독**할 수 있습니다. `v0.13.5`는 `/ws/socket.io`에서 로그인 세션 JWT로 인증하고, 수신 채널은 **`events`**, 채팅 이벤트 구조는 `{chat_id, message_id, data: {type, data}}`입니다. 일반 채팅은 `user:<id>` 방으로 전달됩니다. 공유 채팅에는 권한 확인을 거친 채팅 방으로 일부 이벤트만 전달되며 임시 채팅과 응답을 기다리는 콜백은 세션 단위로 라우팅됩니다. REST API 키와 Socket.IO 로그인 JWT는 용도가 다릅니다. 2025년 `v0.6.31` 소스에는 `chat-events`가 있으므로 이전 버전 예제의 채널명을 그대로 사용하면 최신 버전에서 이벤트를 놓칩니다. Channels의 모델 답변에서는 플러그인 이벤트 중 `files`와 `chat:message:error`만 효과가 있습니다. [Socket.IO API 문서](https://docs.openwebui.com/reference/api-flow/) · [v0.13.5 소켓 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/socket/main.py#L1449-L1544) · [v0.6.31 소켓 소스](https://github.com/open-webui/open-webui/blob/v0.6.31/backend/open_webui/socket/main.py#L600-L707) · [Channels 이벤트 제한](https://docs.openwebui.com/features/extensibility/plugin/development/events/)
- **공급자 SSE에서 UI로 보내는 경로**도 있습니다. `v0.13.5`의 채팅 스트림 처리기는 UI emitter가 있는 경로에서 SSE JSON의 최상위 `event`를 emitter에 전달합니다. 예시 프레임은 `data: {"event":{"type":"status","data":{"description":"문서 검색 중","done":false}}}`입니다. SSE의 `event:` 필드와는 별개이며, OpenAI 호환 표준의 이식 가능한 기능으로 가정하면 안 됩니다. UI emitter가 없는 HTTP 스트리밍 경로는 응답 스트림으로 처리됩니다. 소스에서 분기를 확인했으며, Pipelines·외부 서버·프록시를 연결한 실제 전송은 **미검증**입니다. [채팅 SSE 처리 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/utils/middleware.py#L4620-L4659) · [HTTP 스트림 경로](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/utils/middleware.py#L6173-L6247)

### 웹훅과 관측 도구

| 경로 | 가상 오피스에서의 용도 |
|---|---|
| **관리자 Event Webhook / Event Function** | 시스템 이벤트 카탈로그를 구독합니다. `chat.finished`, `chat.failed`는 턴 종료·실패 보완 신호로 쓸 수 있습니다. `message.event_received`는 위 REST 이벤트 엔드포인트에서 별도로 발생하며 카탈로그 이벤트 데이터에 `chat_id`와 `event_type`이 들어갑니다. 일반 `__event_emitter__` 호출 전체를 받는 웹훅 구독은 확인되지 않았습니다. Event Function은 같은 시스템 이벤트에 서버 내부 Python으로 반응합니다. [Event Function](https://docs.openwebui.com/features/extensibility/plugin/functions/event/) · [이벤트 카탈로그 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/events.py#L198-L266) · [REST 이벤트 발행 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/routers/chats.py#L1657-L1677) |
| **사용자 Webhook / Channel Webhook / Channel App** | 사용자 웹훅은 응답 완료 등 알림용이고, Channel Webhook은 외부에서 채널로 메시지를 넣는 경로입니다. Channel App은 가입한 채널의 메시지 이벤트를 받을 수 있지만 모델 응답의 `channel.message.updated`는 완료 후 한 번 전달됩니다. [웹훅 문서](https://docs.openwebui.com/features/administration/webhooks/) · [Channel App 이벤트](https://docs.openwebui.com/features/channels/building-apps/) |
| **OpenTelemetry** | 내장 OTLP 트레이스·메트릭·로그 내보내기를 지원합니다. `ENABLE_OTEL`과 필요한 신호별 설정을 켜면 FastAPI·HTTP 클라이언트·DB·Redis 등 인프라를 관측할 수 있습니다. 트레이스는 `BatchSpanProcessor`로 내보냅니다. 원하는 검색·도구 단계에 커스텀 span을 추가해 장애와 지연을 분석하기에 적합합니다. 내장 설정이 모든 에이전트 단계를 자동으로 생성하거나 즉시 전달하는 동작은 **미검증**입니다. [OpenTelemetry 문서](https://docs.openwebui.com/reference/monitoring/otel/) · [트레이스 설정 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/utils/telemetry/setup.py) |
| **Langfuse** | 공식 통합은 Open WebUI 내부 Filter입니다. `inlet()`에서 generation을 열고 `outlet()`에서 답변·사용량과 함께 닫습니다. 채팅 ID로 세션을 묶으며, 기본 예제는 프롬프트·응답과 사용자 이메일도 보냅니다. 세부 검색·도구 단계는 실행 지점에서 추가 계측해야 합니다. 사내망에서는 자체 호스팅이 가능하며, 공식 가이드는 Open WebUI의 OTel 의존성과의 호환을 위해 Python SDK 3을 사용합니다. [Langfuse 공식 통합 가이드](https://docs.openwebui.com/tutorials/integrations/monitoring/langfuse/) |

## 2. 외부 시각화로 전달하는 방법

| 방식 | 장점 | 비용과 한계 |
|---|---|---|
| **Pipe·Tool·외부 서버 → 수집기 HTTP POST → 브라우저 SSE** | 서버 인증과 브라우저 구독 권한을 수집기에 모을 수 있습니다. 단방향 애니메이션에 적합하고 단일 배포로 시작할 수 있습니다. | 단계마다 수집기 응답을 기다리면 채팅 지연이 늘어납니다. 제한된 송신 큐, 짧은 타임아웃, 중복 제거를 두고, 재연결 시 마지막 이벤트 ID에 맞춰 재생하거나 현재 상태를 내려줍니다. [SSE 표준](https://html.spec.whatwg.org/multipage/server-sent-events.html) |
| **생산자 → 수집기 WebSocket / 수집기 → 브라우저 WebSocket** | 장시간 연결이나 양방향 제어가 필요한 경우 적합합니다. 생산자가 수집기의 WebSocket 서버에 직접 연결할 수 있습니다. SSE를 쓸 경우에는 수집기가 구독자에게 스트림을 열고 생산자는 POST 또는 브로커로 공급하는 구성이 단순합니다. | 연결 재수립, 인증 갱신, 흐름 제어, 재전송을 설계해야 합니다. 상태 표시만 필요하면 SSE 쪽의 연결 계약이 작습니다. [Socket.IO 전달 보장](https://socket.io/docs/v4/delivery-guarantees/) · [SSE 표준](https://html.spec.whatwg.org/multipage/server-sent-events.html) |
| **사이드카 수집기** | Open WebUI 옆에 수집기를 띄우고 기존 모델에는 Filter나 사용자 권한의 Socket.IO 구독을 붙일 수 있습니다. 모델을 변경하기 어려울 때 유용합니다. | 소켓 구독 범위는 인증된 사용자의 이벤트와 접근 가능한 방에 따릅니다. 화면용 스냅샷에서 재구성한 단계는 추정으로 표시하고, 재접속 공백과 버전별 페이로드 변경을 처리해야 합니다. [Open WebUI 소켓 API](https://docs.openwebui.com/reference/api-flow/) |
| **별도 Redis Pub/Sub 또는 Streams** | 여러 Pipe·도구·모델 서버가 같은 이벤트를 여러 수집기에 배포할 수 있습니다. Pub/Sub은 순간 상태 전파에, Streams는 보존·재생이 필요한 경우에 적합합니다. | Pub/Sub은 구독이 끊긴 동안의 메시지를 잃습니다. Streams에는 보존 정책과 재처리 시 중복 제거가 필요합니다. Open WebUI의 `WEBSOCKET_MANAGER=redis`는 자체 Socket.IO 라우팅에 쓰이므로 가상 오피스는 별도 키 공간과 ACL을 사용합니다. [Redis Pub/Sub](https://redis.io/docs/latest/develop/interact/pubsub/) · [Redis Streams](https://redis.io/docs/latest/develop/data-types/streams/) · [Open WebUI 스케일링](https://docs.openwebui.com/getting-started/advanced-topics/scaling/) |

## 3. Open WebUI 내부에 넣는 방법

| 방식 | 가능한 범위 |
|---|---|
| **Rich UI iframe** | Pipe나 Tool이 `embeds` 이벤트로 URL 또는 HTML을 응답에 붙일 수 있습니다. `replace: true`는 동일 메시지에 이전 embed가 쌓이는 것을 막습니다. 실시간 위젯은 iframe을 한 번 열고 내부에서 오피스 SSE를 구독하는 방식이 적합합니다. Python Tool은 `Content-Disposition: inline`인 `HTMLResponse`를 반환할 수 있고, citation의 embed URL은 클릭 시 Preview 패널에서 열 수 있습니다. [Rich UI 문서](https://docs.openwebui.com/features/extensibility/plugin/development/rich-ui/) · [embeds 이벤트 문서](https://docs.openwebui.com/features/extensibility/plugin/development/events/#embeds-or-chatmessageembeds) |
| **Artifacts / Visualizations** | 모델이 출력하는 HTML·SVG의 미리보기와 대화별 시각화에 적합합니다. Artifacts의 `srcdoc` iframe과 내장 Visualizations에는 샌드박스 제약이 적용되며 `IFRAME_CSP`로 네트워크 등을 제한할 수 있습니다. 여러 채팅에 걸쳐 계속 켜져 있어야 하는 오피스의 경우 별도 페이지나 URL iframe 쪽이 표시 수명 주기를 관리하기 쉽습니다. [Artifacts 문서](https://docs.openwebui.com/features/chat-conversations/chat-features/code-execution/artifacts/) · [Visualizations 릴리스](https://github.com/open-webui/open-webui/releases/tag/v0.13.4) |
| **MCP Apps** | `v0.13.0`부터 MCP Tool이 `ui://` 리소스를 선언하면 실행 후 채팅에 인터랙티브 앱을 표시할 수 있습니다. iframe의 외부 연결은 선언된 CSP에 따르고, 앱이 요청하는 도구 호출에는 사용자 확인이 필요합니다. 해당 도구가 실행되기 전부터 보여 줄 상시 위젯에는 별도의 시작 경로가 필요합니다. [MCP Apps 문서](https://docs.openwebui.com/features/extensibility/mcp/#mcp-apps) · [v0.13.0 릴리스](https://github.com/open-webui/open-webui/releases/tag/v0.13.0) |
| **상시 커스텀 사이드바** | 임의 패널을 등록하는 공식 플러그인 API는 **미검증**입니다. 확인된 확장 지점으로는 메시지 내 Rich UI와 클릭으로 여는 Preview 패널이 있습니다. 전역 사이드바 고정이 필수라면 Svelte 프런트엔드 수정과 버전 업그레이드 비용을 계획해야 합니다. [플러그인 확장 지점](https://docs.openwebui.com/features/extensibility/plugin/) · [사이드바 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/src/lib/components/layout/Sidebar.svelte) |

외부 URL iframe은 부모의 `frame-src`, 위젯의 `frame-ancestors` 또는 `X-Frame-Options`, 스트림의 `connect-src`와 교차 출처 인증 정책을 함께 확인해야 합니다. Rich UI의 `allow-same-origin`은 기본적으로 꺼져 있으며 일부 Tool embed의 `window.args` 주입에 영향을 줍니다. `embeds` 이벤트로 연 iframe에는 `window.args`가 주입되지 않습니다. 실제 사내 SSO와 iframe의 조합은 **미검증**입니다. [Rich UI 샌드박스](https://docs.openwebui.com/features/extensibility/plugin/development/rich-ui/#sandbox-and-security) · [브라우저 CSP 문서](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP)

## 4. 권장 단계 이벤트 JSON

```json
{
  "schema_version": 1,
  "event_id": "evt_01",
  "tenant_id": "corp-a",
  "session_id": "office_session_42",
  "user": { "id": "usr_7f29" },
  "chat_id": "chat_123",
  "message_id": "assistant_msg_456",
  "run_id": "run_789",
  "step_id": "step_03",
  "parent_step_id": null,
  "seq": 9,
  "step_type": "retrieval",
  "status": "started",
  "tool_name": "search_knowledge",
  "tool_call_id": "call_abc",
  "occurred_at": "2026-12-07T05:10:11.482Z",
  "received_at": "2026-12-07T05:10:11.495Z",
  "source": "openwebui.tool",
  "observation": "direct",
  "label": "사내 문서 검색 중"
}
```

- `session_id`는 가상 오피스의 세션 ID로 정의합니다. Open WebUI의 `session_id`는 브라우저 Socket.IO 세션을 가리킵니다. 턴 시도마다 새 `run_id`를 부여하고, 같은 도구의 시작·종료는 `step_id`와 `tool_call_id`로 연결합니다. 수집기가 `run_id`별 `seq`를 부여하고 `event_id`로 재시도 중복을 제거합니다. [Open WebUI 요청·소켓 식별자](https://docs.openwebui.com/reference/api-flow/)
- `step_type`은 `turn`, `thinking`, `retrieval`, `tool`, `answer`, `user_input`부터 시작합니다. `status`는 `started`, `running`, `waiting`, `succeeded`, `failed`, `cancelled`를 권장합니다. `thinking`은 모델 응답을 기다리는 등 관찰 가능한 상태를 뜻하며, 시각화에 내부 추론 텍스트를 보낼 필요가 없습니다.
- **Open WebUI 매핑**은 `status.data.description` → `label`, `status.data.done: false` → `running`으로 시작합니다. `done: true`는 해당 표시의 종료로 해석하고 성공 여부는 별도 결과에서 확인합니다. `function_call`과 `function_call_output`은 `call_id`로 연결하며, 첫 답변 텍스트는 `answer.started`, 오류는 `failed`, `chat:tasks:cancel`은 `cancelled`로 매핑합니다. `source`·`citation`은 근거 도착으로 처리합니다. 소켓이나 청크로 실행 경계를 추정한 경우 `observation: "inferred"`를 기록합니다. [이벤트 문서](https://docs.openwebui.com/features/extensibility/plugin/development/events/) · [Native 결과 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/utils/middleware.py#L5660-L5704) · [취소 이벤트 소스](https://github.com/open-webui/open-webui/blob/v0.13.5/backend/open_webui/utils/middleware.py#L6133-L6168)

## 5. 권장 배치와 운영 시 주의점

```text
[Open WebUI Chat] <--- status / embeds --- [Pipe / Tool]
        |                                      |
        | Model requests                       | Step events
        v                                      v
[External Agent / Pipelines] --- events --> [Collector] --- SSE ---> [Virtual Office]
                                               |                   [Optional iframe]
                                               v
                                       [Snapshot / Replay]

[Open WebUI Filter / Socket.IO] -- inferred events --^
[Agent / Open WebUI] ---------------- OTLP ---------> [Internal OTel backend]
```

첫 배포는 **실행 지점의 구조화 이벤트 → 내부 HTTP 수집기 → 브라우저 SSE**로 시작하는 것을 권장합니다. 직접 제어하는 Pipe·Tool·외부 에이전트에서는 시작과 종료를 모두 기록하고, Open WebUI 내장 경로는 Filter·Socket.IO로 필요한 상태만 보완합니다. 한 단계가 직접 이벤트와 소켓 양쪽에 보이면 직접 이벤트를 우선합니다. Open WebUI 안에서 보려면 동일한 시각화 페이지를 `embeds`로 연결합니다.

- **멀티유저와 인증** — 수집 시 생산자 서비스의 자격 증명을 확인하고, 구독 시 테넌트·사용자·채팅별 접근 권한을 서버에서 검사합니다. 채팅 ID나 Socket.IO 세션 ID는 권한 증명으로 사용하지 않습니다. Open WebUI 로그인 JWT, 관리자 API 키, 도구 토큰은 iframe과 브라우저 시각화에 전달하지 않습니다. 공유 채팅과 서브에이전트는 별도 채팅·실행으로 연결하고, 각 실행의 접근 권한을 적용합니다. [소켓 인증과 방 권한](https://docs.openwebui.com/reference/api-flow/) · [서브에이전트의 채팅 범위](https://docs.openwebui.com/features/chat-conversations/chat-features/subagents/)
- **지연과 장애** — 토큰마다 이벤트를 복제하는 대신 의미 있는 상태 전환을 보냅니다. 수집기 장애가 답변 생성을 지연시키지 않도록 송신 시간과 큐 크기를 제한합니다. 재연결 시 상태 스냅샷이나 재생을 제공하고, 종료 신호 없이 연결이 끊기면 성공이나 실패로 단정하지 않고 연결 상태를 표시합니다. 프록시의 SSE 버퍼링·유휴 타임아웃과 Socket.IO 업그레이드 동작은 실제 배포에서 확인할 항목입니다. [Open WebUI 연결 문제 해결](https://docs.openwebui.com/troubleshooting/connection-error/) · [SSE 재연결 표준](https://html.spec.whatwg.org/multipage/server-sent-events.html)
- **온프레미스·폐쇄망** — 모델, 임베딩·리랭커, Python 패키지, 위젯 정적 파일, 수집기, Redis 및 OTel·Langfuse를 필요한 범위에서 내부에 배치합니다. `OFFLINE_MODE=true`는 버전 확인과 자동 모델 다운로드를 막는 설정입니다. 플러그인·도구·iframe의 외부 통신은 별도로 네트워크 정책과 CSP에서 관리합니다. 이벤트에는 프롬프트, 문서 본문, 도구 인자·결과 원문, 인증 정보를 기본적으로 싣지 않습니다. [Open WebUI 오프라인 설치 안내](https://docs.openwebui.com/tutorials/maintenance/offline-mode/) · [OpenTelemetry 배포 설정](https://docs.openwebui.com/reference/monitoring/otel/)