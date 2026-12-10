# 사내 배포와 opencode 연동 가이드

<a id="배포"></a>

## 1. 배포

명령은 별도 안내가 없으면 저장소 루트에서 실행한다. `<…>`와 `*.example.internal` 주소는 회사 값으로 바꾼다. 수집기 기본 포트는 8790이다.

```bash
test -e .env || (umask 077 && cp .env.example .env)
```

기존 `.env`를 보존하면서 필요한 값만 편집한다. 이 파일의 역할은 Compose 변수 치환과 일부 스크립트의 설정 읽기다. Compose는 수집기 설정과 질문 서버 연결 설정을 컨테이너 환경으로 전달한다. 저장소의 Python 설정 도우미를 쓰는 스크립트는 셸에 설정된 값을 먼저 읽는다. 직접 Uvicorn을 실행하면 수집기는 `CORS_ORIGINS`와 `RING_SIZE`를 프로세스 환경에서 읽는다.

| 값 | 기본값 또는 예제 | 사용처 |
| --- | --- | --- |
| `PORT` | `8790` | Compose의 호스트·컨테이너 포트. 로컬 런처는 명시한 인자 또는 `PORT`를 사용한다. |
| `CORS_ORIGINS` | 빈 값 | 별도 웹 origin이 수집기를 직접 호출할 때 스킴·호스트·포트를 쉼표로 구분한다. 빈 값이면 포트가 붙은 로컬 HTTP 개발 origin을 허용한다. 같은 origin 구성에서는 비워 둔다. |
| `RING_SIZE` | `512` | SSE 재생용 이벤트 수. 1 이상의 정수. |
| `NODE_IMAGE`, `PYTHON_IMAGE` | `node:22-bookworm-slim`, `python:3.12-slim-bookworm` | Compose가 Docker 빌드에 넘기는 기본 이미지. 사내 레지스트리 태그로 바꿀 수 있다. |
| `NPM_DEPS`, `WEB_SOURCE`, `PYTHON_DEPS` | 각각 `online`, `build`, `online` | Docker 빌드 단계 선택. 대안은 각각 `offline`, `prebuilt`, `wheels`다. |

### Docker Compose · 온라인

```bash
docker compose up --build -d
docker compose ps
curl -fsS http://127.0.0.1:8790/healthz
```

수집기의 `/healthz`는 `{"ok":true}`를 반환한다. Docker 방화벽에서 송신 서버와 프록시의 접근만 허용한다. 컨테이너에서 접근할 때는 실제로 도달할 수 있는 호스트 주소나 공유 네트워크의 서비스 이름을 사용한다. [Docker와 방화벽](https://docs.docker.com/engine/network/packet-filtering-firewalls/)

<a id="오프라인-배포"></a>

### Docker Compose · 폐쇄망

**완성 이미지 반입**이 가장 간단하다. 인터넷이 되는 머신에서 대상 서버와 같은 CPU 아키텍처로 빌드하고, 이미지 tar와 같은 리비전의 Compose 파일를 반입한다.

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

`scripts/run-live.sh`는 **127.0.0.1**에만 바인딩한다. 별도 호스트에서 접근해야 하면 사내 인터페이스에 수집기를 실행하고 프록시와 송신 서버 주소도 맞춘다.

```bash
RING_SIZE=512 poc/.venv/bin/python -m uvicorn collector.app:app \
  --app-dir poc --host 192.0.2.10 --port 8790
```

### Nginx · 브라우저 HTTPS와 SSE

시청자는 `https://office.example.internal`로 접속한다. 브라우저와 SSE는 같은 HTTPS origin을 사용한다. opencode 플러그인은 서버 전용 주소의 `POST /events`로 보낸다.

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

### 수집기 접근과 보관

**접근과 보관.** 수집기에는 인증과 LOT별 열람 권한이 없다. `/stream`을 볼 수 있는 시청자는 같은 수집기의 모든 사용자의 LOT를 볼 수 있다. 화면과 스트림에 같은 인증 정책을 적용하고, 쓰기 경로와 수집기 포트는 승인된 송신 서버만 접근하게 한다. 접근 범위가 다른 조직은 수집기를 분리한다. CORS는 브라우저의 교차 origin 정책이다. 서버의 인증이나 방화벽은 별도로 적용한다.

이벤트는 프로세스 메모리에만 보관한다. 재생 링의 기본값은 최근 512건이고 스냅샷은 최근 최대 16건과 실행별 최신 단계 상태를 제공한다. 실행 상태와 이벤트 ID 중복 제거 기록은 링과 별도이며 TTL과 상한이 없다. 재시작하면 모두 사라진다. 현재 앱은 이벤트 본문을 파일에 저장하지 않는다. Uvicorn과 프록시는 요청·접속 로그를 별도로 남길 수 있으므로 본문, 인증 헤더 및 원본 이벤트 덤프의 로깅은 회사 정책에 맞춰 제한한다.

수집기는 **한 프로세스**로 운영한다. 여러 워커나 복제본은 메모리를 공유하지 않아 POST를 받은 곳과 SSE를 제공한 곳의 상태가 갈라질 수 있다. `RING_SIZE`는 재연결 시 재생할 이벤트 수다. 분당 이벤트 수와 예상 단절 시간을 곱해 필요한 링 크기를 추정하고, 스냅샷 크기와 프로세스 메모리를 따로 측정한다. 시청 브라우저 탭마다 SSE 연결 하나가 열리고 각 연결에 이벤트가 전달된다. 시청자 수 상한은 검증되지 않았으므로 예상 이벤트율과 동시 탭 수로 프록시 연결 수·메모리·송신량을 시험한다. LOT에 쓰는 8자 접두사는 장기·대규모 운용에서 충돌할 수 있다. [수집기 상태와 SSE 구현](../collector/app.py)

## 2. 도구 매핑

### 팀 구성과 화면 활동

사무실에서 **설정**을 연다. **워크스페이스**에서 기본 폴더를 저장하거나 질문 입력창에서 새 대화의 작업 폴더를 고른다. 허용 범위는 저장소와 `AGENT_OFFICE_WORKSPACE_ROOTS`에 콜론으로 나열한 절대 경로다. 수집기와 질문 서버는 같은 절대 경로로 자료에 접근할 수 있어야 한다.

1. **LLM 공급자**에서 공급자 ID와 기본 URL, 키를 입력한다. **연결 테스트**로 모델을 불러오고 공급자를 저장한 뒤 모델 별칭을 지정한다. 키 입력란은 교체용이며 저장 후에는 설정 여부만 표시한다.
2. **MCP 서버**에서 서버 ID, URL, 인증과 활성화 여부를 저장한다. **도구 불러오기**로 현재 실행 중인 질문 서버를 확인한다. 연결할 수 없으면 팀 설정과 수집 이벤트로 목록을 구성한다. 인증 환경 변수를 직접 참조할 때는 운영자가 설정한 `OFFICE_MCP_<서버ID>_TOKEN`과 같은 접두사의 `_URL` 쌍을 사용한다. MCP 자체 계정에도 필요한 읽기 권한만 부여한다.
3. **에이전트** 목록에서 팀원을 선택하거나 추가한다. **기본**에서 모델 별칭, 위임 대상과 활동을 지정하고 **도구**에서 허용 도구를 고른다. **프롬프트**에서 변수를 삽입한 뒤 **효과 미리보기**로 치환 결과를 확인한다. **외형**에서 캐릭터를 고른다. 팀 설정을 마치면 **팀 저장**을 누른다. **외형 꾸미기**에서 역할 프리셋이나 무작위 조합을 고르고 머리·옷·색상을 조정한다. 사무실과 방진복을 전환하며 동작을 확인한 뒤 **외형 저장**을 누르면 해당 팀원에게 바로 반영된다. 새 팀원은 **외형 적용** 후 **팀 저장**, 팀 구성 패널에서는 **외형 적용** 후 **변경 저장**을 누른다. 리더는 한 명이어야 한다. 자리를 넘긴 인원은 편집기에 표시된다.
4. **활동·장소**에서 활동의 이름, 대화 문구, 구역, 장소와 담당자를 정한다. **도구 매핑**에서 MCP 서버를 고르면 첫 행에서 서버 전체의 활동을, 아래 행에서 개별 도구의 활동을 지정할 수 있다. **규칙 순서 편집**에서 번호를 끌거나 위아래 버튼으로 먼저 적용할 규칙을 옮긴다. 예를 들어 `plant_clickhouse:*`를 데이터 조회에 연결한다. 테스트 입력란으로 먼저 적용되는 규칙을 확인한 뒤 저장한다.
5. **세션 기록**에서 수집기와 질문 서버 연결 상태를 확인한다. 수집기 버퍼에 이벤트가 남아 있는 세션은 **사무실 재생**으로 다시 볼 수 있다.

팀과 도구 권한 변경은 로컬 런처의 `scripts/run-opencode.sh restart` 후 질문 서버에 적용된다. 운영자가 `AGENT_OFFICE_UI_APPLY=1`로 기동한 로컬 수집기에는 재시작 버튼도 나타난다. 외형은 `PUT /office/config`로 `.agent-office/office-config.json`에 저장한다. `AGENT_OFFICE_UI_EDIT=0`이면 설정 쓰기가 차단된다. 설정 콘솔은 신뢰된 사내 관리 경로에서 제공한다. Nginx 읽기 전용 배포에서 편집을 열 때는 관리자 인증을 적용한 `/studio/`의 POST·PUT·DELETE와 `/office/config`의 PUT을 허용한다.

<a id="opencode-연동"></a>

## 3. opencode 연동

회사 질문 서버의 검증 버전은 **OpenCode 2.3.2**다. 저장소에서 `scripts/run-opencode.sh check`를 실행하면 팀 예제를 `.agent-office/team.json`에 준비한다. 파일을 편집하고 같은 명령으로 구성원별 모델과 허용 도구를 점검한다. 런처가 타임라인과 질문 가드 플러그인을 프로젝트 안에 설치하며 사용자 전역 opencode 설정은 그대로 유지된다. [설치와 모델 설정](../../opencode/README.md)

opencode 실행 환경의 `AGENT_OFFICE_COLLECTOR_URL`에 회사 수집기 주소를 지정한다(기본 `http://127.0.0.1:8790`). 수집기와 웹을 먼저 갱신한 뒤 `run-opencode.sh serve`로 플러그인이 포함된 질문 서버를 띄운다. 같은 질문에서 MCP 두 곳을 호출하고 하위 에이전트 두 명에게 파일 확인을 맡겨 본다. 화면에 짧은 LOT 번호, MCP 담당자의 대화, 각 위임의 보고와 리더의 답변 전달이 표시된다. 원본 이벤트의 전체 `run_id`로 실행을 식별하고 `parent_step_id`로 어떤 위임에서 나온 호출인지 추적한다.

`manifest.json`의 `mcp_servers`에는 서버 이름 패턴, 담당자, 스테이션, 작업·성공·오류 동작을 지정한다. 기본 여섯 규칙은 회사에서 바꿀 수 있는 예시다. 예를 들어 `plant_clickhouse`는 쿼리 엔지니어, `plant_catalog`는 데이터 스튜어드가 맡는다. `subagents`에서 에이전트 유형에 맞는 기본 담당자를 지정하고 `spare_members`에서 예비 인력의 이름과 자리를 편집한다. 회사 MCP 배역을 바꾼 후 화면을 새로 고친다. [매니페스트](../web/public/manifest.json)

기본 설정은 도구 이름과 분류, 인자 키, 결과 길이, 허용된 작업 설명·제목과 할 일 진행률을 전송한다. 팀 대화에는 리더가 작성한 중간 발언·최종 답변과 위임받은 조사원의 보고가 Markdown으로 표시된다. 모델이 인용한 사내 문서나 조회 결과도 모든 시청자가 읽을 수 있다. 긴 말풍선은 **더 보기**로 펼친다. 사용자 질문 원문도 팀 대화에 표시한다(최대 280자). 질문을 숨기려면 `AGENT_OFFICE_SHARE_QUESTION=0`을 설정한다. 모델 발언 공유만 끄려면 `AGENT_OFFICE_SHARE_SPEECH=0`을 설정한다. `AGENT_OFFICE_SHARE_LABELS=0`은 작업 제목과 모델 발언을 함께 숨긴다. 두 경우 모두 기존 작업 문구를 사용한다. 공급자가 제공하는 추론 요약은 기본으로 끄며, 발언 공유 중에 `AGENT_OFFICE_SHARE_THINKING=1`로 최대 200자까지 표시할 수 있다. 설정 변경 후 질문 서버를 재시작한다. [항목별 전송 범위](../../opencode/README.md)

<a id="직접-질문"></a>

## 4. Agent Office에서 직접 질문하기 (opencode)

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

1장의 브라우저용 HTTPS `server` 블록 안에 아래 location을 추가한다. 기존 `location /`이 허용하는 GET으로 대화 목록과 상세 정보를 읽는다. 프록시 단계마다 개인 SSE 응답의 버퍼링과 캐시를 끄고 유휴 제한을 충분하게 잡는다.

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
