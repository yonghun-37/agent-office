# 새 사내 도구를 장면에 추가하기

예제는 새 도구 `spc_chart_lookup`을 사무실의 **SPC 모니터**에 연결하고 **공정 데이터 분석가**에게 맡긴다. 예제 설정은 아래 조각을 기존 `poc/web/public/manifest.json`에 병합해 적용한다.

## 1. Open WebUI 필터에 이름을 등록한다

모델에 연결된 Agent Office 필터의 `TOOL_KIND_MAP` 배열 앞에 규칙을 추가한다.

```json
{"pattern":"spc_chart_lookup","tool_kind":"spc","label":"SPC 관리도 조회"}
```

필터는 표준 분류를 v1 `tool_kind`로 보내고, `spc` 같은 회사 분류는 원래 `tool_name`과 공개 레이블로 전달한다. 실제 모델에 노출된 이름을 확인해 스테이션에도 동일하게 등록한다. 이 예제의 Open WebUI 공개 레이블은 “SPC 관리도 조회”다.

## 2. 구역, 모니터, 담당자를 추가한다

`office.zones`에 다음 구역을 추가한다. 이 좌표는 모니터의 원점이다.

```json
{"spc-area":{"label":"SPC 구역","position":[-2.9,0,-7]}}
```

`office.layout.walls` 배열에 모니터를 붙일 칸막이를 추가한다.

```json
{"id":"spc-partition","bounds":[-4.38,-7.30,-1.42,-7.16],"kind":"window"}
```

`team.members` 배열에 팀원을 추가한다. 공정 데이터 분석가의 사무복은 `spc`, 방진복은 `spc-suit`를 사용한다. 팀원의 색은 목걸이줄과 방진복 패치에 적용된다.

```json
{"id":"process-analyst","label":"공정 데이터 분석가","badge":"SPC","character":"spc","suit":"spc-suit","color":"#a45576","desk":[-3.8,0,8.25],"desk_prop":{"type":"workstation"}}
```

예비 배역은 `spc`(공정 데이터), `equipment`(설비), `qa`(품질), `junior`(신입), `senior`(시니어), `infra`(보안·인프라)다. 각 배역에 `-suit`를 붙이면 같은 사람의 방진복을 선택한다. `generic` 공통 멤버는 `recolor`의 `primary`, `secondary`, `accent`로 배색할 수 있다. [의상 및 배색 설정](ASSETS.md#캐릭터-의상과-공용-동작)

`office.layout.deskYaw`에 데스크 방향을 추가한다.

```json
{"process-analyst":3.141593}
```

`office.navigation`의 아래 네 필드에 각각 항목을 추가한다. `nodes`에는 팀원의 `home-<팀원 ID>`가 필요하다. `meeting-<팀원 ID>`와 `lounge-<팀원 ID>`는 해당 활동의 자리를 만들 때 연결한다.

```json
{
  "nodes": {
    "analyst-aisle": [-5.85,0,7.29],
    "home-process-analyst": [-3.8,0,7.29],
    "spc-aisle": [-5.85,0,-5.45],
    "zone-spc": [-2.9,0,-5.45]
  },
  "edges": [
    ["entry-junction","analyst-aisle"],
    ["analyst-aisle","home-process-analyst"],
    ["kiosk-turn","spc-aisle"],
    ["spc-aisle","zone-spc"]
  ],
  "facing": {"home-process-analyst":0,"zone-spc":3.141593},
  "obstacles": [
    {"id":"spc-partition","bounds":[-4.38,-7.30,-1.42,-7.16]},
    {"id":"desk-process-analyst","bounds":[-5.05,7.685,-2.55,8.815]}
  ]
}
```

`stations` 배열에 다음 객체를 추가한다. `spot`은 담당자가 일할 웨이포인트다.

```json
{
  "id":"spc",
  "label":"SPC 모니터",
  "tool_kinds":["spc"],
  "tool_name_patterns":["spc_chart_lookup"],
  "member":"process-analyst",
  "zone":"spc-area",
  "prop":{"type":"wallMonitor","params":{"label":"SPC 관리도 조회","accent":"#70d4bb"}},
  "spot":"zone-spc",
  "requires_cleanroom":false
}
```

이름은 정확한 패턴을 먼저 검사하고, 이어서 `*` 와일드카드를 배열 순서대로 검사한다. 이름 비교에는 모델이 이벤트로 전송한 대소문자를 그대로 사용한다. 이름 규칙에 일치하지 않으면 표준 분류를 확인하고, 이어서 기존 이름 별칭을 확인한다. 조건에 맞는 스테이션이 없으면 `default_station`이 가리키는 자리에서 처리한다. 기본 설정은 리더의 **기타 도구**다. 대화에 실제 호출 이름이 보인다.

### 팹 장비를 이용하는 도구

기존 설비를 새 MCP 도구에 연결할 때는 `stations`에 항목 하나를 추가한다. 아래 예제는 수집 시각을 대조하는 사내 도구를 검증 벤치로 보낸다. 재사용할 장비가 이미 등록되어 있으므로 모델을 다시 배치할 필요가 없다.

```json
{
  "id": "warehouse-freshness",
  "label": "수집 시각 대조",
  "tool_kinds": [],
  "tool_name_patterns": ["mcp:warehouse_check_freshness"],
  "member": "steward",
  "zone": "cleanroom",
  "requires_cleanroom": true,
  "prop": {"type": "existing"},
  "spot": "fab-validation",
  "fab_route": ["stocker", "validation", "terminal"]
}
```

- `spot`은 주 설비 앞 작업자의 내비게이션 노드다. `fab_route`에는 작업 지점이 있는 분석 설비(`cleanroom.instruments`) 또는 후공정 장비(`cleanroom.equipment`)의 ID를 방문 순서대로 넣는다. 한 경로에 주 설비를 포함해 1~4개를 지정할 수 있다. 생략하면 작업 지점이 있는 설비 중 이번 실행에서 적게 배정된 곳을 우선 방문한 뒤 주 설비에서 작업한다. 같은 실행과 호출 ID로 재생하면 같은 후보 순서가 나온다.
- 스테이션의 `fab_pool`에 설비 ID 배열을 지정하면 추가 방문을 그 목록으로 제한한다. 빈 배열이면 주 설비만 방문한다. 개별 설비의 `visitable: false`는 추가 방문에서 제외한다. 해당 설비가 스테이션의 주 작업 지점이면 담당자는 계속 그곳에서 작업한다.
- 기본 설비 ID는 `stocker`(테이블 수령), `terminal`(SQL 조회), `histogram`(분포), `correlation`(상관), `timeseries`(시계열), `anomaly`(이상 탐지), `validation`(검증), `sampler`(샘플링), `visualization`(시각화)이다.
- v1 수집기에서 SQL은 `tool_kind: "sql"`로 보낸다. 회사 고유 분류는 `tool_name`으로 매핑한다. 예를 들어 `validate_freshness`, `stat_distribution`, `detect_anomaly_spc`는 기본 매니페스트에서 각각 검증·통계·이상 탐지로 연결된다. 실제 MCP가 보내는 접두사까지 패턴에 포함한다.
- 서로 다른 담당자는 공용 에어샤워와 통로를 차례로 사용하고 각 설비에서 동시에 작업한다. 일반 경로는 주 설비를 포함해 2~4곳, 압축 재생은 1~2곳이다. 빈 설비가 부족하면 방문 수가 줄어든다. 예약 후 결과가 도착해도 남은 경로를 마치며, 취소 시 퇴실한다. 이미 완료된 대기 호출은 누적 재생하지 않는다. 동작 줄이기를 켜면 주 설비에 배치한다.

새 장비를 배치할 때는 `cleanroom.instruments`에 고유 `id`, `label`, `prop`, `position`, 작업 노드 `spot`을 넣고 필요하면 `yaw`를 지정한다. `office.navigation`에 작업 지점과 연결 간선을 추가한다. 작업 지점은 통과 동선에서 분리하고 장비 앞에 둔다. `instrument-<id>`의 장애물 경계로 장비의 바닥 면적을 지정한다. `?debug=layout`에서 내문 앞 `fab-entry`부터 접근 경로 전체를 확인할 수 있다. 기존 좌표형 팹 스테이션은 `cleanroom.operator_path`와 마지막 `spot: [x,y,z]`를 사용한다.

## 3. 실행해서 확인한다

저장소 루트에서 터미널을 각각 열어 실행한다.

```bash
(cd poc && .venv/bin/python -m uvicorn collector.app:app --host 127.0.0.1 --port 8941)
AGENT_OFFICE_DEV_COLLECTOR_URL=http://127.0.0.1:8941 npm --prefix poc/web run dev -- --host 127.0.0.1 --port 8940 --strictPort
poc/.venv/bin/python poc/collector/simulator.py --scenario bond_lift --date 2026-12-07 --extra-tool spc_chart_lookup --url http://127.0.0.1:8941/events
```

시뮬레이터는 필터 Valve를 거치지 않고 같은 호출 이름으로 이벤트를 보낸다. 시뮬레이터 실행 전에 `http://127.0.0.1:8940/`을 연다. LOT 첫 도구가 약 8초 동안 실행 상태로 유지된다. 팀 대화의 SPC 작업 메시지를 선택하면 카메라가 담당자를 따라간다. 이름이 같은 실행·완료 이벤트를 원본 이벤트에서도 확인할 수 있다. 다른 미등록 도구도 확인하려면 `--extra-tool`을 반복한다.

[이전 평면에서의 SPC 모니터와 작업 대화](../../screenshots/add-a-tool-spc.png) · [좌표와 에셋 편집](ASSETS.md)
