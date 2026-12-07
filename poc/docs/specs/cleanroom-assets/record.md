# 클린룸 GLB 에셋

이 기록은 GLB 에셋 도입을 다룬다. 현재 장비 동작과 작업 자리 배치는 [공정 화면 개선 기록](visual-polish.md)에 있다.

## 요구사항과 구현 계획

7개 공정과 IDLE BAY에 출처가 확인된 CC0 모델을 적용한다. 캐릭터는 방진복으로 재색상화하고 대기, 보행, 작업, 성공 및 실패 동작을 연결한다. 부유 라벨, lot 경로, 장비 상태, 모델 누락 시 기본 도형을 유지한다.

- [x] 제작자 배포본의 라이선스와 버전을 확인하고 로컬 입력의 해시를 기록했다.
- [x] 구역마다 단일 GLB를 생성한다. 부품 배치와 팔레트, 클립 매핑은 오프라인에서 적용한다.
- [x] 매니페스트로 환경 GLB를 배치하고 기존 lot 상태를 캐릭터 믹서에 전달한다.
- [x] 서버와 시뮬레이터로 GLB 로딩, 기본 도형 대체, 작업·보행 클립, 출하 후 주차를 검증했다.

## 구현 결과

- [tools/assets](../../../tools/assets/)는 해시를 고정한 Kenney 4종, KayKit 2종, tevy 에어록 LOD2를 사용한다. 구역별 합성 GLB로 런타임 로더에 부품 조합 로직을 추가할 필요를 줄였다. GLB를 바닥 중앙에 맞추고 prune, dedup, Meshopt를 적용했다. 팔레트 아틀라스는 최대 512 px, 일반 텍스처는 최대 1024 px다.
- 7개 공정에는 Factory Kit와 Space Station Kit 부품을, IDLE BAY에는 Space Station Kit 콘솔과 의자를 배치했다. 바닥과 뒤쪽 벽은 Modular Space Kit, OHT 레일은 Space Kit 모노레일을 사용한다. tevy 에어록의 KTX2는 오프라인에서 PNG로 변환해 기존 로더로 읽고, 문 노드는 보존한다.
- KayKit Rogue_Hooded의 망토를 제거하고 의복 아틀라스를 오프화이트로 바꿨다. 리그에 `Idle_A`, `Walking_A`, `Working_A`, `Cheering`, `Hit_A`를 연결했다. `Hit_A`는 전용 당황 클립 대신 쓰는 짧은 실패 반응이다.
- FOUP, 웨이퍼, 와이어 본딩 헤드, 테스트 헤드·트레이, 출하 릴, OHT 호이스트는 단순화한 도형이다. 장비·에어록 문·OHT는 정적으로 배치했다. 출처와 수정 사항은 [THIRD_PARTY_ASSETS.md](../../../THIRD_PARTY_ASSETS.md)와 HUD 크레딧에 있다.

## 검증

- `npm --prefix web test` 3개, `npm --prefix web run typecheck`, `npm --prefix web run build`, 수집기 Python 테스트 6개가 통과했다. Vite의 기존 500 kB 청크 경고는 계속 표시된다.
- FastAPI 정적 빌드와 Chromium에서 GLB 11개 로딩 및 HUD 크레딧을 확인했다. 시뮬레이터 lot 3개가 출하됐고 최종 검증 수율은 3/5였다. Three.js에서 작업·보행 중 관절 값이 바뀌고, 출하·실패 동작이 한 번 재생된 후 대기로 돌아가는 것을 확인했다. Wire Bond를 404로 응답시켰을 때 기본 도형이 표시됐다. 대기와 출하가 같은 클립을 쓰는 구성에서도 lot이 IDLE BAY로 이동했고, 모션 줄이기 설정에서는 정지한 대기 자세를 확인했다.
- GLB 11개 총 **919,444 B (0.92 MB)**. 두 번 생성한 배포 파일과 크레딧의 SHA-256이 일치했다. Khronos Validator는 오류 0건을 보고했다. 원본 스킨 계층과 에어록 노멀 맵의 접선 생성에 관한 경고는 남아 있으며 Chromium 렌더링을 확인했다.
- 브라우저 캡처는 `/tmp/agent-office-browser/assets.png`에 저장했다.
