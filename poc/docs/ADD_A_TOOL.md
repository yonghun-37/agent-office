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

팹 안에 새 스테이션을 만들려면 `zone`을 `cleanroom`으로, `requires_cleanroom`을 `true`로 지정하고 장비의 `position`과 담당자의 `spot`을 각각 `[x,y,z]` 좌표로 지정한다. 담당자는 공용 에어샤워와 `cleanroom.operator_path`를 통과한 다음 `spot`까지 이동한다. 공유 통로 끝에서 목적지까지의 경로에 설비가 없는지 확인한다.

## 3. 실행해서 확인한다

저장소 루트에서 터미널을 각각 열어 실행한다.

```bash
(cd poc && .venv/bin/python -m uvicorn collector.app:app --host 127.0.0.1 --port 8941)
AGENT_OFFICE_DEV_COLLECTOR_URL=http://127.0.0.1:8941 npm --prefix poc/web run dev -- --host 127.0.0.1 --port 8940 --strictPort
poc/.venv/bin/python poc/collector/simulator.py --scenario bond_lift --date 2026-12-07 --extra-tool spc_chart_lookup --url http://127.0.0.1:8941/events
```

시뮬레이터는 필터 Valve를 거치지 않고 같은 호출 이름으로 이벤트를 보낸다. 시뮬레이터 실행 전에 `http://127.0.0.1:8940/`을 연다. LOT 첫 도구가 약 8초 동안 실행 상태로 유지된다. 팀 대화의 SPC 작업 메시지를 선택하면 카메라가 담당자를 따라간다. 이름이 같은 실행·완료 이벤트를 원본 이벤트에서도 확인할 수 있다. 다른 미등록 도구도 확인하려면 `--extra-tool`을 반복한다.

[이전 평면에서의 SPC 모니터와 작업 대화](../../screenshots/add-a-tool-spc.png) · [좌표와 에셋 편집](ASSETS.md)
