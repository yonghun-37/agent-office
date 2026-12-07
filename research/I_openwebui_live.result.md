Open WebUI v0.13.4에 **후공정 이상감지 분석 에이전트**를 등록했습니다. 분석가가 FDC·SPC·MES를 조회하고 조사 공정을 선정하면, 별도의 Hive 엔지니어 호출이 설비 로그·레시피·SPC 추세를 조사합니다. 조회 데이터는 날짜별로 재현되는 가상 후공정 데이터입니다.

| 등록 항목 | ID |
| --- | --- |
| Hive 연결 | `agent_office_hive` |
| 도구 | `agent_office_backend_anomaly_tools` |
| 필터 | `agent_office_filter` |
| 커스텀 모델 | `agent_office_anomaly_analyst` |

Hive는 `https://api-sf1-cdn.deploy.com/api/v1`의 `deepseek-ai/deepseek-v4.1-flash-1017`을 사용했습니다.

**검증 결과**

- Hive 직접 호출에서 짧은 응답은 **2.18초**, 구조화된 `tool_calls`와 도구 결과를 반영한 응답은 합계 **3.32초**였습니다.
- 실제 Open WebUI에서 “오늘 이상감지 이력 분석해줘”를 실행해 **SSE 26건과 MOLD 이상 확인 리포트**를 검증했습니다. 두 공정이 의심되는 날짜에서는 **SSE 40건**을 확인했고, MOLD는 이상 확인, FINAL TEST는 일시 경보로 이상 없음 판정을 받았습니다.
- 연동 단위 테스트 4개, 기존 수집기 테스트 12개, 웹 테스트 12개, `tsc`, Vite 빌드가 통과했습니다. 두 시뮬레이터 시나리오도 완료됐습니다. Vite의 기존 500 kB 청크 경고는 남아 있습니다.
- API 키 기반 검증은 저장된 채팅에서 최종 답변을 확인했습니다. 답변 증분은 서버가 채팅 API에 제공할 때 출력됩니다. Tool과 Filter의 수집기 주소는 테스트 후 **8790**으로 복원했습니다. [Open WebUI v0.13.4 채팅 응답 소스](https://github.com/open-webui/open-webui/blob/v0.13.4/backend/open_webui/routers/chats.py#L1467-L1486)

**산출물** · [도구](/home/yonghun/project/agent-office/openwebui/tools/backend_anomaly_tools.py), [필터](/home/yonghun/project/agent-office/openwebui/functions/agent_office_filter.py), [등록 스크립트](/home/yonghun/project/agent-office/openwebui/provision.py), [E2E 스크립트](/home/yonghun/project/agent-office/openwebui/e2e.py), [수집기 실행 스크립트](/home/yonghun/project/agent-office/scripts/run-live.sh), [설치·운영 가이드](/home/yonghun/project/agent-office/openwebui/README.md). PoC 연결 가이드와 프로젝트 상태도 갱신했습니다.

**실행 화면** · [OHT 인계](/home/yonghun/project/agent-office/screenshots/live-1.png) · [MOLD 조사 리포트](/home/yonghun/project/agent-office/screenshots/live-2.png)

저장소 루트에서 실행합니다. 8790의 기존 데모가 교체된 뒤 실운영 수집기를 시작하면 됩니다.

```bash
python3 openwebui/provision.py
npm --prefix poc/web run build
scripts/run-live.sh 8790
```

별도 포트에서 재검증하려면 첫 명령으로 수집기를 띄우고, 다른 터미널에서 두 번째 명령을 실행합니다.

```bash
scripts/run-live.sh 8811
python3 openwebui/e2e.py --collector-url http://127.0.0.1:8811 --temporary-collector
```