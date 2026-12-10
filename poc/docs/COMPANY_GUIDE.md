# 회사 Open WebUI 연동 가이드

## 0. 한 장 요약

회사 쪽에서는 **기존 Workspace 모델에 Filter 하나**를 연결하고 **사내 서버 한 대에 Agent Office**를 배포한다. Agent Office 서버는 이벤트 수집과 웹 화면을 함께 제공한다. 모델, 시스템 프롬프트, Python·MCP·OpenAPI 도구와 승인 흐름은 그대로 사용한다. 실제 도구 처리 시간이나 조회 건수가 필요할 때만 도구를 계측한다.

```mermaid
flowchart LR
    B["사용자 브라우저"] -->|"기존 채팅"| O["Open WebUI · 기존 Workspace 모델"]
    O --> P["Workspace Python Tools"]
    O --> M["HTTP MCP 서버"]
    O --> A["OpenAPI 도구 서버"]
    O --> F["모델 전용 agent_office_filter"]
    F -->|"서버 간 POST /events"| C["사내 Agent Office 서버 · 웹 + 수집기"]
    B -->|"GET / 및 GET /stream (SSE)"| C
    P -. "선택 계측" .-> C
    M -. "선택 계측" .-> C
    A -. "선택 계측" .-> C
```

네트워크와 관리자 권한, 이미지가 준비되어 있으면 **30~60분**을 예상한다. 이 중 수집기와 화면의 기본 점검은 약 **5분**이다. 방화벽·TLS·SSO·폐쇄망 반입 승인과 도구별 상세 계측 시간은 별도로 잡는다.

[1. 사전 확인](#준비) · [2. 배포](#배포) · [3. 필터 연결](#필터) · [4. 도구 매핑](#매핑) · [5. 선택 계측](#계측) · [6. 검증](#검증) · [7. 문제 해결](#문제-해결) · [8. 보안·개인정보](#보안과-개인정보) · [9. 운영](#운영) · [10. FAQ](#faq) · [11. opencode 연동](#opencode-연동) · [12. Agent Office에서 직접 질문하기](#직접-질문)

<a id="준비"></a>

## 1. 사전 확인 시트

| 항목 | 회사 기입란 | 확인 위치 또는 방법 |
| --- | --- | --- |
| Open WebUI 버전 | `<회사버전>` | 프로필 → **Settings → About**의 버전 또는 해당 인스턴스의 `GET /api/version` 응답에 있는 `version`. |
| Open WebUI URL | `<OpenWebUI주소>` | 브라우저에서 채팅을 여는 기준 URL. 관리 명령을 실행할 PC에서도 접근 가능한지 확인한다. |
| 관리자 API 키와 모델 편집 권한 | 키 사용 가능 □ / 수동 설치 □ | 관리자 계정 **Settings → Account**의 API keys 영역. 키 정책은 **Admin Panel → Settings → Authentication**에서 확인한다. 시트에는 키 값 대신 사용 가능 여부만 적는다. |
| 대상 Workspace 모델 | 표시 이름 `<모델표시이름>` / ID `<회사모델ID>` | **Workspace → Models**에서 모델 편집 화면의 ID를 복사한다. API는 인증된 `GET /api/models`의 `data[].id`로 활성 모델을 확인하고, `GET /api/v1/models/model?id=<URL인코딩한회사모델ID>`로 Workspace 등록 및 편집 권한을 확인한다. `base_model_id`는 기본 모델 ID다. |
| Function Calling | Native □ / Default □ / Legacy □ | **Workspace → Models → 대상 모델 편집 → Advanced Params → Function Calling**. 설정이 상속되면 관리자 기본 설정과 실제 채팅의 설정도 확인한다. |
| Open WebUI 서버 → 수집기 | `<수집기서버URL>` / 연결 가능 □ | **Open WebUI 백엔드가 실행되는 환경**에서 수집기 호스트와 TCP 포트로 연결한다. 컨테이너 환경이면 컨테이너에서 확인한다. |
| 사용자 브라우저 → Agent Office | `<브라우저용HTTPS주소>` / 연결 가능 □ | 시청자 네트워크에서 주소를 연다. 화면과 `/stream`은 같은 origin을 사용한다. |
| 방화벽·프록시·TLS | 송신 주소 `<서버IP>` / 인증서 `<발급처>` / 담당 `<담당팀>` | 송신 경로와 시청 경로의 허용 대상을 각각 정한다. 프록시가 SSE를 버퍼링하는지와 사내 CA를 신뢰하는지도 확인한다. |
| 배포 환경 | Docker Compose □ / Python venv □ / 폐쇄망 □ / OS·CPU `<환경>` | 폐쇄망이면 반입 가능한 이미지 또는 웹 빌드·Python wheel을 확인한다. |
| 화면 열람 범위 | `<시청자그룹>` / `<열람승인담당>` | 수집기 하나의 모든 LOT를 볼 수 있는 범위를 정한다. |

메뉴 이름은 v0.13.4의 영문 UI 기준이다. `Default`는 상속을 뜻한다. 이 버전의 서버는 최종 설정값이 `legacy`일 때 프롬프트 기반 선택기를 쓰고 그 외에는 Native 경로를 쓴다. 구버전 UI가 프롬프트 기반 방식을 `Default`로 표시하는 경우도 있으므로 화면의 단어만으로 판단하지 않는다. [About 소스](https://github.com/open-webui/open-webui/blob/v0.13.4/src/lib/components/chat/Settings/About.svelte) · [API 키 안내](https://docs.openwebui.com/features/authentication-access/api-keys/) · [모델 및 호출 설정](https://docs.openwebui.com/features/extensibility/plugin/tools/development/)

도구마다 한 줄씩 적는다. 처음에는 표시 이름과 실제 함수·작업 이름을 적고, 첫 채팅 후 수신한 `tool_name`을 채운다.

| 표시 이름 | 유형 | Toolkit / 서버 ID | 함수 / MCP 도구 / OpenAPI operationId | 실제로 하는 일 | 제안 `tool_kind` | 수신 `tool_name` |
| --- | --- | --- | --- | --- | --- | --- |
| `<도구명1>` | Workspace Python | `<ToolkitID>` | `<함수명>` | `<예: 표준 용어 확인>` | `glossary` | `<채팅 후 기입>` |
| `<도구명2>` | MCP | `<MCP서버ID>` | `<MCP도구명>` | `<예: 사내 매뉴얼 검색>` | `rag` | `<채팅 후 기입>` |
| `<도구명3>` | OpenAPI | `<OpenAPI서버ID>` | `<operationId>` | `<예: 테이블 계보 검색>` | `catalog` | `<채팅 후 기입>` |

<a id="배포"></a>

## 2. 배포

명령은 별도 안내가 없으면 저장소 루트에서 실행한다. `<…>`와 `*.example.internal` 주소는 회사 값으로 바꾼다. 수집기 기본 포트는 8790이다. 두 URL은 경로 끝에 `/events`나 `/stream`을 붙이지 않은 기준 주소다.

```bash
test -e .env || (umask 077 && cp .env.example .env)
```

기존 `.env`를 보존하면서 필요한 값만 편집한다. 이 파일의 역할은 Compose 변수 치환과 일부 스크립트의 설정 읽기다. Compose가 수집기 컨테이너에 넘기는 값은 `PORT`, `CORS_ORIGINS`, `RING_SIZE`다. 저장소의 Python 설정 도우미를 쓰는 스크립트는 셸에 설정된 값을 먼저 읽는다. 직접 Uvicorn을 실행하면 수집기는 `CORS_ORIGINS`와 `RING_SIZE`를 프로세스 환경에서 읽는다.

| 값 | 기본값 또는 예제 | 사용처 |
| --- | --- | --- |
| `PORT` | `8790` | Compose의 호스트·컨테이너 포트. 로컬 런처는 명시한 인자 또는 `PORT`를 사용한다. |
| `AGENT_OFFICE_COLLECTOR_URL` | 예제 `http://127.0.0.1:8790` | 설치 스크립트가 Filter의 `COLLECTOR_URL`에 넣는 주소. 비어 있으면 `http://127.0.0.1:$PORT`를 사용한다. `--collector-url`이 우선한다. 선택 계측의 실행 환경에도 필요할 수 있다. |
| `AGENT_OFFICE_PUBLIC_URL` | 예제 `http://127.0.0.1:8790` | 브라우저에 안내할 화면 URL이며 데모 E2E가 수집기 주소의 기본값으로 읽는다. 웹의 SSE 주소는 현재 origin의 `/stream`이다. |
| `CORS_ORIGINS` | 빈 값 | 별도 웹 origin이 수집기를 직접 호출할 때 스킴·호스트·포트를 쉼표로 구분한다. 빈 값이면 포트가 붙은 로컬 HTTP 개발 origin을 허용한다. 같은 origin 구성에서는 비워 둔다. |
| `RING_SIZE` | `512` | SSE 재생용 이벤트 수. 1 이상의 정수. 전체 메모리 보관량은 9장 참조. |
| `OPENWEBUI_URL` | `http://127.0.0.1:3010` | 설치 스크립트용 Open WebUI 기준 주소. 회사 URL로 바꾼다. |
| `OPENWEBUI_API_KEY` | 빈 값 | 관리 API 설치에만 필요하다. 수동 설치는 빈 값으로 둔다. |
| `DEPLOY_API_KEY` | 빈 값 | 저장소의 Hive 데모 연결용. 이 가이드에서는 비워 둔다. |
| `NODE_IMAGE`, `PYTHON_IMAGE` | `node:22-bookworm-slim`, `python:3.12-slim-bookworm` | Compose가 Docker 빌드에 넘기는 기본 이미지. 사내 레지스트리 태그로 바꿀 수 있다. |
| `NPM_DEPS`, `WEB_SOURCE`, `PYTHON_DEPS` | 각각 `online`, `build`, `online` | Docker 빌드 단계 선택. 대안은 각각 `offline`, `prebuilt`, `wheels`다. |

### Docker Compose · 온라인

```bash
docker compose up --build -d
docker compose ps
curl -fsS http://127.0.0.1:8790/healthz
```

`{"ok":true}`가 나오고, 잠시 후 `docker compose ps`에서 수집기가 `healthy`로 표시된다. Compose는 수집기 포트를 호스트에 게시한다. Docker의 포트 포워딩에도 적용되는 방화벽 또는 상위 네트워크 정책에서 Open WebUI·계측 서버와 프록시만 포트에 접근하도록 제한한다. Open WebUI가 컨테이너에서 실행되면 그 안의 `127.0.0.1`은 해당 컨테이너다. 실제로 도달하는 호스트 주소 또는 공유 Docker 네트워크의 수집기 이름을 사용한다. [Docker와 방화벽](https://docs.docker.com/engine/network/packet-filtering-firewalls/)

<a id="오프라인-배포"></a>

### Docker Compose · 폐쇄망

**완성 이미지 반입**이 가장 간단하다. 인터넷이 되는 머신에서 대상 서버와 같은 CPU 아키텍처로 빌드하고, 이미지 tar와 같은 리비전의 Compose 파일·필터 소스를 반입한다.

```bash
# 연결된 빌드 머신
docker build -t agent-office:local .
docker save -o agent-office-image.tar agent-office:local
```

```bash
# 폐쇄망 서버의 저장소 루트
docker load -i agent-office-image.tar
docker compose up --no-build --pull never -d
docker compose ps
```

**사전 빌드한 웹을 반입해 사내에서 이미지 조립**도 가능하다. 연결된 Linux 머신에서 Python 3.12로 대상의 아키텍처·libc에 맞는 wheel을 받는다. Node.js는 22.12 이상을 사용한다.

```bash
# 연결된 빌드 머신
npm --prefix poc/web ci
npm --prefix poc/web run build
mkdir -p offline/wheels
tar -C poc/web -czf offline/web-dist.tar.gz dist
python3.12 -m pip download --only-binary=:all: -r poc/collector/requirements.txt -d offline/wheels
```

`offline/web-dist.tar.gz`는 최상위에 `dist/`가 있어야 한다. `offline/wheels/`와 함께 반입하고, `python:3.12-slim-bookworm` 이미지를 BuildKit이 로컬에서 참조할 수 있게 준비한다. 사내 이미지 이름을 쓴다면 `--build-arg PYTHON_IMAGE=...`로 실제 이름을 넘긴다. 아래 경로는 폐쇄망 서버에 Node가 없어도 된다.

팀 스튜디오의 Markdown 검증기도 Node를 사용한다. 연결된 머신에서 `npm --prefix opencode ci --cache "$PWD/offline/npm-cache" --no-audit --no-fund`를 실행해 캐시와 Node 기본 이미지를 함께 반입한다.

```bash
docker build --network=none --build-arg NPM_DEPS=offline --build-arg WEB_SOURCE=prebuilt --build-arg PYTHON_DEPS=wheels -t agent-office:local .
docker compose up --no-build --pull never -d
```

폐쇄망에서 웹 소스까지 다시 빌드해야 하면 연결된 머신에서 대상과 같은 OS·CPU·Node 환경으로 `npm --prefix poc/web ci --cache "$PWD/offline/npm-cache" --no-audit --no-fund`를 실행한다. 잠금 파일, 소스, 캐시, wheel과 Node·Python 기본 이미지를 반입한다. 위 `docker build`에서 `--build-arg WEB_SOURCE=prebuilt`를 빼면 기본 `WEB_SOURCE=build` 단계가 캐시를 쓴다. `--network=none`은 빌드 명령의 네트워크를 차단한다. 기본 이미지도 미리 준비해야 한다. [Dockerfile](../../Dockerfile) · [Compose 실행 옵션](https://docs.docker.com/reference/cli/docker/compose/up/)

### Docker 없이 · Python venv

Python 3.12에서 다음을 실행한다. `poc/web/dist/`가 이미 반입되어 있으면 웹용 npm 두 줄은 생략한다. 폐쇄망에서는 반입한 tar를 `tar -C poc/web -xzf offline/web-dist.tar.gz`로 풀고, 온라인 `pip install` 대신 아래의 오프라인 명령을 쓴다. 같은 OS·CPU·Python 버전용 wheel을 준비한다.

```bash
python3.12 -m venv poc/.venv
poc/.venv/bin/python -m pip install -r poc/collector/requirements.txt
npm --prefix opencode ci
npm --prefix poc/web ci
npm --prefix poc/web run build
scripts/run-live.sh 8790
```

```bash
poc/.venv/bin/python -m pip install --no-index --find-links=offline/wheels -r poc/collector/requirements.txt
```

`scripts/run-live.sh`는 화면 빌드를 확인하고 **127.0.0.1**에만 바인딩한다. 로컬 런처는 저장소의 `.env`를 읽지 않는다. 이 방식으로 실행하면 필터·프록시의 수집기 주소도 실제 포트에 맞춘다. 외부 접근은 같은 머신의 프록시를 사용한다. 별도 호스트의 Open WebUI가 전용 사내 인터페이스로 접근해야 한다면 아래처럼 직접 실행한다. 예제 IP를 수집기 호스트의 실제 주소로 바꾸고, 접근 허용 규칙을 먼저 설정한다. 이때 필요한 `CORS_ORIGINS`와 `RING_SIZE`는 프로세스 환경에 넣는다. 아래 Nginx 예제의 upstream 주소도 같은 인터페이스에 맞춘다.

```bash
RING_SIZE=512 poc/.venv/bin/python -m uvicorn collector.app:app \
  --app-dir poc --host 192.0.2.10 --port 8790
```

### Nginx · 브라우저 HTTPS와 SSE

예제에서 시청자는 `https://office.example.internal`로 접속한다. Nginx는 같은 머신의 수집기에 전달한다. **송신 경로는 별도**로 둔다. 필터와 선택 계측은 서버 전용 주소로 `POST /events`를 보낸다. Docker에서는 사내에서 접근 가능한 호스트 주소를 쓸 수 있다. 수집기가 loopback에만 열려 있고 송신 서버가 다른 호스트라면 사내 전용 프록시 주소를 추가해 승인한 송신 주소의 `POST /events`만 해당 upstream으로 전달한다. 시청자 인증을 송신 경로에도 걸면 기본 필터가 인증 헤더를 보낼 수 없으므로 전송이 실패한다.

아래 예는 브라우저 경로에 Basic 인증을 사용하는 경우다. 호스트명, 인증서와 미리 준비한 사용자 파일 경로를 바꾼 뒤 `nginx -t`로 검사하고 회사 절차에 따라 적용한다. 사내 접근 제어를 프록시 앞단에서 이미 수행한다면 그 설정에 맞춰 인증 방식을 선택한다.

```nginx
server {
    listen 443 ssl;
    server_name office.example.internal;

    ssl_certificate     /etc/nginx/tls/office.crt;
    ssl_certificate_key /etc/nginx/tls/office.key;

    auth_basic "Agent Office";
    auth_basic_user_file /etc/nginx/agent-office.htpasswd;

    location = /events {
        return 404;
    }

    location = /stream {
        limit_except GET { deny all; }
        proxy_pass http://127.0.0.1:8790;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_cache off;
        proxy_connect_timeout 5s;
        proxy_read_timeout 75s;
        send_timeout 75s;
        gzip off;
    }

    location = /office/config {
        limit_except GET PUT { deny all; }
        client_max_body_size 64k;
        proxy_pass http://127.0.0.1:8790;
    }

    location / {
        limit_except GET { deny all; }
        proxy_pass http://127.0.0.1:8790;
    }
}
```

SSE는 유휴 상태에서 약 15초마다 keepalive를 보낸다. 중간 프록시와 방화벽의 유휴 제한도 그보다 길게 잡는다. [Nginx 프록시](https://nginx.org/en/docs/http/ngx_http_proxy_module.html) · [Basic 인증](https://nginx.org/en/docs/http/ngx_http_auth_basic_module.html)

**SSO를 사용하는 경우** 사내 게이트웨이가 시청자 그룹을 확인하도록 한다. Nginx의 `auth_request` 모듈로 직접 연동한다면 두 Basic 인증 지시어를 아래 설정으로 교체한다. 이 예는 로컬 SSO 게이트웨이가 `/verify`에서 승인 사용자에게만 2xx를 반환하고, 사용자 식별자가 필요할 때 응답 헤더 `X-Auth-Request-User`를 제공한다고 가정한다. 주소, 요청 인증 방식과 응답 헤더 이름을 회사 게이트웨이에 맞춘다.

```nginx
auth_request /_office_auth;
auth_request_set $office_sso_user $upstream_http_x_auth_request_user;

location = /_office_auth {
    internal;
    auth_request off;
    proxy_pass http://127.0.0.1:4180/verify;
    proxy_pass_request_body off;
    proxy_set_header Content-Length "";
    proxy_set_header X-Original-URI $request_uri;
    proxy_set_header X-Auth-Request-User "";
}
```

`$office_sso_user`는 필요할 때 프록시 감사 로그에 사용할 수 있다. 접근 허용은 게이트웨이의 인증 결과로 결정한다. 클라이언트가 보낸 사용자 헤더는 신뢰하지 않는다. 수집기 자체에는 사용자별 권한이 없으므로 수집기 포트로의 우회 접근도 막는다. [Nginx 인증 서브요청](https://nginx.org/en/docs/http/ngx_http_auth_request_module.html)

Open WebUI가 HTTPS이고 HTTPS 페이지가 Agent Office를 임베드하거나 SSE를 직접 열면 HTTP 요청은 혼합 콘텐츠로 차단될 수 있다. 화면과 `/stream`을 같은 HTTPS origin에서 제공하고, 사내 CA를 브라우저와 TLS 접속을 하는 서버가 신뢰하게 한다. 별도 탭에서 화면을 직접 여는 경우에도 시청자 주소는 HTTPS로 운영한다. [W3C 혼합 콘텐츠 규격](https://www.w3.org/TR/mixed-content/)

<a id="필터"></a>

## 3. 필터 연결

초기 적용은 한 모델로 제한한다. 같은 ID의 Function을 여러 모델에 연결하면 Valves를 공유한다. Functions 목록에서 **Active**는 켜고 **Global**은 끈다. Global을 켜면 대상 목록과 관계없이 다른 모델의 이벤트도 나갈 수 있다.

### 관리자 API 사용

`.env`에 회사 `OPENWEBUI_URL`, 관리자 `OPENWEBUI_API_KEY`, 서버용 `AGENT_OFFICE_COLLECTOR_URL`을 저장한다. 관리자 API가 제한되어 있다면 사용 가능한 관리 권한과 엔드포인트를 확인하거나 수동 절차를 따른다. 다음 `<회사모델ID>`를 바꾼다.

```bash
MODEL_ID='<회사모델ID>'
python3 openwebui/provision.py --filter-only --model "$MODEL_ID" --dry-run
python3 openwebui/provision.py --filter-only --model "$MODEL_ID"
```

첫 명령은 필터 ID, 수집기 주소, 모델 ID를 출력한다. 이 단계는 API 없이 계획을 출력하므로 인증, 모델 존재, 네트워크는 실행 결과로 확인한다. 적용하면 `모델 전용 필터 확인 · <회사모델ID> / agent_office_filter`가 출력된다. 기존 `meta.filterIds`에 이 ID를 한 번 추가하며, 저장된 다른 Valve 값에 `COLLECTOR_URL`만 병합한다. 같은 모델을 동시에 편집하지 않는다. 기존 Function이 API 관리 표시가 없거나 Global로 켜져 있으면 설치가 중단된다. 출처와 적용 대상을 확인하고 해당 Function의 기존 관리 경로를 따른다. [설치 스크립트](../../openwebui/provision.py)

### 관리 화면에서 수동 설치

```bash
python3 openwebui/provision.py --export /tmp/agent-office-import \
  --collector-url http://collector.example.internal:8790
```

`/tmp/agent-office-import/`에 `agent_office_filter.py`와 `valves.json`이 생긴다. 두 파일의 내용은 아래처럼 사용한다. `valves.json`은 입력할 값의 예시다.

1. 관리자로 **Admin Panel → Functions → Create**를 연다. v0.13.4에서는 `/admin/functions` 목록의 **Create**가 편집기를 연다. 일부 버전은 **+** 또는 **Create New Function**으로 표시한다. 메뉴가 없으면 관리자 권한과 Functions 기능 노출 정책을 확인한다.
2. ID를 **`agent_office_filter`**, 이름을 **Agent Office 이상감지 이벤트**로 지정한다. Python 파일 전체를 코드 편집기에 붙여 넣고 **Save**한다. Open WebUI가 최상위 `Filter` 클래스에서 유형을 인식한다. 이 내보내기 결과는 코드와 Valve 예시 파일이므로 화면의 **Import JSON**에는 넣지 않는다.
3. 목록에서 필터를 **활성화**하고 **Global을 끈 상태**로 둔다. 톱니바퀴 **Valves**를 열어 아래 값을 입력한다. `COLLECTOR_URL`은 서버 환경에서 도달 가능한 주소다.
4. **Workspace → Models → 대상 모델 편집 → Filters**에서 **Agent Office 이상감지 이벤트**를 추가하고 저장한다. 기존 필터 선택도 유지한다. 모델 목록을 새로 열고 새 채팅에서 대상 ID의 모델을 고른다. 필터는 선택된 모델에서 자동으로 실행된다.
5. v0.13.4에서 저장 직후 모델 목록이 오래된 경우 인증된 `GET /api/models`로 목록을 갱신한다. 활성 모델의 `data[].info.meta.filterIds`에서 `agent_office_filter`를 확인한다. 워커마다 모델 레지스트리가 따로 있다면 각 워커 경로에서 확인한다.

수동으로 만든 Function은 이후에도 수동으로 갱신한다. 이미 같은 ID가 있으면 기존 소스와 Valve를 백업하고 소유자를 확인한 뒤 갱신한다. [v0.13.4 Functions 화면 소스](https://github.com/open-webui/open-webui/blob/v0.13.4/src/lib/components/admin/Functions.svelte) · [Functions 공식 절차](https://docs.openwebui.com/features/extensibility/plugin/functions/) · [모델별 Filters](https://docs.openwebui.com/features/extensibility/plugin/functions/filter/)

### Valves 전체 목록

| Valve | 코드 기본값 | 의미와 권장값 |
| --- | --- | --- |
| `COLLECTOR_URL` | `"http://127.0.0.1:8790"` | 필터가 `/events`를 붙이는 기준 주소. 회사 서버에서 접근 가능한 내부 URL로 지정한다. |
| `ENABLE_OFFICE_EVENTS` | `true` | 필터 이벤트 발행을 켠다. 정상 운영은 `true`, 설치 채팅의 송신을 일시 중지할 때는 `false`를 쓴다. |
| `TOOL_KIND_MAP` | 문자열 `"[]"` | 도구 이름별 분류·표시 제목 규칙. 실제 수신 이름을 확인한 후 입력한다. |
| `RICH_TOOL_PATTERNS` | 문자열 `"[]"` | 이미 직접 계측하는 도구를 필터 관찰에서 제외한다. 직접 계측 이벤트가 도착했는지 확인하기 전에는 `[]`로 둔다. |
| `INCLUDE_SQL_TEXT` | `false` | SQL 분류 도구의 정리된 SQL 일부를 공개한다. 기본값을 유지하고 공개 범위를 정한 후에만 켠다. |
| `INCLUDE_RESULT_PREVIEW` | `false` | 도구가 반환한 첫 텍스트 일부를 공개한다. 기본값을 유지하고 공개 범위를 정한 후에만 켠다. |

<a id="매핑"></a>

## 4. 도구 매핑

### 팀 구성과 화면 활동

사무실에서 **설정**을 연다. **워크스페이스**에서 기본 폴더를 저장하거나 질문 입력창에서 새 대화의 작업 폴더를 고른다. 허용 범위는 저장소와 `AGENT_OFFICE_WORKSPACE_ROOTS`에 콜론으로 나열한 절대 경로다. 수집기와 질문 서버는 같은 절대 경로로 자료에 접근할 수 있어야 한다.

1. **LLM 공급자**에서 공급자 ID와 기본 URL, 키를 입력한다. **연결 테스트**로 모델을 불러오고 공급자를 저장한 뒤 모델 별칭을 지정한다. 키 입력란은 교체용이며 저장 후에는 설정 여부만 표시한다.
2. **MCP 서버**에서 서버 ID, URL, 인증과 활성화 여부를 저장한다. **도구 불러오기**로 현재 실행 중인 질문 서버를 확인한다. 연결할 수 없으면 팀 설정과 수집 이벤트로 목록을 구성한다. 인증 환경 변수를 직접 참조할 때는 운영자가 설정한 `OFFICE_MCP_<서버ID>_TOKEN`과 같은 접두사의 `_URL` 쌍을 사용한다. MCP 자체 계정에도 필요한 읽기 권한만 부여한다.
3. **에이전트** 목록에서 팀원을 선택하거나 추가한다. **기본**에서 모델 별칭, 위임 대상과 활동을 지정하고 **도구**에서 허용 도구를 고른다. **프롬프트**에서 변수를 삽입한 뒤 **효과 미리보기**로 치환 결과를 확인한다. **외형**에서 캐릭터를 고른다. 팀 설정을 마치면 **팀 저장**을 누른다. **외형 꾸미기**에서 역할 프리셋이나 무작위 조합을 고르고 머리·옷·색상을 조정한다. 사무실과 방진복을 전환하며 동작을 확인한 뒤 **외형 저장**을 누르면 해당 팀원에게 바로 반영된다. 새 팀원은 **외형 적용** 후 **팀 저장**, 팀 구성 패널에서는 **외형 적용** 후 **변경 저장**을 누른다. 리더는 한 명이어야 한다. 자리를 넘긴 인원은 편집기에 표시된다.
4. **활동·장소**에서 활동의 이름, 대화 문구, 구역, 장소와 담당자를 정한다. **도구 매핑**에서 MCP 서버를 고르면 첫 행에서 서버 전체의 활동을, 아래 행에서 개별 도구의 활동을 지정할 수 있다. **규칙 순서 편집**에서 번호를 끌거나 위아래 버튼으로 먼저 적용할 규칙을 옮긴다. 예를 들어 `plant_clickhouse:*`를 데이터 조회에 연결한다. 테스트 입력란으로 먼저 적용되는 규칙을 확인한 뒤 저장한다.
5. **세션 기록**에서 수집기와 질문 서버 연결 상태를 확인한다. 수집기 버퍼에 이벤트가 남아 있는 세션은 **사무실 재생**으로 다시 볼 수 있다.

팀과 도구 권한 변경은 로컬 런처의 `scripts/run-opencode.sh restart` 후 질문 서버에 적용된다. 운영자가 `AGENT_OFFICE_UI_APPLY=1`로 기동한 로컬 수집기에는 재시작 버튼도 나타난다. 외형은 `PUT /office/config`로 `.agent-office/office-config.json`에 저장한다. `AGENT_OFFICE_UI_EDIT=0`이면 설정 쓰기가 차단된다. 설정 콘솔은 신뢰된 사내 관리 경로에서 제공한다. Nginx 읽기 전용 배포에서 편집을 열 때는 관리자 인증을 적용한 `/studio/`의 POST·PUT·DELETE와 `/office/config`의 PUT을 허용한다.

### Open WebUI 필터 분류

| 유형 | 이름을 찾는 방법 | 수신 이름과 매핑 예 |
| --- | --- | --- |
| Workspace Python | **Workspace → Tools → 대상 Toolkit**에서 `class Tools`의 공개 메서드 이름을 확인한다. | `lookup_term`. 이름 충돌 시 v0.13.4는 Toolkit ID를 붙일 수 있다. 소유 ID를 알 수 있으면 필터의 `corp_terms:lookup_term` 규칙도 사용할 수 있다. |
| MCP | **Admin Panel → Settings → Integrations → Tools → External Tool Servers**에서 연결의 서버 ID를 확인한다. MCP 서버의 등록 이름이나 `list_tools` 결과를 확인한다. | 서버 `corp_kb`, 도구 `search_manual`이면 보통 `corp_kb_search_manual`. 필터가 서버를 식별하면 `corp_kb:search_manual`로도 매칭한다. v0.13.4에서 64자 초과 이름에는 축약과 해시가 붙으므로 실제 수신 이름을 복사한다. |
| OpenAPI | 같은 관리자 도구 연결에서 서버 ID를 확인하고, 연결된 OpenAPI 명세에서 해당 작업의 `operationId`를 찾는다. | 보통 `find_table`. v0.13.4에서 이름 충돌 시 `corp_om_find_table`처럼 서버 ID가 붙을 수 있다. 서버를 알 수 있으면 필터의 `corp_om:find_table` 규칙도 가능하다. |

각 서버 ID는 URL이나 화면상의 서버 제목과 다를 수 있다. 회사 버전·등록 순서에 따라 접두사가 달라질 수 있으므로 아래 확인 절차에서 받은 값을 기준으로 삼는다. [v0.13.4 Python·OpenAPI 도구 등록](https://github.com/open-webui/open-webui/blob/v0.13.4/backend/open_webui/utils/tools.py) · [v0.13.4 MCP 도구 등록](https://github.com/open-webui/open-webui/blob/v0.13.4/backend/open_webui/utils/middleware.py#L2471-L2518) · [도구 서버 연결 메뉴](https://docs.openwebui.com/features/extensibility/plugin/tools/openapi-servers/open-webui/)

Agent Office에서 **원본 이벤트**를 펼치고 도구 행을 눌러 JSON의 `tool_name`, `tool_kind`, `run_id`를 기록한다. 또는 [6장의 `curl -N …/stream`](#검증)을 실행한 상태에서 시험 채팅을 보낸다. SSE의 `delta`에서 `data.event.tool_name`을 읽는다. `서버ID:도구명`은 필터 내부의 매칭용 이름이다. 장면의 이름 규칙에는 이벤트로 받은 `tool_name`을 쓴다.

`TOOL_KIND_MAP`은 **JSON 배열을 담는 문자열**이다. Valves 입력란에 아래 배열 전체를 붙인다. 회사 이름으로 바꾸고 이름이 정확한 규칙을 넓은 규칙보다 위에 둔다. 위에서 처음 일치한 규칙을 쓰며 대소문자는 무시한다. 기본 패턴은 glob이다. `re:`가 붙으면 Python 정규식 검색을 쓴다.

```json
[
  {"pattern":"corp_om:find_table","tool_kind":"catalog","label":"OpenMetadata 테이블·계보 검색"},
  {"pattern":"corp_terms:lookup_term","tool_kind":"glossary","label":"표준 용어 확인"},
  {"pattern":"corp_ch:*","tool_kind":"sql","label":"ClickHouse 조회"},
  {"pattern":"corp_kb_search_manual","tool_kind":"rag","label":"업무 문서 검색"},
  {"pattern":"corp_bom:part_tree","tool_kind":"structure","label":"BOM 구성 조회"},
  {"pattern":"mes_lot_history","tool_kind":"sql","label":"MES 생산 이력 조회"},
  {"pattern":"spc_chart_lookup","tool_kind":"sql","label":"SPC 관리도 조회"}
]
```

기본값 `[]`에서도 이름 단서로 분류한다. 관찰한 이름을 먼저 보고, 이어서 식별할 수 있는 서버·Toolkit 이름을 포함한 별칭을 본다. 각 이름에서 `catalog/metadata` → `glossary/term` → `rag/doc/knowledge` → `bom/structure/product` → `sql/clickhouse/query` 순으로 검색한다. 예를 들어 `mes_lot_history`는 이름만으로 SQL로 분류되지 않는다. MES/SPC 업무가 문서 검색이면 `rag`처럼 실제 용도에 맞게 정한다.

현재 필터가 v1 `tool_kind`로 보내는 값은 `catalog`, `glossary`, `rag`, `structure`, `sql`이다. 회사 분류인 `spc`를 지정하면 원래 이름과 공개 라벨로 전송하고 `tool_kind`는 생략한다. 기존 스테이션으로 보내려면 표준 분류를 사용한다. 전용 SPC 모니터나 담당자가 필요하면 수신 이름을 `stations[].tool_name_patterns`에 지정하고 구역과 팀원을 구성한다. 미등록 도구는 일치하는 이름·분류 규칙이 없으면 **기타 도구**로 표시된다. [장면에 도구·스테이션·팀원 추가](ADD_A_TOOL.md) · [에셋·좌표 편집](ASSETS.md)

<a id="계측"></a>

## 5. 선택 계측 · 실제 실행 시간과 공개 건수

먼저 기본 필터로 6장의 검증을 끝낸다. Native의 `started`는 모델이 호출을 제안한 관찰 시각일 수 있다. 승인 대기나 병렬 실행을 구분하거나 실제 시간을 표시하려면 해당 도구 실행 위치를 계측한다. 아래 세 방법 모두 도구 실행 프로세스의 환경에 `AGENT_OFFICE_COLLECTOR_URL`을 설정한다. 전체 전송 URL인 `AGENT_OFFICE_URL`이 설정되어 있으면 그 값을 우선한다. 두 값이 없으면 선택 계측 발행은 꺼진다. 주소는 모듈을 불러올 때 읽으므로 변경 후 프로세스에서 코드를 다시 로드한다.

| 실행 위치 | 적용 방법 | 측정 내용 |
| --- | --- | --- |
| Workspace Python | [office.py](../../openwebui/instrumentation/office.py)를 `class Tools` 위에 붙인다. 함수에 `__metadata__: dict = None`을 받아 `@office_tool(kind="catalog", label="테이블 검색")`을 붙인다. 건수를 보내려면 함수 본문에서 `office_step(__metadata__, "find_tables", tool_kind="catalog", label="테이블 검색")`으로 감싸고 반환된 dict에 공개용 `rows` 또는 `rows_scanned`를 지정한다. | 함수 시작·종료와 `metrics.ms`. 명시한 건수만 추가된다. 데코레이터는 예외 및 `error`가 들어 있는 오류 반환을 식별한다. |
| FastAPI OpenAPI | [office.py](../../openwebui/instrumentation/office.py)와 [external.py](../../openwebui/instrumentation/external.py)를 같은 패키지에 복사한다. `app.add_middleware(OfficeOpenAPI, operations={("POST", "/equipment/count"): {"name": "equipment_count", "tool_kind": "sql", "label": "장비 집계"}})`처럼 메서드와 고정 경로를 등록한다. | ASGI 처리 시간과 HTTP 4xx·5xx 또는 예외. 본문을 읽지 않으므로 HTTP 200의 업무 오류나 행 수가 필요하면 핸들러에서 `office_step`을 쓴다. |
| FastMCP | 같은 두 파일을 복사한다. Python MCP SDK의 `mcp.server.fastmcp`에서 `Context`를 `ctx`로 받는다. `@mcp.tool()`을 바깥에, `@office_mcp_tool(tool_kind="rag", label="매뉴얼 검색")`을 안쪽에 붙인다. `ctx`의 이름을 바꾸면 `context_parameter`에 실제 이름을 쓴다. | Streamable HTTP에서 실제 도구 실행 시간과 종료 상태. 계측이 발행할 이름은 두 데코레이터의 `name` 또는 `office_step`의 이름 인자로 지정할 수 있다. |

OpenAPI와 HTTP MCP는 **Admin Panel → Settings → Integrations → Tools → External Tool Servers**에서 대상 연결을 편집한다. **Advanced**의 **Headers**에 아래 두 항목을 추가하고 기존 인증 헤더를 보존한다. Open WebUI v0.13.4에서 서버가 호출할 때 두 템플릿이 실제 채팅 ID와 assistant 응답 메시지 ID로 치환되는지 확인한다. Workspace Python은 `__metadata__`로 같은 ID를 받는다. [도구 서버 연결 편집기](https://github.com/open-webui/open-webui/blob/v0.13.4/src/lib/components/AddToolServerModal.svelte)

```json
{
  "X-OpenWebUI-Chat-Id": "{{CHAT_ID}}",
  "X-OpenWebUI-Message-Id": "{{MESSAGE_ID}}"
}
```

회사가 이미 Open WebUI 환경 변수 `ENABLE_FORWARD_USER_INFO_HEADERS=true`를 사용하는 경우, 사용자와 메타데이터가 있으면 같은 ID를 자동 전달할 수 있다. 이 전역 설정은 사용자 정보도 보내므로 처음 연결할 때는 서버별 두 헤더를 사용한다. 자동 전달 헤더 이름을 바꾼 회사 환경에서는 Open WebUI와 도구 프로세스의 `FORWARD_SESSION_INFO_HEADER_CHAT_ID`, `FORWARD_SESSION_INFO_HEADER_MESSAGE_ID` 값을 맞춘다. HTTP 계측은 두 ID가 모두 있고 치환된 요청에서만 발행한다. 브라우저 직접 호출, stdio 또는 두 값이 전달되지 않는 연결은 기본 필터로 확인한다. 헤더는 LOT 연결용이며 도구 서버 인증은 회사의 기존 방식으로 처리한다. [Open WebUI v0.13.4 헤더 전달 코드](https://github.com/open-webui/open-webui/blob/v0.13.4/backend/open_webui/utils/tools.py#L145-L192) · [계측 전체 예제](../../openwebui/instrumentation/README.md)

옵션을 적용한 다음 아래 순서로 중복을 없앤다.

1. 같은 채팅에서 실행 이벤트가 같은 LOT로 도착하고 완료 아티팩트에 `metrics.ms`가 있는지 확인한다. 계측 코드의 `tool_name`도 화면 배정에 맞춰 정한다.
2. 필터 **`RICH_TOOL_PATTERNS`**에 실제 이름 또는 식별 가능한 별칭을 넣는다. 예를 들어 `["find_tables","corp_kb:search_manual","corp_mes:equipment_count"]`를 저장한다. 직접 보내는 도구만 등록한다.
3. 새 채팅에서 도구 실행마다 시작·종료 한 쌍만 남는지 확인한다. 직접 계측은 매 실행에 자체 ID를 만들므로 `tool_call_id`가 기존 모델의 호출 ID와 다르다. 계측을 끄거나 헤더가 빠졌으면 해당 패턴을 지워 필터 관찰을 되살린다.

<a id="검증"></a>

## 6. 단계별 확인

아래는 회사 모델과 독립적으로 실행하는 약 5분 점검이다. 합성 이벤트는 접속 중인 시청자 화면에도 표시된다. 검증용 수집기 또는 합성 이벤트 표시가 허용된 시간대에 실행한다.

- [ ] **수집기 상태.** Open WebUI 백엔드와 같은 네트워크에서 서버용 주소를 확인한다. `{"ok":true}`를 기대한다. 브라우저용 주소는 시청자 네트워크에서 열어 화면과 **연결됨**을 확인한다.

  ```bash
  OFFICE_WRITE_BASE='http://collector.example.internal:8790'
  curl -fsS "$OFFICE_WRITE_BASE/healthz"
  ```

- [ ] **SSE 연결.** 별도 터미널에서 화면과 동일한 주소의 SSE를 연다. `Content-Type: text/event-stream`과 `event: snapshot`이 먼저 온다. 새 수집기의 스냅샷에는 빈 `runs`와 `recent`가 있을 수 있다. Basic 인증을 쓴다면 `curl`에 `--user '<시청계정>'`을 추가하고 프롬프트에서 비밀번호를 입력한다. SSO는 로그인한 브라우저의 개발자 도구에서 `/stream`을 확인한다.

  ```bash
  OFFICE_READ_BASE='https://office.example.internal'
  curl -fNiS "$OFFICE_READ_BASE/stream"
  ```

  이어서 POST와 채팅을 실행하는 동안 스트림을 열어 둔다. 유휴 시 약 15초마다 `: ping`이 보인다. 확인을 끝내려면 Ctrl+C를 누른다.

- [ ] **수동 POST.** 첫 터미널에서 아래 합성 이벤트를 보낸다. HTTP 200과 `"seq":1`이 응답에 포함된다. 열린 스트림에는 같은 `event_id`의 `delta`와 `"replay":false`가 나온다. 나중에 연결했다면 스냅샷의 `runs[].steps[]`에서 해당 LOT를 찾는다.

  ```bash
  CHECK_ID="$(python3 -c 'from uuid import uuid4; print(uuid4().hex)')"
  CHECK_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  curl -fsS "$OFFICE_WRITE_BASE/events" -H 'Content-Type: application/json' --data-binary @- <<JSON
  {
    "schema_version": 1,
    "event_id": "$CHECK_ID",
    "session_id": "company-smoke",
    "run_id": "LOT-CHECK-$CHECK_ID",
    "agent_id": "company-smoke",
    "role": "analyst",
    "step_id": "turn",
    "step_type": "turn",
    "status": "succeeded",
    "label": "회사 연동 점검",
    "occurred_at": "$CHECK_TIME"
  }
  JSON
  ```

- [ ] **첫 회사 채팅.** 실제 테스트 권한이 있는 사용자로 회사 모델을 선택한다. 필요한 도구가 그 모델이나 채팅에 연결되어 있는지 확인하고, 가상 데이터에 대해 읽기 전용 도구를 한 번씩 요청한다. 예를 들어 “테스트 자료에서 표준 용어를 확인하고, 카탈로그의 테스트 테이블과 샘플 문서 한 건을 찾아줘”라고 쓰고, 회사 도구에 맞게 조정한다. 승인 UI가 있으면 기존 절차로 승인한다. 먼저 도구별 단독 요청을 보내고, 이어서 Workspace Python·OpenAPI·MCP가 함께 쓰이는 요청을 확인한다.
- [ ] **장면과 채팅 대조.** Open WebUI에는 기존 답변이 온다. Agent Office에는 공개 제목 **사용자 질문 분석**으로 LOT가 열리고, 팀 대화에서 담당자 배정과 결과 문자 수 또는 실패 상태가 보인다. 매핑된 SQL은 데이터 팹 조회 작업으로 표시된다. 한 응답의 `turn`과 `tool` 이벤트는 같은 `run_id`로 오고, 한 도구 호출의 시작·종료는 같은 `step_id`로 온다. 정상 완료 시 `turn/succeeded`를 확인한다. 기본 필터만 사용한다면 원래 질문이나 도구 결과 전문은 팀 대화에 나오지 않는다.
- [ ] **권한 확인.** 미승인 브라우저에서는 화면과 `/stream`이 차단되고, 브라우저용 프록시의 `/events`로는 전송할 수 없는지 확인한다. 송신 서버에서만 쓰기 경로가 열려 있어야 한다.

회사 모델에 바로 쓸 범용 E2E 스크립트는 없다. 위 점검 명령과 실제 채팅을 사용한다. `openwebui/e2e.py`는 고정 데모 모델과 도구, 판정 응답을 검사하며 테스트 채팅을 생성한다. `--temporary-collector`는 데모 Tool과 Filter의 Valve를 일시 변경한다. 이 스크립트는 데모 환경에서만 실행한다. [데모 E2E 절차](../../openwebui/README.md#실환경-검증)

<a id="문제-해결"></a>

## 7. 문제 해결

| 증상 | 가능한 원인 | 해결 |
| --- | --- | --- |
| 채팅은 되는데 이벤트가 없다 | 수집기 URL/포트 오류, 서버 접근 차단, 인증·TLS 문제, 송신 비활성화 | Open WebUI 실행 환경에서 `/healthz`와 합성 POST를 확인한다. `COLLECTOR_URL`은 `/events` 앞까지 입력한다. 인증·CA 설정과 `ENABLE_OFFICE_EVENTS` 값을 확인한다. |
| 수동 이벤트는 도착하지만 필터가 모델에서 실행되지 않는다 | 잘못된 ID, 비활성 필터, 저장·런타임 모델 목록 불일치 | **Functions**의 Active와 **Models → Filters**를 확인한다. 새 채팅에서 모델 ID를 대조하고 인증된 `GET /api/models`에서 선택된 ID의 `info.meta.filterIds`를 본다. 워커별로 확인한다. |
| 이벤트는 있는데 LOT가 나뉜다 | 별도 계측이 다른 채팅 ID나 응답 메시지 ID를 사용함 | 수신기의 `session_id`와 `run_id`를 대조한다. `message_id`는 assistant 응답 ID를 사용한다. 두 HTTP 헤더의 치환을 확인한다. HTTP 409는 같은 `run_id`에 다른 세션 또는 에이전트 ID가 들어온 경우다. |
| 도구가 기타 도구에 표시된다 | 분류가 없거나 매핑 이름이 다름 | 원본 이벤트의 `tool_name`으로 규칙을 수정한다. `TOOL_KIND_MAP`에 유효한 JSON 배열 문자열을 저장하고 넓은 규칙보다 위에 놓는다. 전용 장면은 실제 수신 이름으로 연결한다. |
| 도구가 두 번 보이거나 사라진다 | 직접 계측과 필터가 함께 보냈거나, 직접 계측 없이 필터에서 제외됨 | 헤더와 직접 송신을 먼저 확인하고 `RICH_TOOL_PATTERNS`에는 발행에 성공한 도구만 넣는다. |
| 애니메이션 없이 한꺼번에 끝남 | 필터가 응답 끝에서 도구를 관찰했거나, 수집기와 브라우저 사이에서 SSE가 버퍼링됨 | 아래 절차로 같은 LOT의 발생·수신·브라우저 도착 간격을 비교한다. |
| 시작 시각이 도구 서버와 다르거나 종료 직전에 두 이벤트가 붙는다 | 필터가 제안을 관찰하거나 실행 후 결과에서 호출을 복구함. Legacy에서는 결과 출처를 본 뒤 발행함 | 승인 시간과 서버 처리 시간을 분리하려면 해당 도구를 5장 방식으로 계측한다. |
| 프록시 뒤에서 SSE가 끊기거나 모여서 나온다 | 응답 버퍼링, 짧은 유휴 제한, SSE 요청에 로그인 페이지가 반환됨 | `proxy_buffering off`와 15초보다 긴 유휴 제한을 경로 전체에 적용한다. 인증한 상태의 `curl -N` 또는 브라우저에서 응답 유형과 keepalive를 확인한다. |
| 브라우저에 CORS 오류가 난다 | 다른 origin의 수집기 주소를 직접 호출함 | 기본처럼 화면과 `/stream`을 같은 origin에서 제공한다. 별도 클라이언트가 필요하면 실제 요청 origin을 `CORS_ORIGINS`에 정확히 넣고 재시작한다. |
| 브라우저에 mixed content 오류가 난다 | HTTPS 페이지가 HTTP 화면이나 SSE를 읽으려 함 | HTTPS 프록시의 화면과 `/stream`을 사용한다. 필터의 서버 간 URL은 승인된 내부 경로로 별도 확인한다. |
| 턴 시작만 있거나 일부 도구의 결과가 없다 | 버전·호출 모드에 따라 훅 구조가 다름. Legacy 결과에 도구 출처가 없거나, 모델 오류·취소로 완료 경로가 끊김 | Native 스트리밍 브라우저 채팅으로 먼저 비교한다. 아래 훅 표를 참고하고, 정확한 완료 기록이 필요한 도구는 직접 계측한다. |
| Valves가 기본값으로 돌아왔다 | 새 Function을 만들었거나 내보낸 기본 예시를 다시 넣음 | 적용한 Function ID와 백업을 확인해 Valves를 복원한다. 관리 API의 필터 전용 갱신은 주소만 덮어쓰며, 수동 절차에서는 회사 매핑 값을 별도로 보관한다. |
| 큰 결과가 잘리거나 이벤트가 없다 | 필터 기본 요약·길이 제한 또는 수집기 v1 검증에서 HTTP 422 | 문자 수 요약과 미리보기는 8장의 한도를 확인한다. 직접 발행한 아티팩트는 UTF-8 JSON 2,048바이트 이하, `summary`는 280자 이하로 줄이고 수동 POST 응답의 검증 오류를 확인한다. |
| 서버마다 이벤트 시각이 엇갈린다 | 호스트 시계 차이 또는 브라우저의 표시 시간대 | 호스트 시간을 회사 시간 동기화 서비스와 맞춘다. 같은 LOT의 수신 순서는 `seq`, 서버의 처리 시간은 계측의 `metrics.ms`로 비교한다. |

### 애니메이션 없이 한꺼번에 끝남

LOT가 열린 뒤 담당자가 움직이기 전에 판정까지 뜨면, Agent Office 주소 끝에 `/?debug=timing`을 붙여 화면을 **채팅 전에** 열고 새 LOT를 실행한다. 같은 LOT에서 이벤트 발생 시각(`occurred_at`), 수집기 수신 시각(`received_at`), 브라우저 도착 간격을 비교한다. 수집기 쪽 기록은 저장소 루트에서 다음 명령으로 확인한다.

```bash
cd poc
.venv/bin/python -m collector.diagnose --url 'http://collector.example.internal:8790'
```

Compose 배포에서는 저장소 루트에서 컨테이너 안의 진단기를 실행할 수 있다.

```bash
docker compose exec collector sh -c 'python -m collector.diagnose --url "http://127.0.0.1:$PORT"'
```

최근 LOT별 이벤트 수, 도구 이벤트 수, 종료 상태와 발생·수신 시간 폭이 나온다. 한 LOT만 보려면 진단 명령 끝에 `--run 'LOT-…'`으로 실제 ID를 지정한다.

- **도구가 아예 실행되지 않은 경우.** Open WebUI v0.13.4 Native function calling에서 확인했다. 웹 UI의 `chat_id`와 메시지 `id`를 포함한 요청은 `stream: true`일 때 도구 6회와 수집기 이벤트 19건을 24초 동안 실시간으로 보냈고, 같은 요청의 `stream: false`는 도구 0회로 약 2.5초 뒤 실패했다. `chat_id` 없는 `/api/chat/completions` 요청도 `tool_ids` 유무와 관계없이 도구 0회였다. 다른 버전은 미확인이다. 진단기가 “도구가 실행되지 않고 끝남”을 표시하고, 답변에 조회 결과가 없다면 이 경우다. **Stream Chat Response**를 켜고 Open WebUI 웹 채팅에서 다시 확인한다. API 클라이언트는 웹 UI처럼 `chat_id`와 `id`를 보내고 `stream: true`를 사용한다.
- **도구 이벤트 발생 시각부터 몰린 경우.** 도구 이벤트는 발생했지만 수집기까지 늦게 도착한 실행을 확인한다. 스트리밍이 켜져 있는데도 이벤트 시각이 몰리면 Pipe나 모델 제공자가 실제로 응답을 나눠 보내는지 점검한다. 스트리밍 설정을 확인할 때 관리자는 **Workspace → Models → 대상 모델 → Advanced Params → Stream Chat Response**를 켜고 새 채팅으로 확인한다. 설정을 상속하면 채팅·계정의 고급 설정과 관리자가 지정한 모델 기본값도 확인한다. Workspace 도구에 `@office_tool`을 붙이면 실행 시점에 시작·종료를 발행한다. [Open WebUI 스트리밍 설정](https://docs.openwebui.com/features/chat-conversations/chat-features/chat-params/) · [5장 선택 계측](#계측)
- **수집기는 나눠 받았는데 브라우저 도착만 몰린 경우.** 수집기 직결 주소와 브라우저용 프록시 주소에서 각각 `curl -N '<주소>/stream'`을 채팅 전에 실행한다. 직결 쪽의 `delta`가 여러 차례 도착하는 동안 프록시 쪽에서 모여 나온다면 2장의 Nginx `location = /stream`에 `proxy_buffering off;`를 적용하고 중간 게이트웨이의 SSE 응답 버퍼링도 해제한다. 유휴 상태에서는 약 15초 간격으로 `: ping`이 도착하는지 확인한다. SSO 환경에서는 로그인한 브라우저의 타이밍 화면으로 비교한다.

접속 중 한꺼번에 받은 이벤트는 화면이 도착 순서대로 간격을 두고 재생한다. 이때 보이는 도구 동작 시간은 화면 재생 시간이다. 실제 실행 시간은 직접 계측한 도구의 `metrics.ms`로 확인한다. 이미 끝난 LOT는 화면을 열 때 마지막 상태로 표시된다.

### 버전과 호출 모드별 필터 관찰 시점

| v0.13.4 검증 경로 | 필터가 쓰는 정보 |
| --- | --- |
| 공통 | `inlet`에서 턴을 연다. 종료는 채팅의 `outlet` 또는 관찰한 오류·취소 신호를 사용한다. |
| Native · Python / OpenAPI / HTTP MCP | `stream`에서 호출 이름과 ID를 보고, 다음 `request`의 assistant 도구 호출과 tool 결과를 ID로 묶는다. `outlet`의 구조화된 `function_call` / `function_call_output`에서도 보완한다. |
| Legacy · 같은 세 유형 | 실행 후 `request`나 `outlet`의 출처 중 `tool_result: true`를 읽는다. 결과 출처가 없으면 시작·종료를 확보하지 못할 수 있다. |
| 구버전 및 기타 경로 | v0.6.43의 경우 같은 `request` 훅이 없어 코드에 다음 `stream`의 `__body__.messages` 및 출처를 읽는 경로가 있다. 비스트리밍 및 `chat_id` 없는 API 호출은 v0.13.4 Native에서 도구가 실행되지 않는 것을 확인했으며, 기타 회사 버전·호출 모드는 별도 확인한다. |

OpenAPI가 HTTP 200으로 업무 오류를 반환하거나 MCP가 오류를 정규화하면 필터가 실패로 표시할 수 있다. 오류 표시가 없는 평문이나 완료 근거가 없는 호출은 결과를 확정할 수 없다.

<a id="보안과-개인정보"></a>

## 8. 보안·개인정보

다음 표는 **기본 필터가 수집기로 보내는 JSON** 기준이다. Open WebUI의 기존 모델·도구 요청과 5장의 직접 계측은 각각의 전송 규칙을 따른다.

| 상황 | 필터가 보내는 필드와 값 |
| --- | --- |
| 공통 | `schema_version=1`, `event_id`, `session_id`(채팅 ID 최대 128자, 없으면 LOT), `run_id`(응답 ID에서 하이픈을 빼고 앞 8자를 대문자로 만든 `LOT-…`, ID가 없으면 요청 내부 임시 ID 사용), 고정 `agent_id=agent_office_anomaly_analyst`와 `role=analyst`, `step_id`, `step_type`, `status`, 공개 `label`, UTC `occurred_at`. 턴 외 단계에는 `parent_step_id="turn"`, 턴·질문 해석·보고의 일부 이벤트에는 `stage`를 보낸다. `seq`는 수집기가 부여한다. |
| 도구 시작·종료 | 위 공통 필드와 `tool_call_id`, `tool_name` 각 최대 128자, 도구 `label` 최대 120자, 분류에 해당할 때 `tool_kind`, `artifact.kind`·`title`(제목 최대 100자)과 인자 **키 이름**의 요약 `artifact.items`. 첫 6개 키 중 지원 문자로 된 1~32자 키만 요약에 포함한다. 시작 `summary`는 관찰 경로를 나타내는 문구, 종료 `summary`는 인식한 결과 텍스트의 문자 수다. |
| 지원 판정 형식 | 성공한 assistant 답변에 `판정: 이상 확인`, `판정: 이상 없음`, `판정: 데이터 이상` 중 하나가 있으면 `answer`에 `artifact.kind="verdict"`와 판정 제목을 보낸다. `의심 공정:`과 `근거 요약:` 값이 있으면 각각 최대 65자·200자로 정리해 `artifact.items` 및 합친 `summary`에 포함한다. `<details>…</details>` 블록은 판정 추출 전에 제외한다. |
| `INCLUDE_SQL_TEXT=true` | SQL 분류일 때 `sql`, `query`, `statement` 중 SQL로 인식한 첫 문자열을 정리해 `artifact.sql`에 최대 250자를 추가한다. 조각난 인자는 완료 이벤트에서야 보일 수 있다. |
| `INCLUDE_RESULT_PREVIEW=true` | 첫 결과 텍스트 조각을 정리해 종료 `summary`에 최대 120자를 추가한다. 처음 2,048자에 SQL 키워드가 있거나 처음 256자에 `data:`가 보이면 미리보기를 생략한다. |
| 나머지 Valve 변경 | `TOOL_KIND_MAP`은 분류와 공개 라벨을 바꾼다. `RICH_TOOL_PATTERNS`는 일치한 도구의 필터 이벤트를 생략한다. `COLLECTOR_URL`은 전송 목적지를 바꾸고 `ENABLE_OFFICE_EVENTS=false`는 필터 발행을 멈춘다. 별도 계측은 자체 설정으로 계속 발행할 수 있다. |

기본 이벤트는 프롬프트, 추론·답변 전문, 도구 인자 값·결과 원본, 예외 원문, 사용자 이름·이메일·API 키를 발행 필드로 담지 않는다. 다만 판정 문구, 업무 이름, 인자 **키**, 채팅·호출 식별자도 사내 데이터다. 공개 라벨과 판정 양식을 설계할 때 고객명, 사번, 실제 LOT 번호와 비밀 값을 제외한다. 기본 필터에는 판정 요약만 따로 끄는 Valve가 없다.

미리보기와 판정 문구는 흔한 Bearer·Basic 토큰, 일부 키 형식, 계정이 포함된 URL을 가린다. `authorization`, `api_key`, `token`, `secret`, `password`, `cookie` 같은 키에 값이 붙은 패턴을 찾으면 그 값부터 문자열 끝까지 가린다. SQL 옵션은 작은따옴표 문자열과 주석을 먼저 치환한다. 테이블명, 컬럼명, 숫자와 일반 문장은 남을 수 있다. 두 미리보기 Valve는 기본값 `false`로 운영한다. 직접 계측이 발행하는 항목은 실행 이름·상태·시각·공개 레이블, LOT 및 호출 식별자와 명시한 건수·경과 시간이다. [필터 구현](../../openwebui/functions/agent_office_filter.py) · [선택 계측 구현](../../openwebui/instrumentation/office.py)

**접근과 보관.** 수집기에는 인증과 LOT별 열람 권한이 없다. `/stream`을 볼 수 있는 시청자는 같은 수집기의 모든 사용자의 LOT를 볼 수 있다. 화면과 스트림에 같은 인증 정책을 적용하고, 쓰기 경로와 수집기 포트는 승인된 송신 서버만 접근하게 한다. 접근 범위가 다른 조직은 수집기를 분리한다. CORS는 브라우저의 교차 origin 정책이다. 서버의 인증이나 방화벽은 별도로 적용한다.

이벤트는 프로세스 메모리에만 보관한다. 재생 링의 기본값은 최근 512건이고 스냅샷은 최근 최대 16건과 실행별 최신 단계 상태를 제공한다. 실행 상태와 이벤트 ID 중복 제거 기록은 링과 별도이며 TTL과 상한이 없다. 재시작하면 모두 사라진다. 현재 앱은 이벤트 본문을 파일에 저장하지 않는다. Uvicorn과 프록시는 요청·접속 로그를 별도로 남길 수 있으므로 본문, 인증 헤더 및 원본 이벤트 덤프의 로깅은 회사 정책에 맞춰 제한한다. 기본 필터는 HTTP 전송 실패를 조용히 버리므로 로그만으로 발행 성공 여부를 판단하기 어렵다.

<a id="운영"></a>

## 9. 운영

- **업그레이드.** 배포에 쓴 이미지와 소스 리비전, 회사 Valves, 모델의 필터 연결, 프록시 설정을 버전과 함께 보관한다. 새 수집기와 필터를 시험 모델에서 검증한 뒤 적용한다. Compose 온라인은 새 리비전에서 `docker compose up --build -d`, 폐쇄망은 새 이미지를 `docker load`한 뒤 `docker compose up --no-build --pull never -d`로 적용한다. 필터는 설치한 방식으로 갱신한 뒤 Valve, 모델 연결, SSE, 세 도구의 시작·종료를 다시 확인한다. 서비스 재생성 시 메모리 LOT 상태는 초기화된다.
- **롤백·제거.** 구버전으로 되돌릴 때는 보관한 이미지와 필터 소스, Valves를 복원한 뒤 6장을 반복한다. 연동을 제거할 때는 대상 모델 **Filters**에서 필터를 떼고 저장한다. 공유하는 모델이 더 없다면 Functions에서 비활성화하거나 제거한다. 직접 계측을 적용한 경우 도구 프로세스의 송신 설정도 끈다. 마지막으로 Compose는 `docker compose stop collector`, 직접 실행은 Ctrl+C 또는 사내 서비스 관리자로 수집기를 중지한다.
- **모니터링.** `/healthz`는 수집기 프로세스의 응답을 확인한다. 프록시의 SSE 4xx/5xx·재연결과 수집기의 RSS, HTTP 409/422를 관찰한다. Compose의 요청 로그는 `docker compose logs collector`에서 볼 수 있다. 정기 합성 채팅으로 같은 LOT에 시작과 종료가 모이는지 확인한다. 필터의 메모리 큐는 모듈당 최대 256건, HTTP 제한은 0.5초다. 큐 포화·네트워크 오류·프로세스 종료 시 이벤트가 유실될 수 있다.
- **용량.** 수집기는 **한 프로세스**로 운영한다. 여러 워커나 복제본은 메모리를 공유하지 않아 POST를 받은 곳과 SSE를 제공한 곳의 상태가 갈라질 수 있다. `RING_SIZE`는 재연결 시 재생할 이벤트 수다. 분당 이벤트 수와 예상 단절 시간을 곱해 필요한 링 크기를 추정하고, 스냅샷 크기와 프로세스 메모리를 따로 측정한다. 시청 브라우저 탭마다 SSE 연결 하나가 열리고 각 연결에 이벤트가 전달된다. 시청자 수 상한은 검증되지 않았으므로 예상 이벤트율과 동시 탭 수로 프록시 연결 수·메모리·송신량을 시험한다. LOT에 쓰는 8자 접두사는 장기·대규모 운용에서 충돌할 수 있다. [수집기 상태와 SSE 구현](../collector/app.py)

<a id="faq"></a>

## 10. FAQ

### 회사 모델이나 기존 도구를 교체해야 하나?

기존 Workspace 모델에 필터를 장착한다. 도구 서버 변경은 실행 지점의 시간이나 공개 지표가 필요할 때 선택한다. Open WebUI 뒤의 별도 에이전트 서버가 도구를 직접 실행하면 서버에서 [emitter SDK로 연결](INTEGRATION_GUIDE.md)한다.

### 인터넷이나 관리자 API 키 없이 설치할 수 있나?

완성 이미지 또는 웹 빌드와 wheel을 반입하고, `--export`로 준비한 필터를 관리 화면에서 수동 등록한다. 브라우저가 읽는 화면 에셋과 글꼴은 반입한 빌드에 포함된다. 회사 모델과 도구가 평소 의존하는 연결은 별도로 확보한다.

### 왜 같은 채팅에서 LOT가 바뀌나?

LOT는 채팅방이 아닌 assistant 응답 한 건 단위다. 같은 응답의 필터와 직접 계측을 합치려면 두 곳에 동일한 채팅 ID와 응답 메시지 ID가 전달되어야 한다.

### 채팅이 정상인데 최종 판정 카드가 없는 이유는?

기본 필터가 지원하는 판정 제목과 줄 형식은 8장에 있다. 일반 응답은 턴 완료와 도구 상태로 관찰한다. 회사 업무용 공개 판정 문구가 필요할 때는 모델 답변 형식과 열람 범위를 먼저 정한다.

### 회사 테이블마다 전용 FOUP나 도구 담당자를 붙일 수 있나?

가능하다. SQL 분류만으로는 회사 테이블에 대한 전용 FOUP가 생기지 않으며 식별할 수 없는 테이블은 공용 캐리어를 쓴다. 장면 설정에 회사 테이블 슬롯, 도구 이름, 소품과 담당자를 연결한다. [도구 추가](ADD_A_TOOL.md) · [에셋 편집](ASSETS.md)

<a id="opencode-연동"></a>

## 11. opencode 연동

회사 질문 서버의 검증 버전은 **OpenCode 2.3.2**다. 저장소에서 `scripts/run-opencode.sh check`를 실행하면 팀 예제를 `.agent-office/team.json`에 준비한다. 파일을 편집하고 같은 명령으로 구성원별 모델과 허용 도구를 점검한다. 런처가 타임라인과 질문 가드 플러그인을 프로젝트 안에 설치하며 사용자 전역 opencode 설정은 그대로 유지된다. [설치와 모델 설정](../../opencode/README.md)

opencode 실행 환경의 `AGENT_OFFICE_COLLECTOR_URL`에 회사 수집기 주소를 지정한다(기본 `http://127.0.0.1:8790`). 수집기와 웹을 먼저 갱신한 뒤 `run-opencode.sh serve`로 플러그인이 포함된 질문 서버를 띄운다. 같은 질문에서 MCP 두 곳을 호출하고 하위 에이전트 두 명에게 파일 확인을 맡겨 본다. 화면에 짧은 LOT 번호, MCP 담당자의 대화, 각 위임의 보고와 리더의 답변 전달이 표시된다. 원본 이벤트의 전체 `run_id`로 실행을 식별하고 `parent_step_id`로 어떤 위임에서 나온 호출인지 추적한다.

`manifest.json`의 `mcp_servers`에는 서버 이름 패턴, 담당자, 스테이션, 작업·성공·오류 동작을 지정한다. 기본 여섯 규칙은 회사에서 바꿀 수 있는 예시다. 예를 들어 `plant_clickhouse`는 쿼리 엔지니어, `plant_catalog`는 데이터 스튜어드가 맡는다. `subagents`에서 에이전트 유형에 맞는 기본 담당자를 지정하고 `spare_members`에서 예비 인력의 이름과 자리를 편집한다. 회사 MCP 배역을 바꾼 후 화면을 새로 고친다. [매니페스트](../web/public/manifest.json)

기본 설정은 도구 이름과 분류, 인자 키, 결과 길이, 허용된 작업 설명·제목과 할 일 진행률을 전송한다. 팀 대화에는 리더가 작성한 중간 발언·최종 답변과 위임받은 조사원의 보고가 Markdown으로 표시된다. 모델이 인용한 사내 문서나 조회 결과도 모든 시청자가 읽을 수 있다. 긴 말풍선은 **더 보기**로 펼친다. 사용자 질문 원문도 팀 대화에 표시한다(최대 280자). 질문을 숨기려면 `AGENT_OFFICE_SHARE_QUESTION=0`을 설정한다. 모델 발언 공유만 끄려면 `AGENT_OFFICE_SHARE_SPEECH=0`을 설정한다. `AGENT_OFFICE_SHARE_LABELS=0`은 작업 제목과 모델 발언을 함께 숨긴다. 두 경우 모두 기존 작업 문구를 사용한다. 공급자가 제공하는 추론 요약은 기본으로 끄며, 발언 공유 중에 `AGENT_OFFICE_SHARE_THINKING=1`로 최대 200자까지 표시할 수 있다. 설정 변경 후 질문 서버를 재시작한다. [항목별 전송 범위](../../opencode/README.md)

<a id="직접-질문"></a>

## 12. Agent Office에서 직접 질문하기 (opencode)

팀 대화 아래에서 첫 질문을 보내면 opencode가 대화를 만들고 제목을 붙인다. 후속 질문은 같은 대화의 앞선 질문·답변과 작업 기록을 이어받는다. 사무실에서는 질문마다 별도의 LOT가 열리고, 팀 대화에서는 같은 대화의 이전 LOT를 펼쳐 볼 수 있다. 질문한 탭은 최종 답변을 Markdown으로 읽고 복사할 수 있다.

- **새 대화**를 누르면 작업 폴더를 다시 선택할 수 있고, 다음 질문을 보낼 때 새 세션이 열린다. 대화 목록에서 이전 제목을 선택하면 그 세션을 다시 사용한다. 브라우저는 현재 대화 ID를 기억한다.
- 대화 메뉴에서 이름을 바꾸거나 삭제할 수 있다. 삭제하면 opencode의 원문과 하위 세션도 함께 삭제된다. 같은 프로젝트의 질문 권한을 가진 사람이 대화 목록을 공유한다.
- 입력창에는 모델이 최근 응답에서 보고한 토큰 수와 opencode가 제공하는 모델의 컨텍스트 한도가 표시된다. 80%부터 황색으로 표시한다. 요약 직후처럼 측정값을 알 수 없으면 대시(—)로 표시한다.
- **대화 요약**은 opencode에 현재 세션의 압축을 요청한다. 자동 압축도 opencode가 판단하며, 최근 압축이 자동으로 완료되면 입력창에 표시된다.

```mermaid
flowchart LR
    B["질문자 탭"] -->|"POST /ask · HTTPS (+ 선택 토큰)"| C["수집기 · FIFO 대기열"]
    C -->|"새 세션 생성 또는 기존 세션에 후속 질문"| O["전용 opencode serve"]
    O --> M["읽기 전용 카탈로그 · 생산 데이터 MCP"]
    O -->|"플러그인 · 공개 작업 이벤트"| C
    C -->|"POST의 SSE 응답 · 대기 순번, 세션 ID, 답변"| B
    C -->|"GET /stream · 공개 LOT 진행 및 팀 대화"| V["질문자와 다른 시청자"]
```

### 회사 PC 빠른 시작

회사 PC에 이미 설치된 opencode 2.3을 그대로 쓰고, 설정은 저장소의 `.agent-office/` 안에만 만든다. 사용자 전역 opencode 설정(`~/.config/opencode`)은 읽지도 수정하지도 않는다.

**LLM은 OpenAI 호환 API 하나를 저장소 `.env`의 네 변수로 지정한다.** 사내에서는 이 값만 바꾸면 리더와 조사원이 회사 LLM을 쓴다. `.env`는 git에 올라가지 않는다. 같은 이름의 프로세스 환경 변수가 있으면 그 값이 우선한다.

| 변수 | 예 | 용도 |
| --- | --- | --- |
| `OFFICE_LLM_BASE_URL` | `https://llm.example.internal/v1` | OpenAI 호환 API 기준 주소(`/chat/completions` 앞까지) |
| `OFFICE_LLM_API_KEY` | `sk-...` | API 키 |
| `OFFICE_LLM_MODEL` | `deepseek-ai/deepseek-v4.1-flash-1017` | 리더 모델 ID (`strong`) |
| `OFFICE_LLM_MODEL_FAST` | `zai-org/glm-5.3-flash` | 조사원 모델 ID (`fast`). 비우면 `OFFICE_LLM_MODEL`을 쓴다. |

1. 저장소를 받고 수집기·웹을 준비한다: `git pull`, `cd poc && uv venv --python 3.12 && uv pip install -r collector/requirements.txt`, `npm --prefix poc/web ci && npm --prefix poc/web run build`.
2. `cp .env.example .env` 후 `OFFICE_LLM_*` 네 값을 회사 LLM으로 채우고, `scripts/run-opencode.sh check`로 `.agent-office/team.json`을 만든다.
3. 팀 파일을 편집한다.
   - `providers`·`models`: 기본값이 위 `OFFICE_LLM_*` 변수를 가리키므로 보통 고칠 필요가 없다. 공급자를 여러 개 쓸 때만 추가한다.
   - `mcp`: 회사 MCP 서버 이름·URL·인증 헤더. 예제의 `plant_catalog`, `plant_clickhouse`는 데모 이름이므로 회사 서버 이름으로 바꾼다.
   - `agents.<이름>.tools`: 허용할 도구. MCP 도구는 `<서버이름>_<도구이름>` 형식이며 `<서버이름>_*`로 한꺼번에 허용할 수 있다.
4. `scripts/run-opencode.sh check`로 에이전트별 모델·도구 표를 확인한다.
5. 질문 서버와 수집기를 띄운다. 회사 opencode가 PATH에 있으면 자동으로 사용하고, 다른 경로면 `AGENT_OFFICE_OPENCODE_BIN`에 지정한다.
   ```bash
   AGENT_OFFICE_PROJECT_DIR=/srv/office-analysis scripts/run-opencode.sh serve
   scripts/run-live.sh 8790
   ```
6. 브라우저에서 `http://<서버>:8790`을 열고 팀 대화 아래 입력창으로 질문한다. `GET /ask/config`가 `{"enabled":true,...}`이면 정상이다.

### 질문 서버 설치

질문 서버는 **@opencode/cli 2.3.2**로 실행한다. 전용 서비스 계정과 작업 디렉터리를 준비한다. 그 디렉터리에는 모든 질문자가 조회해도 되는 승인 자료만 두고 읽기 전용으로 마운트한다. 자료를 외부로 연결하는 심볼릭 링크나 마운트도 제거한다. `grep`는 검색식에 권한을 적용하므로 `read`의 비밀 파일명 차단 규칙만으로 디렉터리 전체 검색을 제한할 수 없다. 서비스 설정, DB 접속정보, opencode 상태 디렉터리와 비밀 파일은 작업 디렉터리 밖에 둔다. [V2 권한](https://opencode.ai/docs/permissions/)

저장소 루트에서 다음 명령을 사용한다. 첫 `check`가 만든 `.agent-office/team.json`에서 `providers`와 `mcp`에 회사의 엔드포인트와 인증 참조를 지정한다. `models`에 모델 ID를 등록하고 각 팀원의 `model`에 해당 별칭을 지정한다. `tools`에는 허용할 조회 도구와 MCP 도구를, `delegates_to`에는 위임할 조사원 이름을 적는다. SQL 계정은 필요한 뷰만 SELECT할 수 있도록 제한한다. [팀 예제](../../opencode/team.example.json) · [설정 스키마](../../opencode/team.schema.json)

```bash
scripts/run-opencode.sh check
# 팀 파일을 편집한 뒤 검증하고 승인된 자료 디렉터리에서 기동한다.
scripts/run-opencode.sh check
AGENT_OFFICE_PROJECT_DIR=/srv/office-analysis scripts/run-opencode.sh serve
scripts/run-live.sh 8790
```

`check`는 비밀을 해석하지 않고 모델과 도구 표를 출력한다. `serve`는 설정, 에이전트 Markdown, 플러그인과 공개 명단을 생성하고 기본 포트 4096에서 실행한다. 서버의 HOME, XDG 상태·설정·캐시는 저장소의 `.agent-office/` 안에 둔다. 모델과 MCP 인증값은 환경 변수 또는 키 파일을 참조한다. 저장소의 팀 파일에 원문을 넣으면 검증이 실패한다. 로컬 수집기는 같은 디렉터리의 `opencode.url`, `opencode.password`를 사용하고, `AGENT_OFFICE_ASK_USE_TOKEN=1`일 때만 `ask.token`으로 질문을 제한한다. 토큰을 쓰는 경우 그 값만 질문자에게 전달한다.

팀을 바꾸면 `scripts/run-opencode.sh stop` 후 `serve`를 다시 실행하고 웹을 새로 고친다. 구성원을 가리키거나 선택하면 모델 별칭·ID와 허용 도구가 보인다. 새 조사원은 매니페스트의 `subagents`와 `spare_members`로 배정된다. 수집기가 별도 호스트·컨테이너에 있으면 생성된 `opencode/roster.json`만 읽기 전용으로 제공하고 `AGENT_OFFICE_TEAM_ROSTER`에 그 경로를 지정한다.

### 수집기와 브라우저 설정

| 수집기 환경 변수 | 기본값 | 용도 |
| --- | --- | --- |
| `AGENT_OFFICE_OPENCODE_URL` | 비어 있음 | 수집기가 접근하는 opencode 기준 URL. 로컬 질문 서버는 `http://127.0.0.1:4096`. 컨테이너의 loopback은 같은 컨테이너만 가리킨다. |
| `AGENT_OFFICE_ASK_TOKEN` | 비어 있음 | 선택. 질문 제출·취소 및 대화 목록·관리용 공유 비밀. 비워 두면 화면에 접속한 누구나 토큰 없이 질문할 수 있다(사내망 전용 배포 기준). URL만 설정해도 입력창이 활성화된다. 로컬 런처는 `AGENT_OFFICE_ASK_USE_TOKEN=1`일 때만 `ask.token`을 사용한다. |
| `AGENT_OFFICE_OPENCODE_AGENT` | 팀 파일의 `default_agent` (명단이 없으면 `office-analyst`) | 별도 운영 중인 서버에서 명단 없이 질문할 때 지정하는 주 에이전트. |
| `AGENT_OFFICE_OPENCODE_AUTH` | 비어 있음 | opencode 서버의 Basic 인증값 `사용자명:암호`. 2.3.2 사용자명은 `opencode`로 고정. |
| `AGENT_OFFICE_ASK_CONCURRENCY` | `1` | 서로 다른 대화에서 동시에 실행할 질문 수. 초과분은 FIFO로 대기한다. 같은 대화에 처리 중인 질문이나 요약이 있으면 중복 요청은 409로 거절된다. |
| `AGENT_OFFICE_ASK_TIMEOUT` | `600` | 대기 시간을 포함한 질문 제한(초). 초과한 실행은 중단 후 정리한다. |
| `AGENT_OFFICE_CONVERSATION_RETENTION_DAYS` | `30` | 마지막 활동 후 대화를 보존할 일수. 수집기가 시작할 때와 이후 하루마다 만료된 대화를 정리한다. |

Compose는 저장소의 환경 값을 수집기 서비스에 전달한다. 질문 권한을 제한하려면 충분히 긴 임의 값을 공유 토큰으로 발급해 해당 사용자에게만 전달한다. 서비스 기동 후 HTTPS의 `GET /ask/config`에서 `"enabled":true`를 확인한다(`token_required`가 토큰 사용 여부). 대기열·취소 요청과 공개 LOT 상태가 같은 프로세스에 있으므로 수집기는 단일 워커로 실행한다.

토큰을 설정한 경우 질문자는 토큰을 해당 탭에서 한 번 입력한다. 브라우저는 토큰을 탭의 `sessionStorage`에 보관하고 질문 및 대화 관리 요청의 `X-Ask-Token` 헤더에 넣는다. 첫 질문은 `{"question":"…"}`, 후속 질문은 `{"question":"…","conversation_id":"…"}`로 보낸다. opencode 암호나 모델·MCP 자격 증명은 수집기와 서버에서만 사용한다. 공유 단말에서는 사용 후 탭을 닫는다. 브라우저 앞에 사내 인증을 유지하고 프록시에서 질문 본문, 응답 본문, 토큰 헤더를 기록하지 않는다.

수집기는 직접 생성한 루트 세션만 `.agent-office/conversations.json`에 등록하고, ID·제목·생성 및 갱신 시각·마지막 LOT를 저장한다. 질문·답변과 모델 문맥은 opencode가 보관한다. 대화를 계속하려면 수집기 인덱스와 opencode 데이터 디렉터리를 모두 보존한다. opencode에서 세션이 사라지면 **새 대화**를 선택해 다시 시작한다.

탭을 닫거나 질문을 취소하면 대기 요청은 빠지고 진행 중인 작업은 중단된다. 완료·취소 뒤에도 기존 대화를 다시 선택할 수 있다. 플러그인의 발언 공유가 켜져 있으면 다른 시청자도 공개 `GET /stream`에서 질문·발언·답변을 볼 수 있다. 이미 전달된 공개 이벤트와 모델 제공자·MCP의 로그에는 각 시스템의 보존 정책이 적용된다.

### Nginx와 운영 점검

2장의 브라우저용 HTTPS `server` 블록 안에 아래 location을 추가한다. 기존 `location /`이 허용하는 GET으로 대화 목록과 상세 정보를 읽는다. 프록시 단계마다 개인 SSE 응답의 버퍼링과 캐시를 끄고 유휴 제한을 충분하게 잡는다.

```nginx
location = /ask {
    limit_except POST { deny all; }
    proxy_pass http://127.0.0.1:8790;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 15m;
    gzip off;
}
location ~ ^/ask/[^/]+/cancel$ {
    limit_except POST { deny all; }
    proxy_pass http://127.0.0.1:8790;
}
location ~ ^/conversations/[^/]+$ {
    limit_except GET PATCH DELETE { deny all; }
    proxy_pass http://127.0.0.1:8790;
}
location ~ ^/conversations/[^/]+/summarize$ {
    limit_except POST { deny all; }
    proxy_read_timeout 15m;
    proxy_pass http://127.0.0.1:8790;
}
```

| 증상 | 확인할 사항 |
| --- | --- |
| 입력창이 보이지 않음 | 수집기의 `AGENT_OFFICE_OPENCODE_URL` 설정 후 재시작했는지, 같은 origin의 `/ask/config`가 활성 상태를 반환하는지 확인한다. |
| 제출이 401 또는 프록시 403 | 401이면 탭의 질문 토큰을 확인한다. 403이면 사내 인증과 Nginx의 POST 허용 경로를 확인한다. |
| 대기 순번이 유지됨 또는 결과가 한꺼번에 도착함 | 앞선 질문의 진행과 동시 실행 한도, POST 응답의 `text/event-stream`, 프록시 버퍼링을 확인한다. |
| 세션·MCP 연결 실패 | 수집기에서 opencode 주소에 접근 가능한지, Basic 사용자명과 암호가 일치하는지, 서비스 계정으로 `GET /api/mcp`에서 연결 상태를 확인할 수 있는지 확인한다. |
| 답은 오지만 LOT가 보이지 않음 | opencode 쪽 플러그인 경로, 송신 활성화와 `AGENT_OFFICE_COLLECTOR_URL`, 수집기에서 해당 세션의 이벤트 수신을 확인한다. |
