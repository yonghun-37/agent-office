# Agent Office

Open WebUI에 연결된 사내 에이전트(OpenAI 호환 서버 + tool/MCP)의 작업 과정을 **반도체 후공정 클린룸 라인**으로 시각화하는 프로젝트입니다. 요청 1건이 로트 1개가 되어 RECEIVING → AOI → EQUIP CELL → WIRE BOND → MOLD → FINAL TEST → SHIPPING을 거칩니다.

![Agent Office](screenshots/polish.png)

| 경로 | 내용 |
|---|---|
| [`poc/`](poc/README.md) | 동작하는 PoC: FastAPI collector(SSE), Three.js + glTF 화면, emitter SDK, 시뮬레이터 |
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
.venv/bin/python collector/simulator.py --runs 3 --seed 1                     # 다른 터미널
```
