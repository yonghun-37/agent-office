분석실에서 용어·카탈로그·문서·FBGA 구조를 확인하고, ClickHouse를 조회할 때만 가운을 입고 에어샤워를 거쳐 클린룸에 들어가도록 구현했습니다. 연속 SQL은 한 번의 입실로 처리합니다. 작업표에는 카탈로그 재방문과 SQL 재시도가 찍히고, HUD에는 조사 공정·이상 확인·데이터 이상·도구 호출·입실 횟수가 표시됩니다.

시뮬레이터와 Open WebUI는 한국 날짜를 기준으로 같은 가상 데이터를 사용합니다. 용어 36개, 카탈로그 테이블 15개, 문서 40개와 FBGA BOM을 포함합니다. `bond_lift`, `mold_void`, `test_socket`, `daf_delam`, `stale_data`가 순환하며 `--scenario`로 선택할 수 있습니다. 기존 `line`도 실행됩니다.

- **도구 7종** `glossary_lookup`, `catalog_search`, `catalog_table`, `clickhouse_query`, `doc_search`, `product_structure`, `handoff_to_engineer`. 엔지니어는 배정 공정의 SQL과 문서를 조회하며, JSON 리포트 검증 실패 시 최대 두 번 재시도합니다.
- **이벤트 v1** 선택 필드 `tool_kind`, `artifact`, `stage`를 추가했습니다. 화면은 도구 종류로 경로와 기본 단계를 정합니다. `artifact`는 최대 2 KiB의 공개 요약이며, 기존 이벤트 형식도 지원합니다.

### 검증

| Open WebUI E2E | 결과 |
|---|---|
| 본드 리프트 | SSE 32건, WIRE BOND 이상 확인 리포트 1건 |
| 원천 적재 지연 | SSE 21건, 최신 SPC 대조 후 **데이터 이상**, 공정 인계 0건 |

Python 테스트 31개, 웹 테스트 13개, 생성 파일 일치 검사, TypeScript 검사와 최종 빌드가 통과했습니다. 여섯 시뮬레이터 실행의 SSE 종료를 확인했고, 브라우저에서 본드 리프트를 1배속으로 재생해 **73.8초, 에어샤워 2회**를 확인했습니다. 임시 수집기는 종료했고, Tool과 Filter의 밸브는 모두 `http://127.0.0.1:8790`으로 복원했습니다.

**1440×970 화면** [카탈로그 지연](/home/yonghun/project/agent-office/screenshots/world-1-catalog.png) · [에어샤워](/home/yonghun/project/agent-office/screenshots/world-2-airshower.png) · [SQL 재시도](/home/yonghun/project/agent-office/screenshots/world-3-sql-retry.png) · [FBGA 구조](/home/yonghun/project/agent-office/screenshots/world-4-structure.png) · [공정 리포트](/home/yonghun/project/agent-office/screenshots/world-5-report.png)

실제 도구용 이벤트 예제와 운영 절차를 갱신했습니다. [연동 가이드](/home/yonghun/project/agent-office/poc/docs/INTEGRATION_GUIDE.md) · [Open WebUI README](/home/yonghun/project/agent-office/openwebui/README.md) · [PoC README](/home/yonghun/project/agent-office/poc/README.md) · [프로젝트 상태](/home/yonghun/project/agent-office/poc/docs/PROJECT_STATE.md)

운영 8790과 데모 8791의 프로세스는 그대로 유지했습니다. 운영 화면에 확장 근거를 표시하려면 수집기의 새 스키마 적용이 필요합니다. 실제 사내 도구 연결은 이름과 인자 계약이 제공되면 진행할 수 있습니다. Vite의 약 602 kB 메인 청크 경고가 남아 있으며, 생성 도구 파일은 기존 Git 추적 경로에 갱신했습니다. Git 메타데이터가 읽기 전용이어서 변경은 작업 트리에 있습니다.