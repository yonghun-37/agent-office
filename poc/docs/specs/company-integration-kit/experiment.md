# Open WebUI 혼합 도구 실험

로컬 Open WebUI v0.13.4의 기존 Hive·DeepSeek 분석가를 복제한 `agent_office_kit_test`에서 실제 채팅을 실행했다. 세 도구 모두 합성 자료만 사용했다. Python은 기존 Toolkit의 `glossary_lookup`, FastAPI OpenAPI는 `kit_catalog_search`, stateless Streamable HTTP MCP는 `agent_office_kit_mcp_clickhouse_query`였다. 서버의 실제 호출 기록, 별도 진단 Filter에서 관측한 훅의 구조, 8930 수집기의 같은 LOT 이벤트를 대조했다. 진단기는 프롬프트·인자 값·결과·사용자 정보 대신 도구 이름, 키 존재 여부, 개수와 상태만 기록한다.

## 훅별 관측

| 도구 | Native stream | Native request | Native outlet | Legacy request·outlet |
| --- | --- | --- | --- | --- |
| Workspace Python 용어 | 이름·인자 조각 | 다음 모델 요청에 호출·결과 쌍 | 호출 상태·실행 시간·결과 | Toolkit ID/함수명, 인자와 결과 문서 |
| OpenAPI 카탈로그 | 이름·인자 조각 | 다음 모델 요청에 호출·결과 쌍 | 호출 상태·실행 시간·결과 | server ID/함수명, 인자와 결과 문서 |
| MCP ClickHouse | 서버 접두사를 붙인 이름·인자 조각 | 다음 모델 요청에 호출·결과 쌍 | 호출 상태·실행 시간·결과 | 접두사가 붙은 함수명, 인자와 결과 문서 |

- 두 모드의 첫 `inlet`에는 해석된 도구 목록이 없었다. Native 스트림은 모델의 호출 요청을 보여주며 실제 도구 착수·승인은 나중에 일어날 수 있다. 스트림에 실행 결과가 나타난 사례는 없었다. 첫 모델 요청 시점에는 호출 쌍이 없었고 도구 배치가 끝난 다음 `request`의 메시지에 `tool_calls`와 `role=tool` 결과가 함께 있었다. 저장된 답변의 `outlet`에는 `function_call` 및 `function_call_output`이 같은 `call_id`를 사용했다. 원본 호출에는 `started_at`, `ended_at`, `duration`, `status=completed`가 있었다.
- 이 버전은 `params.function_calling == "legacy"`일 때 프롬프트 기반 선택기를 쓴다. 미지정·문자열 `default`는 소스의 Native 분기로 들어간다. Legacy에서는 실행이 끝난 후 첫 `request`의 `__metadata__["sources"]`에 `tool_result=True`, 인자와 결과 문서가 있었다. 같은 자료가 최종 메시지의 `sources`에도 있었다. 스트림에는 세 도구의 호출·결과가 없었고, outlet에도 구조화된 호출·출력 배열이 없었다. Legacy가 제공하는 자료에는 실제 시작 시각·구조화된 최종 상태가 없어 실제 도구 상태는 개별 계측이 가장 정확하다.
- 두 서버에 각각 `X-Kit-Chat: {{CHAT_ID}}`, `X-Kit-Message: {{MESSAGE_ID}}`를 설정했다. 두 모드에서 OpenAPI와 MCP 서버가 받은 값이 모두 해당 요청의 채팅·응답 메시지 ID와 일치했다. 이 인스턴스의 `ENABLE_FORWARD_USER_INFO_HEADERS`는 False였고 기본 이름의 헤더 쌍은 없었다. 전역 설정을 변경하지 않고 연결별 헤더 템플릿으로 연결을 확인했다.
- 기존 Filter의 기준 측정에서 Native LOT-9CF3611E의 124개 스트림 프레임과 Legacy LOT-3F55275F의 159개 프레임을 검사했다. 두 모드 모두 실제 외부 도구가 실행됐지만 수집기에는 Python 도구 자체가 전송한 시작·성공 한 쌍만 있었다.

## 재현

루트의 `.env`에 로컬 3010용 관리자 키가 필요하다. 기존 `open-webui-strata` 컨테이너, `poc/.venv`, 빌드한 `poc/web/dist`, `poc/web`의 Playwright 및 Chromium을 사용한다. 테스트 도구 설치·복구 중에는 다른 관리자의 도구 서버 목록 편집과 테스트 모델 사용을 피한다.

```sh
npm --prefix poc/web run build
poc/.venv/bin/python openwebui/experiments/mixed_tools/run.py --screenshot
```

이 머신에서는 Playwright가 기본으로 찾는 Chromium 리비전과 설치된 리비전이 달라 스크린샷 실행 시 환경 변수 `CHROMIUM_EXECUTABLE`에 설치된 Chromium 실행 파일의 절대 경로를 지정했다.

스크립트는 8930과 8931을 loopback에 열고 기존 분석가의 도구·필터 수집기 주소를 임시 변경한다. 테스트 모델에 필터 설치 명령의 실제 로직을 적용하고 기존 진단 필터 연결을 보존하는지 확인한다. Open WebUI의 새 채팅·가져오기 API가 채팅 ID를 UUID로 강제하므로 접두사가 있는 격리 채팅을 생성할 때만 컨테이너의 `Chats.insert_new_chat`을 사용한다. 채팅 요청·조회·삭제는 인증 API를 거친다. 모델·진단 필터·서버 ID가 이미 있으면 중단한다. `--trace-only`는 기존 설치 필터를 그대로 사용해 훅 측정만 반복한다.

## 새 Filter 검증 결과

| 실행 | Python 용어 | OpenAPI 카탈로그 | MCP ClickHouse |
| --- | --- | --- | --- |
| Native, Toolkit 계측 끔 · LOT-F51AF7B7 | 일반 시작·성공 1쌍 | 일반 시작·성공 1쌍 | 일반 시작·성공 1쌍 |
| Legacy, Toolkit 계측 켬 · LOT-13A9E1C8 | 기존 상세 시작·성공 1쌍 | 실행 후 일반 시작·성공 1쌍 | 실행 후 일반 시작·성공 1쌍 |
| Native, Toolkit 계측 켬 · LOT-C4AEE9B7 | 기존 상세 시작·성공 1쌍 | 일반 시작·성공 1쌍 | 일반 시작·성공 1쌍 |

세 턴 모두 수집기의 각 도구 호출에서 `step_id`가 같은 시작·성공 두 건을 확인했다. Native 일반 Python 결과는 결과 문자 수 요약을 보냈고, 상세 계측을 켜면 용어 코드와 근거가 복구됐다. 마지막 Native 턴의 웹 화면에는 표준 용어·OpenAPI 카탈로그 검색·MCP ClickHouse 조회 3건의 근거가 표시됐다. 카탈로그 57자와 SQL 29자는 모델에 전달된 결과 텍스트의 길이다. 이 실험의 사용자 질문과 판정은 연동 확인용 가상 업무다. 실제 측정 대상은 호출과 훅, SSE, 채팅 표시다. [실제 화면](../../../../screenshots/kit-mixed-tools.png)

v0.13.4의 모델 갱신 API 직후에는 저장된 모델의 필터 목록과 런타임의 목록이 달랐다. 다른 설정은 그대로 두고 `GET /api/models`로 런타임 목록을 다시 가져오자 첫 채팅부터 필터 이벤트가 도착했다. 최종 실험은 이 갱신을 포함한 `provision_filter`를 실행했다. 기존 분석가와 Hive 연결 설정은 그대로 사용했다.

종료 후 등록한 도구 서버 2개, 임시 모델, 진단 필터와 실험 채팅을 삭제했다. 최종 API 재조회에서 두 Valves 주소 `http://127.0.0.1:8790`과 원래 서버 목록을 확인했다. 복원 후 기존 분석가에 별도의 실제 분석 질문을 보내 용어·SQL·제품 구조 도구 실행 성공과 최종 판정 문구를 검증했다. 8930·8931의 실험 프로세스는 종료됐다. Playwright 기본 Chromium 리비전이 없는 이 환경에서는 이미 설치된 headless Chromium 경로를 `CHROMIUM_EXECUTABLE`로 지정해 캡처했다.

실패 전용 Native 턴(LOT-4C087403)에서는 FastAPI 서버가 HTTP 200과 `{"error":{"code":"SYNTHETIC_UNAVAILABLE"}}`를 함께 반환했다. MCP 서버는 정상 JSON-RPC 응답의 `result.isError=true`와 오류 접두사가 없는 짧은 텍스트를 보냈다. 수집기는 동일 LOT에서 두 외부 도구 각각 시작·실패 한 쌍과 Python 시작·성공 한 쌍을 받았다. 두 실패의 `tool_call_id`는 최종 Open WebUI 호출의 `call_id`와 일치했고 해당 호출의 상태는 모두 `failed`였다. 이 버전의 `MCPClient.normalize_tool_result`가 `isError`를 예외로 올리면 디스패처가 오류 결과로 정규화한다. Filter가 원본 MCP 플래그를 읽을 필요가 없었다. 모델이 실패 결과를 보고해 턴 자체는 성공으로 종료됐다.

외부 서비스가 오류를 평문으로만 전달하거나 Legacy 출처에서 오류 표시가 사라지면 일반 필터는 성공과 실패를 확정하기 어렵다. 취소는 실환경에서 재현하지 않았다. 결과 길이는 바이너리 전송량이 아니며, 버전이 다른 인스턴스·비스트리밍/API 전용 요청에서는 같은 훅 구조나 호출 시점을 보장할 수 없다.
