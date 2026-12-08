# Agent Office

Open WebUI에 연결된 사내 에이전트의 반도체 후공정 이상감지 분석을 시각화하는 프로젝트입니다. 리더는 데이터 팀에 조사를 배정하고 근거를 모아 최종 판정을 내립니다. 생산 데이터를 조회할 때는 쿼리 엔지니어가 에어샤워를 지나 데이터 팹에 입실하고, OHT가 테이블 캐리어를 조회 장비로 운반합니다. 팀 대화에서 질문별 배정과 조회 결과를 읽고, 회의실 화면과 리더의 판정 카드에서 결론을 확인할 수 있습니다.

## 회사 연동

opencode 터미널 세션도 같은 사무실에서 볼 수 있습니다. 프로젝트에 플러그인 한 파일을 복사하면 MCP별 담당자, 하위 에이전트의 위임·보고, 할 일 진행률이 질문별 LOT에 표시됩니다. [opencode 설치 및 확인](opencode/README.md)

팀 대화에서 직접 질문하는 기능도 선택해 켤 수 있습니다. 질문마다 읽기 전용 opencode 세션이 열리고, 다른 시청자는 같은 LOT의 진행 상황을 봅니다. 답변은 질문한 탭에만 도착하며 세션은 기본적으로 종료 후 삭제됩니다. [질문 서버 설치와 보안 설정](poc/docs/COMPANY_GUIDE.md#직접-질문)

기존 Open WebUI 모델에 필터를 연결하고 사내 서버에서 Agent Office를 실행합니다. 폐쇄망 배포와 Workspace Python·MCP·OpenAPI 도구의 연결 및 검증은 [회사 Open WebUI 연동 가이드](poc/docs/COMPANY_GUIDE.md)를 따릅니다.

![직접 제작한 분석팀이 회의실에서 조사 결과를 발표하는 장면](screenshots/chars-5-meeting.png)

기본 팀원 5명은 각자의 사무복과 방진복을 입습니다. 배정, 타이핑, 에어샤워 환복, FOUP 운반, 판정 발표가 실제 이벤트에 맞춰 이어집니다. 매니페스트에서 예비 배역과 역할색을 지정해 팀을 확장할 수 있습니다. [전체 평면](screenshots/chars-1-overview.png) · [SPC 분석가 추가 예제](poc/docs/ADD_A_TOOL.md)

| 경로 | 내용 |
|---|---|
| [`poc/`](poc/README.md) | 동작하는 PoC: FastAPI collector(SSE), Three.js + glTF 화면, emitter SDK, 시뮬레이터 |
| [`openwebui/`](openwebui/README.md) | Open WebUI 네이티브 이상감지 모델 설치와 실제 채팅 실행 |
| [`poc/docs/INTEGRATION_GUIDE.md`](poc/docs/INTEGRATION_GUIDE.md) | 사내 에이전트 서버 SDK 연결 가이드 |
| [`poc/THIRD_PARTY_ASSETS.md`](poc/THIRD_PARTY_ASSETS.md) | 자체 제작 캐릭터와 CC0 설비·가구의 출처 |
| [`research/`](research/) | 사전 조사 결과(유사 프로젝트, Open WebUI 연동, 후공정 테마, glTF 에셋)와 작업 지시 프롬프트 |
| [`screenshots/`](screenshots/) | 개선 전후 화면 |

## 빠른 실행

```bash
cd poc
uv venv --python 3.12 && uv pip install -r collector/requirements.txt
npm --prefix web ci && npm --prefix web run build
.venv/bin/python -m uvicorn collector.app:app --host 127.0.0.1 --port 8000   # http://127.0.0.1:8000/
.venv/bin/python collector/simulator.py --scenario bond_lift                     # 다른 터미널
```
