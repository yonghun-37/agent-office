# 사내 설치와 운영

## 브리지의 기본 프로젝트 연결

브리지를 시작할 때 기본 현장으로 사용할 opencode 서버를 지정한다. 이후 추가할 로컬 프로젝트는 **관리자 설정 → 프로젝트 → 폴더 열기**에서 시작한다. 기본 현장의 로컬 파일을 편집하려면 브리지와 opencode를 같은 호스트에 두고, opencode가 연 프로젝트의 실제 절대경로와 루프백 주소를 사용한다.

```bash
npm ci
export AGENT_OFFICE_OPENCODE_URL=http://127.0.0.1:8960
export AGENT_OFFICE_PROJECT_DIR=/srv/team/project
export AGENT_OFFICE_PORT=8969
export AGENT_OFFICE_HOST=127.0.0.1
read -rsp '브리지 관리자 암호: ' AGENT_OFFICE_ADMIN_PASSWORD; echo
export AGENT_OFFICE_ADMIN_PASSWORD
```

opencode가 Basic 인증을 사용하면 다음 두 값도 설정한다. `.env.example`에 변수 목록이 있다. 셸 실행은 프로세스 환경을 사용하므로 운영 서비스에는 서비스 관리자의 환경 파일로 전달한다.

```bash
export AGENT_OFFICE_OPENCODE_USERNAME=opencode
read -rsp 'opencode 서버 암호: ' AGENT_OFFICE_OPENCODE_PASSWORD; echo
export AGENT_OFFICE_OPENCODE_PASSWORD
```

`npm start`를 실행하고 브라우저에서 `http://127.0.0.1:8969`를 연다. 설정에서 **브리지 관리자 암호**로 로그인한다. 암호를 비우면 읽기 전용이다. 대화 본문은 기본 공개이므로 사내 공개 전에 **설정 → 공개 범위**를 확인한다. 다른 PC에는 사내 HTTPS 프록시를 통해 제공하거나 `AGENT_OFFICE_HOST`에 서비스 인터페이스를 지정한다. 원격 opencode는 URL만 지정해 연결한다. 로컬 프로젝트의 모델·도구는 `opencode.json(c)`에, 에이전트는 `.opencode/agents/*.md`에 저장된다.

## Windows 설치와 실행

1. Node.js 22.18 이상과 npm을 설치한다. 새 데모를 띄울 때는 `npm.cmd install --global @opencode/cli@2.3.2`로 opencode도 설치한다.
2. 기존 프로젝트에 연결하려면 그 프로젝트에서 `opencode.exe serve --hostname 127.0.0.1 --port 9060`을 실행한다. npm 전역 설치를 사용한 경우 명령 이름은 `opencode.cmd`다.
3. 브리지 저장소에서 아래 PowerShell 명령을 실행한다. 브라우저에서 `http://127.0.0.1:9069`를 열고 입력한 암호로 로그인한다.

```powershell
npm.cmd ci
$env:AGENT_OFFICE_OPENCODE_URL = 'http://127.0.0.1:9060'
$env:AGENT_OFFICE_PROJECT_DIR = 'C:\work\team'
$env:AGENT_OFFICE_PORT = '9069'
$env:AGENT_OFFICE_ADMIN_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host '브리지 관리자 암호' -AsSecureString)).Password
npm.cmd start
```

프로젝트와 브리지 상태 폴더의 Windows 보안 탭에서 서비스 계정과 관리자에게만 쓰기 권한을 부여한다. 비밀 파일과 백업은 상위 폴더의 ACL을 상속하므로 읽기 권한도 제한한다.

opencode가 인증을 요구하면 같은 환경에 `AGENT_OFFICE_OPENCODE_USERNAME`과 `AGENT_OFFICE_OPENCODE_PASSWORD`를 지정한다. 데모는 `npm.cmd run demo`로 시작하고 Ctrl+C로 종료한다. PowerShell에서 직접 실행할 때는 각각 `.\scripts\run.ps1`과 `.\scripts\demo.ps1`을 사용한다.

## opencode 설정의 출처

**설정 → 연결 · 모델**과 **MCP 서버**는 현재 프로젝트에 연결된 opencode 서버의 설정·공급자·모델·MCP 목록을 읽는다. 공급자 행을 펼치면 모델마다 **읽어온 위치**를 볼 수 있다. 서버가 파일을 제시하면 경로, 운영체제와 설정 계층을 표시한다. 실행 시 등록된 항목은 해당 API를 표시한다. 원격 서버의 경로만으로 Linux와 macOS를 구분할 수 없으면 **원격 POSIX**로 표시한다.

opencode 2.3.2의 기본 사용자 설정 디렉터리는 다음과 같다.

| 실행 호스트 | 전역 설정 디렉터리 | 기본 데이터 디렉터리 |
|---|---|---|
| Windows | `%USERPROFILE%\.config\opencode` | `%USERPROFILE%\.local\share\opencode` |
| Linux · macOS | `~/.config/opencode` | `~/.local/share/opencode` |

어느 OS에서나 `XDG_CONFIG_HOME`과 `XDG_DATA_HOME`을 지정하면 각각 그 아래의 `opencode`를 사용한다. Windows의 `%APPDATA%\opencode`는 자동 대체 경로에서 제외된다. 그 위치에 설치한 팀은 opencode를 시작하는 환경의 `OPENCODE_CONFIG_DIR`에 해당 경로를 지정한다.

낮은 우선순위부터 전역 설정(`OPENCODE_CONFIG_DIR`이 있으면 그 디렉터리), `OPENCODE_CONFIG` 파일, 상위 폴더부터 프로젝트까지의 설정 파일, 같은 순서의 `.opencode` 디렉터리 설정, `OPENCODE_CONFIG_CONTENT`, 시스템 관리 설정이 적용된다. 각 디렉터리에서는 `opencode.json` 뒤에 `opencode.jsonc`를 읽는다. 인증은 opencode가 관리한다. 브리지에서 인증 저장소를 열 필요는 없다.

서버의 설정 API를 사용할 수 없을 때는 같은 PC에서 경로가 확인된 프로젝트에 한해 브리지 프로세스 환경으로 설정 파일을 찾는다. opencode 서비스에 별도의 XDG·OPENCODE 변수를 지정했다면 브리지에도 같은 값을 전달한다. **프로젝트 설정 편집**에서 저장할 프로젝트 파일을 선택한다. 전역·상속 설정은 해당 원본에서 관리한다.

## 에이전트 권한과 외형

**설정 → 권한**에서 프로젝트 기본 규칙을 바꾼다. 개별 에이전트는 **설정 → 에이전트 → 권한**에서 변경한다. 접혀 있는 **네이티브 권한 규칙**을 열면 선택한 원본에 저장할 OpenCode 규칙과 적용 순서를 볼 수 있다. 기존 규칙이 세 단계와 다르면 **사용자 지정**으로 표시하며, 다른 항목만 저장하면 그 규칙을 유지한다.

| 단계 | 허용 범위 |
|---|---|
| 읽기 전용 | 파일·웹 조회와 읽기용으로 식별한 MCP 도구 |
| 작업 | 조회, 파일 편집, 셸 작업. 삭제 명령과 강제 푸시·하드 리셋 등 지정된 패턴은 거부 |
| 전체(삭제 포함) | 모든 도구. 관리자 비밀번호를 다시 입력한 뒤 저장 |

읽기 전용에서는 셸 전체를 차단한다. 작업 단계의 셸 제한은 OpenCode가 판독한 명령에 적용된다. 2.3.2의 패치 도구는 파일 삭제도 편집 권한으로 처리한다. 스크립트 내부의 동작까지 격리해야 하는 환경에서는 OS나 컨테이너에서 파일 권한을 제한한다.

MCP 규칙은 단계를 선택할 때 발견된 도구를 기준으로 생성한다. 2.3.2의 기본 도구 목록은 원래 MCP 주석을 전달하지 않으므로 이 환경에서는 도구 이름과 설명으로 판정한다. 목록이 바뀐 뒤 같은 단계를 다시 선택하면 새 규칙을 확인하고 저장할 수 있다.

전체 권한 확인은 선택한 파일과 버전에만 유효하다. 확인 후 1분이 지났다면 전체 단계를 다시 선택하고 저장한다.

**에이전트 → 외형**에서 담당자의 머리·수염·액세서리·염색과 방진복 착용 동작을 미리 보고 자리를 배정한다. **에이전트 저장**을 누르면 같은 현장을 보고 있는 뷰어에도 반영된다. 목록에는 프로젝트의 OpenCode 에이전트가 표시된다. 새 에이전트를 만들거나 다른 파트로 옮기면 해당 파트에 자리가 생긴다. 자동 배치에서는 파트장이 앞 중앙에서 팀을 바라보고, 팀원은 한 줄에 두 명씩 마주 앉는다. 구성원이 떠나면 빈 책상과 불필요한 파티션을 정리한다. 공간 꾸미기에서 직접 편집한 파트는 기존 가구 위치를 보존한다.

## 폐쇄망에 설치

외부망이 연결된 운영 서버와 같은 CPU 아키텍처의 머신에서 이미지 하나를 만들어 반입한다. 웹, 글꼴, 3D 에셋과 브리지 실행 의존성이 포함된다.

```bash
docker build -t agent-office:rebuild .
docker save -o agent-office-rebuild.tar agent-office:rebuild
```

폐쇄망 서버로 tar 파일과 `docker-compose.yml`을 복사한다. 위의 접속·인증 환경 변수를 설정한 뒤 실행한다.

```bash
docker load -i agent-office-rebuild.tar
export AGENT_OFFICE_UID="$(id -u)" AGENT_OFFICE_GID="$(id -g)"
docker compose up --no-build --pull never -d bridge
```

Compose는 Linux 호스트 네트워크를 사용한다. 프로젝트를 지정하면 같은 절대경로로 마운트하므로 실행 UID와 GID에 해당 디렉터리 쓰기 권한이 있어야 한다. 모델 공급자와 MCP의 주소·인증은 팀 opencode 서비스에 설정한다.

## 기존 프로젝트 전환

1. 기존 프로젝트 설정과 opencode 데이터를 백업한다. v1 팀이 모델 ID를 환경 변수로 참조한다면 변환할 셸에 실제 `OFFICE_LLM_MODEL`과 해당 별칭 변수(예: `OFFICE_LLM_MODEL_FAST`)를 설정한다. 공급자 키·URL의 참조는 보존하므로 opencode 서비스에 그 값을 제공한다.
2. 아래 명령으로 변경 경로와 충돌을 확인하고 적용한다. 프로젝트의 `.agent-office/`가 기본 입력이다. 예전 저장소에 설정이 따로 있으면 두 명령에 `--legacy-dir /absolute/path/to/.agent-office`를 추가한다.
3. `.agent-office/office.json`, 네이티브 설정과 에이전트 Markdown을 확인한다. opencode가 변경을 감지하는지 확인하고 필요하면 팀의 절차로 설정을 다시 읽힌다. 전환할 때 운영자가 기존 서비스를 내리고 새 브리지를 같은 포트에서 실행한다. 프록시나 모니터링의 상태 확인 경로는 `/api/snapshot`으로 지정한다.

```bash
npx --offline agent-office migrate "$AGENT_OFFICE_PROJECT_DIR"
npx --offline agent-office migrate "$AGENT_OFFICE_PROJECT_DIR" --apply
```

기존 데모를 계속 연결할 경우 전환 중에는 그 opencode와 MCP 서비스, 접속 파일을 유지한다. v1 수집기로 이벤트를 보내던 opencode 플러그인은 전환 후 해당 서버 설정에서 해제한다.

원본 입력 백업은 프로젝트의 `.agent-office/backups/migration-*/`에 남는다. 충돌하는 기존 네이티브 설정은 운영자가 병합해야 한다. 대화 인덱스가 있으면 원래 opencode 서버에서 프로젝트·루트 세션 범위를 확인하며, 적용 시 해당 세션에 소유권 표식을 추가한다.

## 기존 데모에 연결

```bash
export AGENT_OFFICE_ASK_DEMO=1
export AGENT_OFFICE_DEMO_DIR="$PWD/.agent-office/demo"
export AGENT_OFFICE_PROJECT_DIR="$PWD/opencode/demo/project"
AGENT_OFFICE_PORT=8965 ./scripts/run.sh
```

두 경로는 기본값이다. 데모 상태 디렉터리의 `opencode.url`과 `opencode.password`는 실행 사용자 소유의 비공개 파일로 유지한다. 브리지가 이 파일에서 인증 정보를 읽는다. 첫 실행은 데모 상태 폴더와 프로젝트에 남은 팀·활동·배치를 변환하고 백업과 dry-run 결과를 남긴다. 팀 파일이 없던 v1 데모는 당시 런처와 같은 기본 데모 팀을 사용한다. 프로젝트의 `.agent-office/migration-complete.log`에서 변경 경로와 백업 위치를 확인할 수 있다. 이후 실행은 관리자가 편집한 네이티브 파일을 사용한다. 복사본에서 검증하려면 두 디렉터리를 복사하고 `AGENT_OFFICE_DIRECTORY`에 실행 중인 opencode의 원래 프로젝트 절대경로를 지정한다.

## MCP 도구의 애니메이션 설정

1. **설정 → 애니메이션**에서 MCP 서버를 펼쳐 등록된 도구를 확인한다. **미지정** 도구는 호출한 에이전트가 자기 자리에서 처리한다.
2. 한 서버의 도구가 같은 일을 하면 **서버 기본 모션**을 선택한다. 예를 들어 설비 서버에 **설비 점검**을 지정하면 호출한 에이전트가 자기 파트에 매핑된 라인의 설비를 순회한다. 같은 서버의 보고 도구만 **보고·회의**로 바꿀 수 있다. 도구를 다시 상속으로 바꾸면 이후 서버 기본값 변경도 따라간다.
3. **추천**은 도구 이름과 설명에서 찾은 한글·영문 키워드에 따른 제안이다. **추천 모두 적용**으로 미지정 도구의 제안을 초안에 반영한다.
4. 카드의 **미리보기**를 누르면 현재 배치에서 동작을 볼 수 있다. 카드에 **장소 없음 → 자기 자리에서 작업**이 표시되면 자기 책상을 사용한다. **공간 꾸미기**에서 해당 설비나 가구를 배치할 수 있다. 편집을 마치면 **변경 저장**을 누른다.

**폴더 열기**로 시작한 프로젝트에서는 브리지가 OpenCode의 도구 목록을 자동으로 읽는다. 팀이 별도로 시작한 OpenCode 2.3.2에서 미호출 도구까지 표시하려면 이 저장소의 `packages/opencode-adapter/plugin/agent-office.mjs`를 해당 프로젝트의 `.opencode/plugins/office.ts`로 설치하고 OpenCode에서 다시 불러온다. 플러그인 없이 연결하면 구성된 서버와 관측된 호출이 표시된다. 연결 상태가 바뀌면 **목록 새로고침**을 누른다.

기존 프로젝트의 규칙은 원래 순서대로 적용된다. 새로 지정한 카드를 해제하면 기존에 일치하던 규칙이 다시 적용된다. **고급**에서는 패턴과 순서, 활동별 장소, 성공·오류 동작을 직접 편집할 수 있다. 변경은 프로젝트의 `.agent-office/office.json`에 저장되며 기존 파일을 덮어쓰기 전에 `.agent-office/backups/`에 원본을 보관한다. 예전 `/settings/activities` 북마크는 `/settings/animations`로 연결된다.

## 프로젝트와 조사 이력

브리지를 실행한 PC에서 **관리자 설정 → 프로젝트 → 폴더 열기**로 들어간다. 찾아보기에서 폴더를 선택하거나 절대 경로를 입력한다. 이름을 비우면 폴더 이름을 사용한다. 구성 없는 폴더는 그대로 열 수 있고, **기본 구성 만들기**를 선택하면 `opencode.json`과 `.opencode/agents/starter.md`를 만든다.

폴더를 열면 브리지가 그 위치에서 opencode를 시작하고 새 현장으로 이동한다. 실행 파일은 브리지의 PATH에서 찾으며, 설치 위치를 지정하려면 `AGENT_OFFICE_OPENCODE_BIN`을 사용한다. opencode는 브리지를 실행한 계정의 전역 설정과 폴더의 프로젝트 설정을 읽는다. 각 서버는 루프백 포트와 개별 비밀번호를 사용한다. Linux와 macOS에서는 브리지 레지스트리의 비밀 파일을 소유자 전용 권한(0600)으로 저장한다.

프로젝트 목록에서 실행 상태와 관리자용 로그를 확인할 수 있다. 브리지는 비정상 종료된 서버의 재시도 간격을 늘리고, 자신이 연 서버를 종료 시 정리한다. 브리지를 다시 시작하면 등록한 폴더도 다시 열린다. 목록에서 폴더를 제거하면 해당 서버가 종료되고 작업 파일은 보존된다.

팀이 직접 실행한 서버는 **이미 실행 중인 opencode에 연결**을 펼쳐 서버 주소와 필요한 인증 정보를 입력한다. 같은 PC의 프로젝트는 일치하는 로컬 경로를 지정할 수 있고, 원격 서버는 주소로 관찰한다. 사이드바에서 프로젝트를 바꾸면 현장, 대화, 리포트와 알림도 함께 전환된다. 시작할 때 지정한 서버는 기본 프로젝트다. 북마크나 리포트 링크의 `/p/<id>/`가 해당 현장을 가리킨다.

브리지는 프로젝트의 `.agent-office/history/YYYY-MM-DD.jsonl`에 정규화된 활동을 저장한다. **공개 범위 → 기록 보관 기간**의 기본값은 30일이다. 비공개로 수집한 기록은 질문과 답변 본문을 포함하지 않는다. 브리지에 저장된 기록과 opencode가 보유한 세션 로그로 이전 조사를 열 수 있다. 대화 옆의 **다시 보기**나 리포트의 조사 행을 선택한 뒤 재생 단계와 속도를 바꾼다. 장면은 현재 프로젝트 배치와 저장된 활동을 사용한다.

답변 옆의 **근거**에는 도구 입력과 출력의 발췌, 읽은 파일과 웹·MCP 리소스, 수신한 위임 결과가 실행 순서로 표시된다. 공개 이력에는 비밀값 패턴을 가린 발췌를 입력·출력 각각 최대 2,048자까지 보관한다. 비공개로 전환하면 근거에서 이름과 유형만 볼 수 있다.

**리포트**는 브리지의 로컬 날짜를 기준으로 집계한다. 주간 보기는 선택한 날짜가 속한 월요일부터 일요일까지다. Markdown으로 내보내거나 인쇄할 수 있다. 사이드바의 **도구 통계**에서 완료된 호출의 수와 실패율을 도구별, 장비별 또는 에이전트별로 확인할 수 있다. p50과 p95는 시작과 종료 시각이 모두 있는 호출의 지연 시간이다.

**관리자 설정 → 알림**에서 질문별 **답변 완료**와 **답변 실패·중단**을 설정한다. 새 프로젝트에서는 둘 다 켜져 있고, 질문 하나당 결과를 한 번 보낸다. 완료 알림은 **N분 이상 걸린 경우만**으로 제한할 수 있다. 각 규칙에서 담당 파트를 선택하면 그 파트로 전달한 질문만 받는다.

알림 본문에는 질문 제목, 담당 파트와 에이전트, 소요 시간, 산출물이 있으면 개수가 표시된다. 비공개 질문의 제목은 **대화 1건**으로 표시한다. 외부에서 사용할 주소가 브리지 접속 주소와 다르면 **알림 링크 주소**에 공개 URL을 입력한다.

사내 HTTP 수신기, Slack·Teams 호환 웹훅, SMTP 릴레이, 브라우저 채널을 지원한다. 설정에서 메시지 예시를 확인하고 채널을 저장한 뒤 **테스트 보내기**로 연결을 확인한다. PC와 모바일 현장 헤더에서 도움말 옆의 벨을 누르면 이 프로젝트의 최근 알림이 열린다. 알림 설정 화면에서도 같은 목록을 볼 수 있다. **읽음 표시** 또는 **모두 읽음**으로 정리한다. **대화 열기**는 해당 질문으로 이동한다. 기본 프로젝트의 대화 주소는 `/c/<id>`, 추가 프로젝트는 `/p/<project>/c/<id>`이며, 주소로 바로 접속해도 프로젝트의 대화 공개 설정이 적용된다. 데스크톱 알림도 받으려면 브라우저 권한을 허용한다. 일일 리포트 예약 시간은 브리지 로컬 시각이다. URL로만 시작하는 브리지에서는 `AGENT_OFFICE_STATE_DIR`로 운영 계정에 쓰기 권한이 있는 영구 저장 경로를 지정할 수 있다.

예약된 리포트는 발송 채널을 꺼 둔 경우에도 생성된다. **알림 → 예약 생성한 리포트**에서 날짜별 파일을 내려받는다. 프로젝트 백업에는 공개 상태에서 기록한 내용과 채널 인증 정보가 포함될 수 있으므로 운영 계정의 접근 권한을 그대로 유지한다.
