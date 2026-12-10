# 장면 에셋 편집

| 경로 | 편집 대상 |
| --- | --- |
| `poc/assets/sources/<pack>/` | 실제 빌드에 쓰는 원본 GLB, 참조 PNG와 팩별 원본 라이선스 |
| `poc/assets/sources/characters/meshopt/` | 자체 제작 의상 40벌, 공용 동작 GLB, 휴대 소품 5개 |
| `poc/tools/assets/sources.json` | 출처 URL, 배포 파일과 사용 파일별 SHA-256 |
| `poc/tools/assets/fab-instruments.py` | 자체 제작 분석 설비 7종의 형태, 색상, 동작 원본 |
| `poc/tools/assets/pkg-equipment.py` | 반도체 후공정 장비 12종의 외장, 공구, 신호탑과 가동부 원본 |
| `poc/tools/assets/pkg-carriers.py` | 후공정 기판·리드프레임 매거진과 웨이퍼 프레임 카세트의 원본 |
| `poc/tools/assets/hbm-equipment.py` | HBM 웨이퍼 가공·적층·검사 장비 11종과 공정 동작 원본 |
| `poc/tools/assets/reltest-equipment.py` | 메모리 테스트 8종과 신뢰성 시험·불량 분석 9종의 장비 및 동작 원본 |
| `poc/tools/assets/office-furniture.py` | 분석팀 사무실 가구 GLB 16종의 형태, 재질과 반복 동작 |
| `poc/tools/assets/recipes.mjs` | 부품 조합, 위치, 치수와 색상 |
| `poc/web/public/assets/` | 웹에 배포되는 GLB와 회사에서 추가하는 GLB |
| `poc/web/public/manifest.json` | 방, 벽, 가구, 데스크, 스테이션, 통로와 팹 설비 |
| `poc/web/public/manifest.schema.json` | 편집기 자동 완성 및 웹 로드 시 검증에 쓰는 JSON Schema |
| `poc/web/src/props/catalog.ts` | 공통 소품 타입과 옵션 |
| `poc/THIRD_PARTY_ASSETS.md` | 모델별 원작자, 라이선스, 변경 내역 |

## 꾸미기 모드

상단 제어 막대에서 **꾸미기**를 열면 현장 옆에 카탈로그가 나타난다. 사무 가구, 라운지, 자료실, 팹 설비, HBM 설비, 신뢰성·테스트, 분석 장비 중 하나를 고르고 바닥을 클릭해 0.25 m 간격으로 놓는다. 호박색 미리보기는 배치할 수 있는 위치다. 빨간색이면 하단에 막히는 가구나 통로가 표시된다. 기존 항목은 드래그하거나 **배치 항목**에서 선택해 장비 옆 패널에 좌표를 입력한다. **R**로 90° 회전하고 **Delete**로 삭제한다. 본체·강조 색상, 실행 취소와 다시 실행도 지원한다.

- **공간 편집**에서 사무실과 팹의 폭·깊이를 0.5 m 단위로 바꾼다. 방 선택 후 평면도의 녹색 벽을 드래그하거나 **방 추가**를 눌러 대각선으로 그린다. 방 이름과 삭제도 여기서 관리한다. 축소 중 가구나 작업 지점이 잘리면 적용을 거부한다. 안전한 위치를 찾으면 **넘치는 가구를 안쪽으로 옮기기**가 나타난다. **전체 보기**로 변경한 바닥을 한눈에 볼 수 있다.
- **배치 항목**에서 팹 투어 방문 여부, 연결 스테이션, 후공정 장비와 함께 점등할 분석 장비를 설정한다. **이 장비에서 하는 활동**의 선택 상태는 스튜디오의 `GET/PUT /studio/activities`로 즉시 저장된다. 신규 항목은 먼저 배치를 저장한다. 그룹으로 연결된 활동은 스튜디오에서 그룹 규칙을 편집한다.
- **팹 설비**에서 PKG 장비 12종을, **HBM 설비**에서 적층 장비 11종을, **신뢰성·테스트**에서 시험 장비 17종을 배치할 수 있다. 스튜디오에서 활동 장소를 장비 그룹(`tag:pkg`, `tag:hbm`, `tag:test`, `tag:reliability`)으로 지정하면 장비를 추가하거나 삭제할 때 방문 후보도 바뀐다. 매거진과 웨이퍼 프레임 카세트는 OHT가 운반한다.
- 기본 자동 레일 모드에서 설비 위치나 팹 크기를 바꾸면 공정 OHT와 조회 OHT가 새 배치에 맞춰 경로를 다시 계산한다. 기존 천장 레일 아래에도 장비를 놓을 수 있다. 새 배치에서 차량이 포트에 접근할 수 없으면 편집기가 변경을 거부한다.
- **배치 저장**은 기본 `manifest.json` 위에 적용할 변경분을 수집기의 `.agent-office/office-layout.json`에 기록한다. 다른 화면은 약 4초마다 변경을 확인한다. 가구의 점유 범위에서 장애물을 만들고 작업 지점·좌석·라운지에서 에어락까지 이어지는 길을 검증한다. 편집 중에도 진행 중인 조사와 대화가 계속된다.
- **배치 파일과 기본값**에서 JSON을 내보내거나 가져오고 기본 배치를 복원한다. 가져오기와 기본값 복원 후 **배치 저장**을 눌러 공유한다. 프록시에서는 `/office/layout`에 GET과 PUT을 허용한다. 수집기는 최대 64 KiB, 스키마 검증, 원자적 교체와 버전 충돌 검사를 적용한다. `AGENT_OFFICE_UI_EDIT=0`은 저장을 차단한다.

## GLB 재생성 및 교체

저장소 루트에서 최초 한 번 npm 의존성을 설치한다. 이후 Git에 포함된 원본으로 모든 에셋을 오프라인에서 다시 만들 수 있다. `assets-src/`의 아카이브와 `.tools/`는 빌드 입력이 아니다.

```bash
npm --prefix poc/tools/assets ci
npm --prefix poc/tools/assets run build
npm --prefix poc/tools/assets run build -- office-chair airlock
npm --prefix poc/tools/assets run build -- characters
```

원본을 복구할 때만 `npm --prefix poc/tools/assets run fetch-sources -- airlock`을 쓴다. 팩 이름을 생략하면 모든 팩을 조회한다. 스크립트는 `poc/assets-src/`에 있는 체크섬 일치 아카이브를 재사용하고, 직접 다운로드 주소가 있으면 해당 URL에서 가져온다. 복구는 누락된 파일에 적용된다.

조합이나 색상을 바꾸려면 레시피를 수정하고 다시 빌드한다. 웹에서 별도 모델을 쓰려면 Blender에서 미터 단위, Y축 위, 바닥 중앙 원점의 GLB로 내보내 `poc/web/public/assets/`에 고유 파일명으로 추가한다. 가구 또는 스테이션에는 다음과 같이 지정한다.

```json
{"type":"glb","params":{"asset":"/assets/company-monitor.glb","scale":0.8}}
```

의자 모델은 `office.layout.chairAsset`, 에어샤워는 `airlock.asset`에서 경로를 바꾼다. 에어샤워의 문 애니메이션을 위해 `door_front`, `door_back` 노드 이름을 유지한다. 새 외부 모델을 더할 때는 함께 배포할 권한을 확인하고 원본, 라이선스, 출처와 변경 내역을 기록한다. 빌드 대상 파일명을 덮어쓰면 다음 빌드가 다시 생성하므로 직접 편집한 GLB는 별도 경로로 저장한다.

## 데이터 팹 분석 설비 재생성

Blender 4.5와 위의 에셋 npm 의존성을 사용한다. 저장소 루트에서 실행하면 `poc/web/public/assets/instruments/`에 배포용 GLB를 쓴다.

```bash
raw=$(mktemp -d)
blender -b --factory-startup --python-exit-code 1 --python poc/tools/assets/fab-instruments.py -- "$raw"
node poc/tools/assets/pack-instruments.mjs "$raw"
```

설비별로 고정 외장과 움직이는 부품을 각각 한 메시로 묶었다. 압축 스크립트는 GLB를 다시 읽어 Meshopt, 동작 채널, 메시 프리미티브 수, 바닥 점유 크기와 합계 용량을 검사한다. 형상이 바뀌면 `sources.json`의 `instruments.files` 체크섬과 manifest의 장애물 범위를 함께 갱신한다.

## 후공정 장비 재생성 및 배치

```bash
raw=$(mktemp -d)
poc/.tools/blender/blender-4.5.9-linux-x64/blender -b --factory-startup --python-exit-code 1 --python poc/tools/assets/pkg-equipment.py -- "$raw"
node poc/tools/assets/pack-instruments.mjs "$raw" pkg
npm --prefix poc/tools/assets run fetch-sources -- pkg
```

패커는 `web/public/assets/pkg/`에 장비별 GLB를 쓴다. 마지막 명령은 배포 파일을 `sources.json`의 `pkg.files` SHA-256과 대조한다. 장비를 수정했다면 검토한 GLB의 체크섬을 갱신한다. 웹에서 사용하는 노드 이름은 고정 외장 `Body`, 동작 클립은 `Work`, 신호탑 재질은 `pkg-signal`이다.

조회 장비의 렌더링 크기는 폭 4.40 × 깊이 3.85 × 높이 3.80 m다(키보드 선반·신호탑 포함). 배율 1에서 후공정 장비 12종은 폭 4.21–4.76 m, 깊이 3.75–3.95 m, 높이 3.60–4.19 m다. 배포 GLB는 개당 49.1–63.2 KiB, 합계 670,640바이트다.

팹 바닥은 50 × 106 m다. 백그라인더는 조회 장비 건너편, 샘플링 소터는 분석 장비 열의 동쪽 끝에 있다. 후공정은 백그라인더에서 남쪽 두 줄로 이어진다. 후공정 장비와 인접 설비의 장애물 경계 사이는 최소 3.30 m를 확보한다. 레이저 마킹처럼 한 공정에서 갈라지는 경우 후속 장비의 `process_from`에 앞선 장비 ID를 지정한다. OHT 운행 순서는 설비 배치와 통행 가능한 레일에서 계산한다. 장비의 위치·방향·배율을 변경할 때는 같은 ID의 `office.navigation.obstacles` 경계와 정면 접근 노드 `fab-service-<장비 ID>`도 조정한다.

기본 설정 `cleanroom.oht_auto: true`에서는 스토커와 PKG 장비 11대, HBM 장비 10대, 신뢰성·테스트 장비 12대의 포트를 통로 거리 기준 최소 신장 트리로 연결한다. 공정 OHT 두 대가 인접 포트 사이를 왕복하며 갈림길까지 순회한다. 각 포트에서 캐리어를 내려놓고 빈 그리퍼를 들어 올린 뒤 출발할 캐리어를 집는다. 두 라인의 X선 검사기와 데이터 분석 설비는 제외한다. 개별 설비는 `oht_port: false`로 뺀다. 공정 캐리어 종류는 목적지의 `prop.type`에 따라 정해지며 스토커는 매거진을 사용한다. 조회용 OHT는 상단 전용선에서 테이블 이름과 보류 표시가 붙은 데이터 FOUP를 운반한다. 기존 매니페스트에 `oht_path`만 있으면 수동 경로를 사용한다.

`linked_instrument`에는 작업자가 방문하는 `cleanroom.instruments[].id`를 넣는다. 작업자가 해당 분석 설비 또는 후공정 장비 자체에서 일하는 동안 후공정 장비는 녹색으로 점등하고 공구가 움직인다. 기본 후공정 장비 12대는 각각 정면 접근 노드를 `spot`으로 지정해 분석 설비와 같은 방문 후보에 포함된다. `spot`을 생략하거나 `visitable: false`를 지정하면 연결된 분석 설비의 작업에만 반응한다. 대기 중에는 황색으로 점등하고 멈춘다. 모션 감소 설정에서는 신호만 바뀐다.

## 후공정 캐리어 재생성

```bash
raw=$(mktemp -d)
poc/.tools/blender/blender-4.5.9-linux-x64/blender -b --factory-startup --python-exit-code 1 --python poc/tools/assets/pkg-carriers.py -- "$raw" .dev-archive/screenshots/ay-magazine.png
node poc/tools/assets/pack-instruments.mjs "$raw" carriers
npm --prefix poc/tools/assets run fetch-sources -- carriers
```

두 GLB 모두 바닥 중앙이 원점이고 정면은 +Z다. `Body`에는 좌우 14단 가이드와 중앙 인양 플랜지가 있고, 8개 적재물은 아래부터 `Payload01`–`Payload08`로 이름을 지정해 개별 표시를 바꿀 수 있다. 매거진에는 녹색 기판과 구리 리드프레임, 카세트에는 금속 프레임에 테이프로 고정한 원형 웨이퍼가 들어 있다.

| 배포 파일 (`assets/pkg/`) | 폭 × 높이 × 깊이 (m) | 라벨 중심 (로컬 X, Y, Z) |
| --- | --- | --- |
| `magazine.glb` | 1.08 × 1.00 × 0.90 | (0, 0.085, 0.452) |
| `wafer-frame-cassette.glb` | 1.08 × 1.00 × 1.04 | (0, 0.085, 0.522) |

라벨 면은 폭 0.82 × 높이 0.098 m다. 두 모델 모두 인양 플랜지의 폭·깊이는 0.322 × 0.259 m, 윗면 높이는 1.00 m다. 플랜지 아랫면은 0.956 m에 있으며 아래쪽 목의 폭·깊이는 0.206 × 0.153 m다. 패커는 압축 결과를 다시 읽어 원점, 높이, 적재물 노드, 40 KB 미만의 파일 크기를 검사한다.

## HBM 적층 장비

기본 manifest는 PKG 남쪽의 HBM 라인에 장비 11대를 배치한다. 바닥 표지의 위치와 문구는 `cleanroom.bay_signs`에서 정한다. 두 서비스 통로와 정면 작업 지점은 기존 팹 순회 경로에 연결된다. 아래 명령으로 배포 GLB를 다시 만들고 등록된 SHA-256을 검증한다. Blender 명령의 마지막에 PNG 경로를 추가하면 장비 비교 이미지도 렌더링한다.

```bash
raw=$(mktemp -d)
poc/.tools/blender/blender-4.5.9-linux-x64/blender -b --factory-startup --python-exit-code 1 --python poc/tools/assets/hbm-equipment.py -- "$raw"
node poc/tools/assets/pack-instruments.mjs "$raw" hbm
npm --prefix poc/tools/assets run fetch-sources -- hbm
```

`cleanroom.equipment`에 `hbm-*` 타입을 지정한다. 배율 1의 가동 범위는 폭 4.21 × 깊이 3.90 m, 높이 3.60–4.20 m다. 모든 장비가 후공정 장비의 상태등과 `Work` 재생기를 공유한다. TC 본더는 다이 8개를 차례로 옮겨 적층한다. 카탈로그의 `oht` 값은 3D X-ray/SAT 검사기만 `false`다.

정면 접근 노드를 `spot`으로 지정하면 팹 스테이션의 `"fab_pool": ["tag:hbm"]`으로 HBM 장비를 방문할 수 있다. 기본 동작은 `operate_panel`과 `inspect_crouch`다. OHT는 설치 위치와 장애물을 기준으로 인접한 공정 장비 10대를 연결한다. 이 장비들은 웨이퍼를 지지하는 기존 웨이퍼 프레임 카세트를 공유한다. 검사기는 작업자만 방문한다.

## 신뢰성·테스트 베이

분석 설비 북쪽에 테스트와 신뢰성 장비 17대를 세 줄로 배치했다. 표는 각 줄의 서쪽부터 동쪽 순서다. 장비는 남쪽(+Z)을 향하며 작업 지점은 장비 중심에서 남쪽으로 3 m 떨어져 있다. X=1 m와 33 m의 두 통로가 기존 팹 순회 경로에 연결된다.

| Z (m) | 장비 순서 |
| --- | --- |
| −24 | 메모리 테스터, 테스트 핸들러, 터릿 핸들러, SLT 랙, 번인 보드 로더, 300 mm 웨이퍼 프로버 |
| −33 | HAST 챔버, 온도 사이클 챔버, HTOL 랙, 번인 오븐, 외관 검사·테이프 릴, 레이저 퓨즈 트리머 |
| −42 | THB 챔버, ESD 시험기, 진동 시험기, 불량 분석 벤치, 커브 트레이서 |

`rt-*` 장비의 그룹은 `tag:test`(8종)와 `tag:reliability`(9종)다. 두 그룹 모두 `fab_pool` 선택자로 쓸 수 있다. 작업자는 패널 조작(`operate_panel`), 하부 점검(`inspect_crouch`), 점검표 기록(`clipboard_check`)을 순서대로 수행한다. 공용 재생기가 가동 중인 장비의 `Work` 클립과 녹색 신호등을 구동한다. SLT 보드의 점멸, 번인 오븐 문, 고온·저온 구역 사이를 이동하는 바스켓, HAST 배기 증기도 이 클립에 들어 있다.

웨이퍼 프로버와 레이저 퓨즈 트리머에는 웨이퍼 프레임 카세트를 운반한다. 두 핸들러, SLT 랙, 번인 보드 로더, 외관 검사·테이프 릴 및 다섯 환경 시험 설비에는 매거진으로 트레이나 보드를 공급한다. 메모리 테스터는 매니퓰레이터가 핸들러와 접속한다. ESD 시험기, 진동 시험기, 불량 분석 벤치와 커브 트레이서는 작업자가 시편을 직접 고정한다. 이 다섯 설비는 `oht: false`이고 작업자 투어에는 포함된다.

```bash
raw=$(mktemp -d)
poc/.tools/blender/blender-4.5.9-linux-x64/blender -b --factory-startup --python-exit-code 1 --python poc/tools/assets/reltest-equipment.py -- "$raw"
node poc/tools/assets/pack-instruments.mjs "$raw" reltest
npm --prefix poc/tools/assets run fetch-sources -- reltest
```

Blender 명령의 마지막 인수로 PNG 경로를 주면 모델 17종을 한 장에 렌더링한다. 배율 1의 가동 범위는 폭 4.21 × 깊이 3.90 m, 높이 3.60–4.35 m다. 배포 파일은 50,412–67,740바이트이며 합계는 968,016바이트다. 패커는 각 파일이 70,000바이트 미만인지 검사한다. 장비 형상이나 동작이 바뀌면 SHA-256을 갱신하고 `npm --prefix poc/web test`로 가동 범위, 캐리어 인양 공간, 작업자 경로와 OHT 운행을 확인한다.

## 사무실 가구 재생성

Blender 4.5에서 만든 가구는 `poc/web/public/assets/furniture/`에 배포한다. 저장소 루트에서 실행한다.

```bash
raw=$(mktemp -d)
poc/.tools/blender/blender-4.5.9-linux-x64/blender -b --factory-startup --python-exit-code 1 --python poc/tools/assets/office-furniture.py -- "$raw"
node poc/tools/assets/pack-furniture.mjs "$raw"
npm --prefix poc/tools/assets run fetch-sources -- furniture
```

마지막 명령은 배포 GLB의 SHA-256을 검사한다. 형상이나 동작을 수정한 경우 `sources.json`의 `furniture.files`를 갱신한 뒤 검사한다. 자산의 정면은 로컬 +Z, 원점은 바닥 중앙이다. 가구의 크기·위치·각도를 바꾸면 같은 ID의 장애물도 조정하고 `npm --prefix poc/web test`로 배치와 통로를 확인한다.

## 캐릭터 의상과 공용 동작

`web/public/assets/characters/avatar-catalog.json`은 파츠 ID와 20개 역할의 기본 조합을 정의한다. `parts/`에는 Meshopt GLB 124개가 있다. 선택기는 체형 3종, 눈 5종, 눈썹 5종, 입 3종, 머리 37종(민머리 포함), 수염 4종과 면도한 얼굴, 상의 20종, 하의 4종, 신발 3종, 액세서리 18종을 제공한다. 방진복은 체형별 본체와 상의별 패치, 눈·눈썹과 일반 안경을 유지하고 머리·수염을 가린다.

머리와 수염은 같은 염색 색상을 쓴다. 맨 번과 턱수염은 독립적으로 선택할 수 있다. 투톤 포니테일은 `hair`와 `hairAccent`로 뿌리와 끝색을 정하며, GLB에 저장한 UV를 따라 색이 변한다. 염색 프리셋은 형광 초록·핑크·파랑·탈색 금발·은발과 투톤용 무지개 그라데이션을 제공한다. 방울 비니와 버킷햇은 정수리 부분을 모자 안으로 눌러 맞추고 챙 아래로 늘어진 머리는 유지한다.

파츠는 기존 19개 조인트와 소품 부착점을 공유한다. 캐릭터별로 스켈레톤 한 개를 사용하며 공용 `animations.glb`의 59개 동작을 재생한다. `characters` 빌드는 기존 의상 40벌과 동작·소품을 Git의 `poc/assets/sources/characters/meshopt/`에서 복사한다. 이전 설정의 별도 방진복과 공통 멤버 색상 지정도 계속 지원한다. 배포 파일의 SHA-256은 `poc/tools/assets/sources.json`에 있다.

저장소 루트에서 `node poc/tools/assets/avatar/pack.mjs --check`를 실행하면 배포 파츠의 해시, 본 순서·바인드 행렬, 색상 슬롯과 용량을 검사한다. 머리·수염·액세서리 GLB당 한도는 40,000바이트 미만이며 카탈로그와 썸네일을 포함한 라이브러리 한도는 2,500,000바이트 미만이다. 로컬 제작 키트와 Blender 4.5가 있을 때 `bash poc/tools/assets/avatar/build.sh atlas bj-hair bj-random`으로 GLB·선택기 썸네일과 비교 시트를 재생성한다. `bj-hair`에는 세 피부색과 50픽셀 전신 비교가, `bj-random`에는 고정 시드를 쓴 12명 조합이 담긴다. 기본 역할 한 명의 사무복은 캐시 없이 약 114~142 KB이며 공용 동작 파일은 별도로 한 번 받는다.

`team.members[].character`와 `suit`는 `characters`에 등록한 사무복·방진복 ID다. 공통 설정은 `characters.default`에서 상속한다. 배역을 생략한 멤버는 기본 모델과 공통 방진복을 사용한다. 이전 설정의 `/assets/operator.glb`는 배포 manifest의 `characters`와 팀원별 의상 ID로 교체한다. 기본 배율은 1.35이며 `animationBank`는 공유 GLB 경로다. 팀원의 `color`는 양복의 목걸이줄·방진복 패치에 적용한다. `generic`과 `generic-suit`에는 `recolor`로 상의·하의·강조색을 개별 지정할 수 있다.

```json
{"character":"generic","suit":"generic-suit","recolor":{"primary":"#7EAA9E","secondary":"#4A6374","accent":"#E0A379"}}
```

사무복 ID는 아래 20종이며 각 방진복 ID에는 `-suit`를 붙인다. 팀 구성 패널은 기존 팀원·예비 팀원과, `characters`에 한글 `label`과 짝 방진복을 등록한 배역을 표시한다. 배역을 바꾸면 같은 팀원이 사무복·방진복을 함께 갈아입으며 책상과 담당 활동을 유지한다.

| 배역 | 사무복 ID |
| --- | --- |
| 기존 팀원·예비·공통 | `leader`, `steward`, `query`, `research`, `structure`, `spc`, `equipment`, `qa`, `junior`, `senior`, `infra`, `generic` |
| 공정 · 패키징·조립 · 데이터 과학 · 팀 매니저 | `process`, `packaging`, `data-scientist`, `manager` |
| 인턴 · 신뢰성 · 유지보수 · 고객 품질 | `intern`, `reliability`, `maintenance`, `customer-quality` |

| 공용 클립 | ID |
| --- | --- |
| 휴식·이동·착석 | `idle`, `idle_look_around`, `idle_stretch`, `walk`, `walk_fast`, `run`, `sit_down`, `sit_idle`, `stand_up`, `coffee_drink`, `wait_tap_foot`, `sleep_doze`, `neck_stretch`, `sleepy_nod`, `yawn`, `look_at_watch` |
| 업무·설비·출입 | `typing`, `typing_fast`, `mouse_click`, `read_screen`, `think`, `carry_box`, `push_cart`, `scan_badge`, `air_shower_spin`, `gown_up`, `operate_panel`, `inspect_crouch`, `clipboard_check`, `typing_frustrated`, `write_whiteboard` |
| 대화·발표·판정 | `talk`, `talk_listen`, `nod_yes`, `shake_no`, `wave`, `point`, `present`, `cheer`, `celebrate_jump`, `sad`, `error_shock`, `facepalm`, `high_five`, `applaud`, `point_screen_explain` |

### 에어록 착용·탈의 동작

외형 꾸미기와 팀 구성에서 **방진복 착용 동작**을 선택한다. `/office/config`의 `choices[agent].gowning`에는 착용 클립 ID 또는 `random`을 저장한다. 생략한 기존 설정도 무작위로 동작한다. 무작위 선택은 에이전트, 실행, 방문 ID로 정해져 재생할 때 같은 동작이 나오며, 퇴실하면 해당 방문의 짝 탈의 클립을 쓴다. 에어샤워는 입실·퇴실별로 추첨한다. 동작 줄이기를 사용하면 즉시 환복한다.

| 동작 | 착용 / 탈의 클립 ID | 재생 길이 (24 fps) | 교체 프레임 (착용 / 탈의) |
| --- | --- | ---: | ---: |
| 정석 착용 | `gown_classic` / `degown_classic` | 102프레임 · 4.25초 | 44 / 58 |
| 서두르는 착용 | `gown_hop` / `degown_hop` | 74프레임 · 3.08초 | 31 / 43 |
| 꼼꼼한 점검 | `gown_check` / `degown_check` | 94프레임 · 3.92초 | 56 / 38 |
| 부츠 먼저 | `gown_boots` / `degown_boots` | 100프레임 · 4.17초 | 64 / 36 |
| 손 흔들며 착용 | `gown_wave` / `degown_wave` | 84프레임 · 3.50초 | 50 / 34 |

샤워 클립은 양팔을 들고 한 바퀴 도는 `air_shower_turn`(4.00초), 제자리에서 뛰는 `air_shower_jog`(3.00초), 팔을 터는 `air_shower_shake`(3.50초)다.

환복 시각은 GLB 각 animation의 `extras.suitSwapFrame`을 24로 나눈 값이다. 시작 프레임은 0이며 마커에서 새 의상이 보인다. 미리보기는 실제 클립에서 추출한 8프레임 WebP 스트립이다. 웹 의존성과 Playwright Chromium이 설치된 환경에서 `node poc/tools/assets/gowning/preview.mjs`로 재생성한다. 스크립트 인자로 PNG 출력 경로를 주면 전체 클립의 프레임 시트도 저장한다.

로컬 제작 키트의 경로를 `CHARACTER_KIT`로 지정하면 다음 명령으로 새 뱅크를 임시 디렉터리에 재생성하고 특정 역할의 손 접촉을 검사할 수 있다. `--python-exit-code 1`은 삼각형 교차가 발견되면 실패를 반환한다.

```sh
export CHARACTER_KIT="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/.dev-archive/characters-authoring"
work=$(mktemp -d)
blender_bin=${BLENDER:-poc/.tools/blender/blender-4.5.9-linux-x64/blender}
"$blender_bin" -b --python-exit-code 1 -P poc/tools/assets/gowning/motion.py -- "$work"
node poc/tools/assets/gowning/pack.mjs "$work" "$work/review.glb"
"$blender_bin" -b --python-exit-code 1 -P poc/tools/assets/gowning/contacts.py -- leader qa
node poc/tools/assets/avatar/pack.mjs --check "$work/parts-review"
"$blender_bin" -b --python-exit-code 1 -P poc/tools/assets/gowning/contacts.py -- --parts "$work/parts-review" leader qa
```

동작과 스킨 원본은 URL별로 공유하고, 믹서·재생 시각과 재색상 재질은 인물별로 둔다. 의상을 교체할 때 현재 클립과 시각을 복원한다. 휴대 소품은 손잡이를 기준으로 잔을 `hand_R_prop`, 태블릿을 `hand_L_prop`에 붙인다. 노트북과 FOUP은 양손의 중점을 따르고 이름표의 월드 좌표는 `head_top`에서 구한다.

## 기본 소품 카탈로그

기본 배치에서 업무 구역의 카펫은 에어샤워 입구까지 이어진다. 입구 남쪽 복사기 앞의 `print-pickup`은 출력물 수령 위치이자 탐색 담당자의 기본 자리다. `reception`은 회사별 배치에 추가할 수 있는 카운터 소품이다.

`prop.type`으로 형태를 선택하고 `prop.params`로 인스턴스를 편집한다. `scale`은 기본 크기 배율 하나 또는 로컬 X/Y/Z 배율 배열이다. `colors`는 렌더링 코드의 기존 `#RRGGBB`를 새 색으로 치환한다. 예를 들어 라운지 소파 방석을 바꾸려면 `"colors":{"#679182":"#74889f"}`를 지정한다. 화면 글자·상태등처럼 실시간으로 바뀌는 색은 작업 상태를 따른다.

| 위치 | 타입 | 조절할 수 있는 옵션 |
| --- | --- | --- |
| `office.layout.furniture[].prop` 또는 스테이션 | `meetingTable`, `sofa`, `tea`, `coffeeTable`, `plant`, `reception` | `scale`, `colors` |
| 같은 위치 | `wallMonitor`, `screen` | `scale`, `colors`, `accent`, `label`. `screen`은 회의실 판정 화면이다. |
| 같은 위치 | `desk`, `glb` | `scale`, `colors`. `desk`는 `accent`, `glb`는 `asset` 사용 |
| 회의실 | `chartBoard`, `wallClock`, `waferPrint` | 공통 `scale`, `colors`, `accent`. 차트 보드와 웨이퍼 액자는 `label` 지원 |
| 자료실 | `binderBookcase`, `fileCabinet`, `serverRack` | `scale`, `colors`, `accent` |
| 업무 구역 | `pinPartition`, `officeCopier`, `recycleBins`, `tallPalm` | `scale`, `colors`, `accent` |
| 라운지 | `vendingMachine`, `floorLamp`, `loungeChair`, `waterPurifier` | `scale`, `colors`, `accent`. 자판기 상단에 `label` 표시 |
| 업무 구역의 에어샤워 입구 | `staffLockers`, `coatRack`, `umbrellaStand` | `scale`, `colors`, `accent`. 사물함 상단에 `label` 표시 |
| `team.members[].desk_prop` | `workstation` | `scale`, `colors`, `accent`(기본 팀원 색), `label`(기본 배지) |
| `office.zones.<id>.prop` 또는 스테이션 | `kiosk`, `catalogShelf`, `libraryShelf`, `structureTable`, `evidenceBoard` | `scale`, `colors`. `kiosk`는 화면 강조색 `accent`도 지원한다. 지도 이름은 구역 또는 스테이션의 `label`을 쓴다. |
| `cleanroom.instruments[].prop` | `histogram`, `correlation`, `timeseries`, `anomaly`, `validation`, `sampler`, `visualization` | `scale`, 지도에 표시할 `label`, 가동부 빛의 `accent`. 설비 정면은 로컬 +Z다. |
| `cleanroom.equipment[].prop` | `pkg-*` 후공정 장비 12종, `hbm-*` 적층 공정 장비 11종, `rt-*` 테스트·신뢰성 장비 17종 | `scale`, 지도 `label`, `colors`(예: 외장 `#e8f0eb`), 띠·공구 강조색 `accent`(기본 `#559b97`). |
| 팹의 기본 SQL 스테이션 | `queryTool` | `scale`, `colors`, 스캔선 `accent`, 대기 화면 `label` |
| `cleanroom.stocker.prop` | `stocker` | `scale`, `colors`, `label`. 선반 자체를 편집하며 캐리어 위치는 `slots`와 `generic_position`에서 이동한다. |
| `cleanroom.oht_prop` | `oht` | 차체 `scale`, 레일과 차체 `colors`, 차체 표시등 `accent`, 운반 라벨 접두사 `label`. 기본값은 설비 배치에서 생성하는 자동 레일이다. |
| 기존 자리를 쓰는 스테이션 | `existing` | 스테이션 `label`과 `spot`으로 표시와 이동을 지정한다. |

표의 방 이름은 기본 배치다. 가구는 다른 방이나 스테이션에도 지정할 수 있다. 가구 GLB의 원래 sRGB 색을 `colors`로 바꾸고 강조 재질은 `accent`로 지정한다. 예를 들어 `{"type":"loungeChair","params":{"accent":"#A98472"}}`는 좌석 원단을 바꾼다. 시계 초침, 서버 상태등, 자판기 표시등은 반복 재생하며 동작 줄이기 설정을 따른다. 업무 책상의 화분, 보조 모니터, 서류 트레이 등은 팀원 ID에 따라 고정된다.

소파가 붙은 러그와 회의실 의자도 확인한다. 가구를 움직인 뒤에는 해당 `navigation.obstacles`와 출입 웨이포인트를 함께 옮긴다. 팹 설비를 옮기면 작업자 `spot`에 연결된 내비게이션 노드와 장애물도 옮긴다. 자동 레일은 적재면과 장애물에서 다시 계산한다. 작업 지점이 있는 설비는 기본 방문 후보에 자동으로 포함된다. 선택 방문 제외와 스테이션별 후보·순서 설정은 [팹 장비를 이용하는 도구](ADD_A_TOOL.md#팹-장비를-이용하는-도구)를 참고한다.

## 좌표 확인

좌표는 미터 단위 `[x, y, z]`이며 바닥은 `y=0`이다. 방·벽·장애물의 `bounds`는 `[서쪽 x, 북쪽 z, 동쪽 x, 남쪽 z]`다. `yaw`는 Y축 회전 라디안이다.

1. 저장소 루트에서 `npm --prefix poc/web run dev -- --host 127.0.0.1 --port 8940 --strictPort`를 실행한다.
2. `http://127.0.0.1:8940/?debug=layout`을 연다. 2 m 격자, 구역 경계, 웨이포인트 그래프, 스테이션 ID와 이동 지점이 표시된다. 바닥을 가리키면 좌표가 나오고 웨이포인트에 포인터를 올리면 ID가 표시된다.
3. `manifest.json`에서 위치와 각도를 바꾸고 새로고침한다. 개발 화면의 설정 배너와 브라우저 콘솔에 잘못된 필드 경로가 표시된다. 새 통로 선분은 의자, 벽, 장비의 범위를 피해 연결하고 시뮬레이터로 이동을 확인한다.

[좌표 오버레이 화면](../../screenshots/debug-layout.png) · [도구 스테이션 추가 예제](ADD_A_TOOL.md)
