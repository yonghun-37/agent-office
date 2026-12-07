# 사내 배포와 기존 모델 연결

## 수집기와 웹 실행

저장소 루트에서 `.env.example`을 참고해 `.env`에 환경별 값을 설정한다. 이미 있는 `.env`의 키는 보존한다. 셸 환경 변수가 파일 값에 우선하며, 프로비저닝의 `--collector-url`과 로컬 실행 스크립트의 포트 인자가 최우선이다.

| 변수 | 값과 용도 |
| --- | --- |
| `PORT` | 웹과 수집기의 단일 포트. 기본 8790. 기존 서비스와 나란히 설치할 때 빈 포트를 선택한다. |
| `AGENT_OFFICE_COLLECTOR_URL` | Open WebUI **백엔드**가 접근할 수집기 기준 주소. 예를 들어 두 서비스가 같은 Docker 네트워크면 `http://collector:8940`을 사용한다. 마지막 `/events`는 필터가 붙인다. 시뮬레이터에서도 이 주소를 사용한다. 실행 위치가 다르면 `--url http://host:8940/events`로 재정의한다. |
| `AGENT_OFFICE_PUBLIC_URL` | 사용자 브라우저와 E2E 실행기가 접근할 주소. 리버스 프록시 뒤에서는 외부 HTTPS 주소를 지정한다. 웹의 SSE는 같은 origin의 `/stream`을 연다. |
| `CORS_ORIGINS` | 별도 웹 origin을 허용할 때 스킴과 포트를 포함해 쉼표로 구분한다. 비어 있으면 기존 로컬 개발 origin을 허용한다. |
| `RING_SIZE` | SSE 재생 버퍼의 이벤트 수. 기본 512, 최솟값 1. 만료된 커서는 현재 스냅샷을 받는다. 실행 상태와 이벤트 ID 중복 제거 기록은 프로세스 메모리에 별도로 보관한다. |
| `OPENWEBUI_URL`, `OPENWEBUI_API_KEY` | 설치 스크립트용 Open WebUI 주소와 관리 키. 수집기 이미지에는 제공하지 않는다. |

```bash
docker compose up --build -d
docker compose ps
```

`AGENT_OFFICE_PUBLIC_URL` 주소를 브라우저에서 열거나 해당 주소의 `/healthz`에서 `{"ok":true}`를 확인한다. 이미지에 포함된 Docker healthcheck도 같은 컨테이너의 `PORT`에서 이 경로를 검사한다. 로컬 venv와 웹 빌드를 사용하는 기존 방식은 `scripts/run-live.sh 8940`으로 실행한다. 수집기에는 인증 계층이 없으므로 열어 둔 포트와 프록시의 접근 범위를 사내 사용 범위에 맞춘다. 프록시의 SSE 응답 버퍼링은 해제한다. 단일 작업 프로세스로 실행하며 재시작하면 메모리 상태가 초기화된다.

## 필터만 장착

관리자가 편집할 수 있는 기존 Workspace 모델 ID를 사용한다. 아래 명령은 모델 조회 후 `agent_office_filter` Function을 생성 또는 갱신하고 활성화한다. 해당 모델의 기존 `meta.filterIds` 끝에 ID를 한 번 추가한다. 활성 모델이면 `GET /api/models`로 채팅 워커의 모델 목록을 갱신해 `info.meta.filterIds`까지 확인한다. 독립된 메모리를 쓰는 워커가 여럿이면 각 워커에서 모델 목록을 갱신한다. 필터 Valves는 같은 Function을 쓰는 모델들이 공유한다. 재등록은 `COLLECTOR_URL`만 갱신하므로 기존 사용자 매핑과 마스킹 설정을 유지한다. 이미 전역인 경우 관리자에게 적용 범위 확인을 요청하고 종료한다. Open WebUI의 모델 저장 API는 모델 구성을 한 번에 저장하므로 장착 도중 같은 모델의 동시 편집을 피한다. [Open WebUI v0.13.4 모델 API](https://github.com/open-webui/open-webui/blob/v0.13.4/backend/open_webui/routers/models.py)

```bash
python3 openwebui/provision.py --filter-only --model existing-workspace-model --dry-run
python3 openwebui/provision.py --filter-only --model existing-workspace-model --collector-url http://collector:8940
```

관리 API를 쓰지 않는 설치에서는 아래 명령으로 파일 두 개를 만든다. 관리자 화면의 **Functions**에서 ID를 `agent_office_filter`로 지정하고 `agent_office_filter.py`의 전체 코드를 붙여 넣어 저장·활성화한다. 전역 적용을 끄고 Valves 화면에 `valves.json`의 값을 입력한다. **Workspace → Models**에서 기존 모델을 편집해 이 필터를 선택하고 저장한다. 관리 화면에서 만든 Function은 스크립트의 관리 표시가 없으므로 이후 갱신도 같은 수동 경로를 사용한다.

```bash
python3 openwebui/provision.py --export /tmp/office-filter --collector-url http://collector:8940
```

## 폐쇄망 빌드

가장 간단한 반입 단위는 완성된 이미지다. 연결된 빌드 머신에서 대상 머신과 같은 CPU 아키텍처로 빌드하고 저장한다.

```bash
docker compose build
docker save agent-office:local -o agent-office-image.tar
# 사내 머신에서
docker load -i agent-office-image.tar
docker compose up --no-build --pull never -d
```

사내에서 소스를 다시 빌드하려면 같은 OS·CPU용 기본 이미지를 미리 반입하거나 사내 레지스트리의 `NODE_IMAGE`, `PYTHON_IMAGE`를 지정한다. 기본값은 각각 `node:22-bookworm-slim`, `python:3.12-slim-bookworm`이다. BuildKit의 단계 선택을 사용한다. 다음 준비 명령은 연결된 Linux 빌드 머신의 저장소 루트에서 실행한다. wheel과 npm 캐시는 Docker 기본 이미지와 같은 Python 3.12, Node 22, libc와 아키텍처에서 만든다.

```bash
mkdir -p offline/wheels offline/npm-cache
python3.12 -m pip download --only-binary=:all: -r poc/collector/requirements.txt -d offline/wheels
npm --prefix poc/web ci --cache "$PWD/offline/npm-cache" --no-audit --no-fund
```

소스, 잠금 파일과 `offline/`을 반입한 뒤 아래처럼 빌드한다. 기본 이미지가 로컬 BuildKit에서 참조 가능해야 한다. `--network=none`은 빌드 명령의 패키지 네트워크 접근을 끈다.

```bash
docker build --network=none --build-arg NPM_DEPS=offline --build-arg PYTHON_DEPS=wheels -t agent-office:local .
docker compose up --no-build --pull never -d
```

Node가 없는 폐쇄망에서는 연결된 머신에서 완성한 `dist/`를 tarball로 반입한다. tar 내부 최상위 폴더 이름은 `dist`여야 한다. 이 경로는 npm 캐시와 Node 이미지를 생략할 수 있다.

```bash
npm --prefix poc/web run build
mkdir -p offline
tar -C poc/web -czf offline/web-dist.tar.gz dist
# offline/web-dist.tar.gz 및 offline/wheels/ 반입 후
docker build --network=none --build-arg WEB_SOURCE=prebuilt --build-arg PYTHON_DEPS=wheels -t agent-office:local .
docker compose up --no-build --pull never -d
```

사내 운영에 배포하는 이미지는 자체 버전 태그 또는 digest로 보관한다. 인증 키는 Git과 빌드 컨텍스트에서 제외된 루트 `.env` 또는 셸에 둔다.
