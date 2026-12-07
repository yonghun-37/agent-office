# 장면 에셋 편집

| 경로 | 편집 대상 |
| --- | --- |
| `poc/assets/sources/<pack>/` | 실제 빌드에 쓰는 원본 GLB, 참조 PNG와 팩별 원본 라이선스 |
| `poc/tools/assets/sources.json` | 출처 URL, 배포 파일과 사용 파일별 SHA-256 |
| `poc/tools/assets/recipes.mjs` | 부품 조합, 위치, 치수와 색상. 작업자 클립 매핑은 같은 폴더의 `animations.json` |
| `poc/web/public/assets/` | 웹에 배포되는 GLB와 회사에서 추가하는 GLB |
| `poc/web/public/manifest.json` | 방, 벽, 가구, 데스크, 스테이션, 통로와 팹 설비 |
| `poc/web/public/manifest.schema.json` | 편집기 자동 완성 및 웹 로드 시 검증에 쓰는 JSON Schema |
| `poc/web/src/props/catalog.ts` | 공통 소품 타입과 옵션 |
| `poc/THIRD_PARTY_ASSETS.md` | 모델별 원작자, 라이선스, 변경 내역 |

## GLB 재생성 및 교체

저장소 루트에서 최초 한 번 npm 의존성을 설치한다. 이후 Git에 포함된 원본으로 모든 에셋을 오프라인에서 다시 만들 수 있다. `assets-src/`의 아카이브와 `.tools/`는 빌드 입력이 아니다.

```bash
npm --prefix poc/tools/assets ci
npm --prefix poc/tools/assets run build
npm --prefix poc/tools/assets run build -- office-chair airlock
```

원본을 복구할 때만 `npm --prefix poc/tools/assets run fetch-sources -- airlock`을 쓴다. 팩 이름을 생략하면 모든 팩을 조회한다. 스크립트는 `poc/assets-src/`에 있는 체크섬 일치 아카이브를 재사용하고, 직접 다운로드 주소가 있으면 해당 URL에서 가져온다. KayKit 두 팩은 `sources.json`의 제작자 페이지에서 해당 버전의 Free ZIP을 받아 `adventurers.zip`, `animations.zip` 이름으로 이 폴더에 저장한다. 복구는 누락된 파일에 적용된다.

조합이나 색상을 바꾸려면 레시피를 수정하고 다시 빌드한다. 웹에서 별도 모델을 쓰려면 Blender에서 미터 단위, Y축 위, 바닥 중앙 원점의 GLB로 내보내 `poc/web/public/assets/`에 고유 파일명으로 추가한다. 가구 또는 스테이션에는 다음과 같이 지정한다.

```json
{"type":"glb","params":{"asset":"/assets/company-monitor.glb","scale":0.8}}
```

의자 모델은 `office.layout.chairAsset`, 에어샤워는 `airlock.asset`에서 경로를 바꾼다. 에어샤워의 문 애니메이션을 위해 `door_front`, `door_back` 노드 이름을 유지한다. 새 외부 모델을 더할 때는 함께 배포할 권한을 확인하고 원본, 라이선스, 출처와 변경 내역을 기록한다. 빌드 대상 파일명을 덮어쓰면 다음 빌드가 다시 생성하므로 직접 편집한 GLB는 별도 경로로 저장한다.

## 기본 소품 카탈로그

`prop.type`으로 형태를 선택하고 `prop.params`로 인스턴스를 편집한다. `scale`은 기본 크기 배율 하나 또는 로컬 X/Y/Z 배율 배열이다. `colors`는 렌더링 코드의 기존 `#RRGGBB`를 새 색으로 치환한다. 예를 들어 라운지 소파 방석을 바꾸려면 `"colors":{"#679182":"#74889f"}`를 지정한다. 화면 글자·상태등처럼 실시간으로 바뀌는 색은 작업 상태를 따른다.

| 위치 | 타입 | 조절할 수 있는 옵션 |
| --- | --- | --- |
| `office.layout.furniture[].prop` 또는 스테이션 | `meetingTable`, `sofa`, `tea`, `coffeeTable`, `plant`, `reception` | `scale`, `colors` |
| 같은 위치 | `wallMonitor`, `screen` | `scale`, `colors`, `accent`, `label`. `screen`은 회의실 판정 화면이다. |
| 같은 위치 | `desk`, `glb` | `scale`, `colors`. `desk`는 `accent`, `glb`는 `asset` 사용 |
| `team.members[].desk_prop` | `workstation` | `scale`, `colors`, `accent`(기본 팀원 색), `label`(기본 배지) |
| `office.zones.<id>.prop` 또는 스테이션 | `kiosk`, `catalogShelf`, `libraryShelf`, `structureTable`, `evidenceBoard` | `scale`, `colors`. `kiosk`는 화면 강조색 `accent`도 지원한다. 지도 이름은 구역 또는 스테이션의 `label`을 쓴다. |
| 팹의 기본 SQL 스테이션 | `queryTool` | `scale`, `colors`, 스캔선 `accent`, 대기 화면 `label` |
| `cleanroom.stocker.prop` | `stocker` | `scale`, `colors`, `label`. 선반 자체를 편집하며 캐리어 위치는 `slots`와 `generic_position`에서 이동한다. |
| `cleanroom.oht_prop` | `oht` | 차체 `scale`, 레일과 차체 `colors`, 차체 표시등 `accent`, 운반 라벨 접두사 `label`. 레일 경로는 `oht_path`에서 편집한다. |
| 기존 자리를 쓰는 스테이션 | `existing` | 스테이션 `label`과 `spot`으로 표시와 이동을 지정한다. |

소파가 붙은 러그와 회의실 의자도 확인한다. 가구를 움직인 뒤에는 해당 `navigation.obstacles`와 출입 웨이포인트를 함께 옮긴다. 팹 조회 장비를 옮긴 경우 작업자 `spot`과 OHT의 마지막 경유점을 새 장비와 맞춘다.

## 좌표 확인

좌표는 미터 단위 `[x, y, z]`이며 바닥은 `y=0`이다. 방·벽·장애물의 `bounds`는 `[서쪽 x, 북쪽 z, 동쪽 x, 남쪽 z]`다. `yaw`는 Y축 회전 라디안이다.

1. 저장소 루트에서 `npm --prefix poc/web run dev -- --host 127.0.0.1 --port 8940 --strictPort`를 실행한다.
2. `http://127.0.0.1:8940/?debug=layout`을 연다. 2 m 격자, 구역 경계, 웨이포인트 그래프, 스테이션 ID와 이동 지점이 표시된다. 바닥을 가리키면 좌표가 나오고 웨이포인트에 포인터를 올리면 ID가 표시된다.
3. `manifest.json`에서 위치와 각도를 바꾸고 새로고침한다. 개발 화면의 설정 배너와 브라우저 콘솔에 잘못된 필드 경로가 표시된다. 새 통로 선분은 의자, 벽, 장비의 범위를 피해 연결하고 시뮬레이터로 이동을 확인한다.

[좌표 오버레이 화면](../../screenshots/debug-layout.png) · [도구 스테이션 추가 예제](ADD_A_TOOL.md)
