# Agent Office · 에이전트 오피스

opencode의 대화와 도구 호출을 3D 반도체 현장에서 관찰한다. 조사 기록을 선택하면 담당자와 작업 설비로 이동한다. 관리자는 같은 화면에서 질문을 이어 가고 모델·MCP·배치·공개 범위를 편집할 수 있다.

![사무실에서 진행 중인 조사와 오른쪽 대화 기록](docs/images/office.png)

## 현장 사용

- **공간 꾸미기**는 평면으로 열리며 입체 보기로 전환할 수 있다. 공간 추가로 회의실·라운지·업무 구역·팹 베이 등을 만들고 이름과 크기를 바꿀 수 있다. 방을 넓히면 상위 바닥도 함께 넓어진다. 책상 사이의 파티션은 가구 카탈로그에서 추가한다.
- **사원 출입구**를 위치 보기에서 선택하면 게이트를 볼 수 있다. 사무실과 팹 사이를 이동하는 직원은 에어샤워에서 환복한다.
- **현장 시간대**로 낮·노을·밤·새벽을 확인한다. 자동 모드는 브라우저의 현지 시각과 현장의 일출·일몰 설정을 따른다. 해가 지면 회의실과 업무 구역의 조명, 라운지 스탠드와 창가 조명이 서서히 켜진다.
- 새 현장의 팹에는 **C.PKG 라인**과 분석 설비가 배치된다. HBM, 테스트·신뢰성, 계측 장비는 **공간 꾸미기**에서 추가한다. **설비 내부 보기**로 공정·테스트 장비 40종과 계측 장비 12종의 외장 투명도를 조절한다. 기본 설정에서는 장비를 선택하거나 직원이 작업을 시작하면 내부 기구가 보인다.
- **관리자 설정**을 열면 설정된 관리자 비밀번호를 묻는다. 사이드바에서 취소하면 현장에 머무르고, 설정 주소로 직접 들어와 취소하면 읽기 전용으로 열람할 수 있다. **에이전트** 목록에는 현재 프로젝트의 OpenCode 에이전트가 표시된다. 각 에이전트는 소속 파트에 책상을 하나 갖는다. 내장 에이전트가 실제 작업에 참여하면 방문자로 나타난다.
- 직원 위의 **작업 말풍선**을 누르면 연결된 조사 기록을 선택한다. 화면 설정에서 활동만 표시하거나 끌 수 있다. 대화가 비공개이면 활동 이름만 표시한다.

기존 프로젝트의 `.agent-office/office.json`은 읽을 때 v4로 변환한다. 장식 배역의 책상은 가구로 유지하고 실제 구성원에게 좌석을 배정한다. 다음 현장 설정 저장이나 마이그레이션 CLI 적용 시 원본을 백업하고 변환한 파일을 기록한다.

## 팀 서버에 연결

Windows, Linux, macOS에서 Node.js 22.18 이상과 npm을 사용한다. Linux는 util-linux의 `flock`도 필요하다. 저장소 루트에서 실행한다.

```bash
npm ci
export AGENT_OFFICE_OPENCODE_URL=http://127.0.0.1:8960
export AGENT_OFFICE_PROJECT_DIR=/srv/team/project
npm start
```

`npm ci`가 웹과 브리지를 빌드한다. `npm start`는 OS에 맞는 실행 스크립트를 선택한다. 기본 접속 주소는 `http://127.0.0.1:8969`다. 원격 서버를 관찰할 때는 프로젝트 경로를 생략한다. 일치하는 로컬 프로젝트에서는 관리자 암호로 질문과 대화 관리, 설정 편집을 할 수 있다. 사이드바에서 프로젝트를 전환하고 저장된 조사를 재생하거나 일일 리포트와 도구 통계를 조회한다. [인증과 폐쇄망 설치](docs/COMPANY_GUIDE.md)

### Windows PowerShell

프로젝트 폴더에서 실행 중인 opencode에 연결할 때는 PowerShell에서 아래처럼 설정한다. 경로는 그 서버가 연 프로젝트로 바꾼다.

```powershell
npm.cmd ci
$env:AGENT_OFFICE_OPENCODE_URL = 'http://127.0.0.1:9060'
$env:AGENT_OFFICE_PROJECT_DIR = 'C:\work\team'
$env:AGENT_OFFICE_PORT = '9069'
$env:AGENT_OFFICE_ADMIN_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host '브리지 관리자 암호' -AsSecureString)).Password
npm.cmd start
```

브라우저에서 `http://127.0.0.1:9069`를 연다. 데모를 새로 실행하려면 opencode 설치 후 같은 셸에서 `npm.cmd run demo`를 사용한다. [운영체제별 설정 위치와 우선순위](docs/COMPANY_GUIDE.md#opencode-설정의-출처)

## 데모 실행

새 머신에서는 `npm install --global @opencode/cli@2.3.2`로 opencode를 설치한다. 이미 설치했다면 PATH에 두거나 `AGENT_OFFICE_OPENCODE_BIN`에 실행 파일의 절대경로를 지정한다. 아래 명령은 데모용 opencode, 모델 대역, 조회 MCP와 브리지를 함께 시작한다. 빈 포트를 골라 접속 주소를 출력하며 Ctrl+C로 종료하면 임시 프로젝트를 정리한다.

```bash
npm ci
read -rsp '데모 관리자 암호: ' AGENT_OFFICE_ADMIN_PASSWORD; echo
export AGENT_OFFICE_ADMIN_PASSWORD
./scripts/demo.sh
```

이미 실행 중인 데모와 대화를 이어 가려면 마지막 줄 대신 아래 명령을 사용한다. [접속 파일과 최초 변환](docs/COMPANY_GUIDE.md#기존-데모에-연결)

```bash
AGENT_OFFICE_ASK_DEMO=1 AGENT_OFFICE_PORT=8965 npm start
```

## 변경 후 확인

실제 연동·브라우저 테스트에는 opencode 실행 파일과 Playwright Chromium이 필요하다. 검증할 때는 9060–9069 포트를 비워 둔다.

```bash
npx --offline playwright install chromium
npm run typecheck
npm test
```

`npm test`는 프로덕션 빌드, 데모 MCP, 워크스페이스·브라우저 테스트와 에셋 체크섬을 실행한다. 빌드 후 브라우저만 다시 검사하려면 `npm run test:browser`, 파일 해시만 검사하려면 `npm run test:assets`를 실행한다. [3D 에셋 관리](docs/ASSETS.md) · [제작자와 라이선스](assets/THIRD_PARTY_ASSETS.md)
