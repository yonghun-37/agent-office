# Agent Office

Open WebUI에 연결된 사내 에이전트의 반도체 후공정 이상감지 분석을 시각화하는 프로젝트입니다. 리더는 데이터 팀에 조사를 배정하고 근거를 모아 최종 판정을 내립니다. 생산 데이터를 조회할 때는 쿼리 엔지니어가 에어샤워를 지나 데이터 팹에 입실하고, OHT가 테이블 캐리어를 조회 장비로 운반합니다. 팀 대화에서 질문별 배정과 조회 결과를 읽고, 회의실 화면과 리더의 판정 카드에서 결론을 확인할 수 있습니다.

![회의실에 모인 분석팀과 조사 근거를 담은 판정 카드](screenshots/office-3-meeting.png)

| 경로 | 내용 |
|---|---|
| [`poc/`](poc/README.md) | 동작하는 PoC: FastAPI collector(SSE), Three.js + glTF 화면, emitter SDK, 시뮬레이터 |
| [사내 Open WebUI 연결 키트](poc/docs/COMPANY_SETUP.md) | 기존 회사 모델에 Filter만 연결하는 절차, 폐쇄망 배포와 혼합 도구 검증 |
| [`openwebui/`](openwebui/README.md) | Open WebUI 네이티브 이상감지 모델 설치와 실제 채팅 실행 |
| [`poc/docs/INTEGRATION_GUIDE.md`](poc/docs/INTEGRATION_GUIDE.md) | 사내 에이전트 서버 SDK 연결 가이드 |
| [`poc/THIRD_PARTY_ASSETS.md`](poc/THIRD_PARTY_ASSETS.md) | 3D 에셋 출처·라이선스 (모두 CC0) |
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
