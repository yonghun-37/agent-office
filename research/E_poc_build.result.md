`poc/`에 **Agent Office**를 구현했습니다. 에이전트 실행을 lot으로 표시하고, Three.js 화면에서 RECEIVING부터 SHIPPING과 대기 구역까지 이동을 보여줍니다. 병렬 도구 호출이 진행되는 동안 lot은 장비 셀에 머뭅니다. HUD에는 연결 상태, 활성 lot, 최근 이벤트, 검증 수율이 표시됩니다. 의존성 설치 후 기본 화면은 인터넷 연결 없이 동작합니다. [실행 화면](/tmp/agent-office-browser/desktop.png)

### 실행

`poc/`에서 최초 한 번 설치합니다.

```bash
uv venv --python 3.12
uv pip install -r collector/requirements.txt
npm --prefix web ci
```

아래 명령을 각각 별도 터미널에서 실행합니다. 시뮬레이터를 시작하기 전에 브라우저에서 `http://127.0.0.1:5173/`을 열면 처음부터 볼 수 있습니다.

```bash
.venv/bin/python -m uvicorn collector.app:app --host 127.0.0.1 --port 8000
npm --prefix web run dev -- --host 127.0.0.1
.venv/bin/python collector/simulator.py --runs 3 --seed 1
```

`npm --prefix web run build` 실행 후 수집기를 시작하면 `http://127.0.0.1:8000/`에서 빌드된 화면도 열 수 있습니다. 이벤트 스키마, GLB 교체 예제, OpenAI 호환 서버의 도구·MCP 호출에 `Emitter`를 연결하는 예제를 한국어로 정리했습니다. [README.md](/home/yonghun/project/agent-office/poc/README.md)

### 파일 트리

```text
poc/
├── .gitignore
├── README.md
├── collector/
│   ├── app.py
│   ├── requirements.txt
│   ├── simulator.py
│   └── tests/
│       ├── test_collector.py
│       └── test_emitter.py
├── sdk/
│   └── emitter.py
├── web/
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   ├── tsconfig.json
│   ├── vite.config.ts
│   ├── public/
│   │   └── manifest.json
│   ├── src/
│   │   ├── main.ts
│   │   ├── models.ts
│   │   ├── scene.ts
│   │   ├── state.ts
│   │   ├── style.css
│   │   └── types.ts
│   └── tests/
│       └── state.test.mjs
└── docs/
    ├── PROJECT_STATE.md
    └── specs/virtual-office/record.md
```

### 검증 결과

- 수집기와 시뮬레이터를 실제로 실행했습니다. `/healthz` 응답, `curl /stream`의 스냅샷과 델타, `Last-Event-ID` 재생을 확인했습니다.
- Chromium에서 3개 lot의 동시 실행, `mcp:mes_query` 호출, 검증 실패 2건의 재작업, 최종 수율 **3 / 5**, 출하 후 대기 구역 이동을 확인했습니다. 테스트용 Meshopt GLB의 클립 재생과 파일 누락 시 기본 도형 표시도 확인했습니다.
- Python 테스트 6개, 웹 상태 테스트 3개, `tsc --noEmit`, `npm run build`가 통과했습니다. Vite의 500 kB 청크 크기 경고는 남아 있습니다. 기본 3D 번들은 gzip 기준 약 143 kB입니다.

수집기는 단일 프로세스 메모리에 상태와 최근 512개 델타를 보관하므로 재시작하면 데이터가 초기화됩니다. [프로젝트 상태](/home/yonghun/project/agent-office/poc/docs/PROJECT_STATE.md) · [구현 및 검증 기록](/home/yonghun/project/agent-office/poc/docs/specs/virtual-office/record.md)