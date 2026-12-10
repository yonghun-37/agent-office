# Agent Office · 에이전트 오피스

opencode의 대화와 도구 호출을 3D 반도체 현장에서 관찰한다. 조사 기록을 선택하면 담당자와 작업 설비로 이동한다. 관리자는 같은 화면에서 질문을 이어 가고 모델·MCP·배치·공개 범위를 편집할 수 있다.

![사무실에서 진행 중인 조사와 오른쪽 대화 기록](docs/images/office.png)

## 팀 서버에 연결

Linux, Node.js 22.18 이상, npm과 util-linux의 `flock`이 필요하다. 저장소 루트에서 실행한다.

```bash
npm ci
export AGENT_OFFICE_OPENCODE_URL=http://127.0.0.1:8960
export AGENT_OFFICE_PROJECT_DIR=/srv/team/project
npm start
```

`npm ci`가 웹과 브리지를 빌드한다. `npm start`는 `./scripts/run.sh`를 실행한다. 기본 접속 주소는 `http://127.0.0.1:8969`다. 원격 서버를 관찰할 때는 프로젝트 경로를 생략한다. 일치하는 로컬 프로젝트에서는 관리자 암호로 질문과 대화 관리, 설정 편집을 할 수 있다. 사이드바에서 프로젝트를 전환하고 저장된 조사를 재생하거나 일일 리포트와 도구 통계를 조회한다. [인증과 폐쇄망 설치](docs/COMPANY_GUIDE.md)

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

실제 연동·브라우저 테스트에는 opencode 실행 파일과 Playwright Chromium이 필요하다. 검증할 때는 8960–8969 및 9000–9008 포트를 비워 둔다.

```bash
npx --offline playwright install chromium
npm run typecheck
npm test
```

`npm test`는 프로덕션 빌드, 데모 MCP, 워크스페이스·브라우저 테스트와 에셋 체크섬을 실행한다. 빌드 후 브라우저만 다시 검사하려면 `npm run test:browser`, 파일 해시만 검사하려면 `npm run test:assets`를 실행한다. [3D 에셋 관리](docs/ASSETS.md) · [제작자와 라이선스](assets/THIRD_PARTY_ASSETS.md)
