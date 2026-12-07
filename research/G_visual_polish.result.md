작업자를 **1.5배** 키우고, 머리 위에 작은 lot 태그와 연결선을 달았습니다. 발밑 링은 가동·대기·실패 상태를 표시합니다. 공정마다 기본 작업 자리 4개를 두고, 초과 lot은 도착 순서대로 빈자리에 들어갑니다. 모바일에서는 카메라 각도를 조정해 전체 라인이 한 화면에 보입니다.

7개 공정에 가동 동작과 상태등을 추가했습니다. 기존 GLB 노드를 움직이고, 필요한 노드가 없으면 기본 도형을 사용합니다. 동작 줄이기 설정에서는 장비와 작업자 애니메이션을 멈추고 상태등 색상을 유지합니다. 화면은 단일 렌더 루프에서 갱신합니다.

**매니페스트**에는 `characters.*.scale`, `labelHeight`, `layout.workSpots`, `queueOrigin`, `queueStep`, `beaconPosition`을 추가했습니다. `zones.*.workSpots`로 공정별 자리를 조정하고, `stations.*.motion`과 `beaconPosition`으로 장비별 동작과 상태등 위치를 지정할 수 있습니다. 이전 매니페스트도 Chromium에서 확인했습니다. [설정 안내](/home/yonghun/project/agent-office/poc/README.md#매니페스트) · [구현 기록](/home/yonghun/project/agent-office/poc/docs/specs/cleanroom-assets/visual-polish.md)

**검증**은 웹 테스트 7개, `tsc --noEmit`, Vite 빌드, 수집기·emitter 테스트 6개가 통과했습니다. 실시간 3-lot 실행에서 두 화면 크기로 캡처를 직접 확인했고, 라벨을 다시 배치한 356프레임에서 태그 누락이나 겹침이 없었습니다. 세 lot 모두 출하 후 주차했고 최종 검증 수율은 **3/5**였습니다.

- [기준 화면 `before.png`](/home/yonghun/project/agent-office/screenshots/before.png)
- [데스크톱 `polish.png` · 1440×970](/home/yonghun/project/agent-office/screenshots/polish.png)
- [모바일 `polish-mobile.png` · 390×844](/home/yonghun/project/agent-office/screenshots/polish-mobile.png)

**남은 사항**은 기존 Vite 500 kB 청크 경고와 기본 대기열의 길이입니다. 같은 공정의 네 번째 초과 lot부터는 바닥 경계를 벗어날 수 있습니다. 작업 환경의 `.git` 메타데이터가 비어 있어 Git 상태와 이력은 확인할 수 없었습니다.