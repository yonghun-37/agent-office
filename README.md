# Agent Office

Open WebUI에 연결된 사내 에이전트의 반도체 후공정 이상감지 분석을 시각화하는 프로젝트입니다. 리더는 데이터 팀에 조사를 배정하고 근거를 모아 최종 판정을 내립니다. 생산 데이터를 조회할 때는 쿼리 엔지니어가 에어샤워를 지나 데이터 팹에 입실하고, OHT가 테이블 캐리어를 조회 장비로 운반합니다. 팀 대화에서 질문별 배정과 조회 결과를 읽고, 회의실 화면과 리더의 판정 카드에서 결론을 확인할 수 있습니다.

## 회사 연동

opencode 터미널 세션도 같은 사무실에서 볼 수 있습니다. 프로젝트에 플러그인 한 파일을 복사하면 MCP별 담당자, 하위 에이전트의 위임·보고, 할 일 진행률이 질문별 LOT에 표시됩니다. [opencode 설치 및 확인](opencode/README.md)

팀 대화에서 직접 질문하는 기능도 선택해 켤 수 있습니다. 질문마다 읽기 전용 opencode 세션이 열리고, 다른 시청자는 같은 LOT의 진행 상황을 봅니다. 답변은 질문한 탭에만 도착하며 세션은 기본적으로 종료 후 삭제됩니다. [질문 서버 설치와 보안 설정](poc/docs/COMPANY_GUIDE.md#직접-질문)

현장 상단의 **관리**로 `/admin`을 엽니다. 사무실 꾸미기, 방 크기, 팀·도구 설정, 지도 기본값을 여기서 관리합니다. 수집기에 `AGENT_OFFICE_ADMIN_TOKEN`을 설정하면 관리 페이지와 변경 요청에 토큰이 필요합니다. 지도는 왼쪽 드래그로 이동하고 오른쪽 또는 Alt/⌥+드래그로 회전합니다. 조명 버튼은 낮 → 밤 → 자동 순서로 전환합니다.

**꾸미기**에서 썸네일을 바닥으로 끌어 놓거나 두 번의 클릭으로 배치합니다. 초록색은 배치 가능한 위치이고, 빨간색에는 막힌 이유가 표시됩니다. 배치 중 Alt/⌥를 누르면 0.25 m 격자를 벗어나 자유롭게 놓을 수 있습니다. Shift+클릭이나 Shift+바닥 드래그로 여러 항목을 선택한 뒤 함께 옮기거나 회전·삭제합니다. **?**에서 단축키를 확인하세요. **공간·방**에서는 방과 외곽의 벽이나 모서리를 끌어 치수를 조절합니다. **배치 저장**을 누르면 다른 관람자에게 반영되며 자동 저장은 기본으로 꺼져 있습니다.

**관리 → 화면**에서 현장·브라우저 제목, 팀 이름, 조사 단계, 방·설비·표지판 이름을 바꿀 수 있습니다. 꾸미기 지도에서는 방과 설비 이름표를 두 번 클릭해 바로 수정합니다.


기존 Open WebUI 모델에 필터를 연결하고 사내 서버에서 Agent Office를 실행합니다. 폐쇄망 배포와 Workspace Python·MCP·OpenAPI 도구의 연결 및 검증은 [회사 Open WebUI 연동 가이드](poc/docs/COMPANY_GUIDE.md)를 따릅니다.

![직접 제작한 분석팀이 회의실에서 조사 결과를 발표하는 장면](screenshots/chars-5-meeting.png)

기본 팀원 5명은 각자의 사무복과 방진복을 입습니다. 배정, 타이핑, 에어샤워 환복, FOUP 운반, 판정 발표가 실제 이벤트에 맞춰 이어집니다. 매니페스트에서 예비 배역과 역할색을 지정해 팀을 확장할 수 있습니다. [전체 평면](screenshots/chars-1-overview.png) · [SPC 분석가 추가 예제](poc/docs/ADD_A_TOOL.md)

| 경로 | 내용 |
|---|---|
| [`poc/`](poc/README.md) | 동작하는 PoC: FastAPI collector(SSE), Three.js + glTF 화면, emitter SDK, 시뮬레이터 |
| [`openwebui/`](openwebui/README.md) | Open WebUI 네이티브 이상감지 모델 설치와 실제 채팅 실행 |
| [`poc/docs/INTEGRATION_GUIDE.md`](poc/docs/INTEGRATION_GUIDE.md) | 사내 에이전트 서버 SDK 연결 가이드 |
| [`poc/THIRD_PARTY_ASSETS.md`](poc/THIRD_PARTY_ASSETS.md) | 자체 제작 캐릭터와 CC0 설비·가구의 출처 |
| [`screenshots/`](screenshots/) | 문서에 쓰이는 대표 화면 |

## 빠른 실행

```bash
cd poc
uv venv --python 3.12 && uv pip install -r collector/requirements.txt
npm --prefix web ci && npm --prefix web run build
.venv/bin/python -m uvicorn collector.app:app --host 127.0.0.1 --port 8000   # http://127.0.0.1:8000/
.venv/bin/python collector/simulator.py --scenario bond_lift                     # 다른 터미널
```
