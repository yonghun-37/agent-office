# Agent Office 캐릭터 2차 조사

**추천은 Kenney Mini에 역할색을 입히는 방향이다.** 검정 정장의 Male D(07)는 기본 줌에서도 얼굴·옷·걷는 방향을 읽을 수 있다. 같은 팩의 Female A(04)는 목발을 유지한 채 실제로 후드와 마스크를 씌울 수 있었다. 두 모델 모두 원본에 앉기와 예·아니오 동작이 있다. **두 손으로 타이핑하는 모습이 가장 중요하다면 절차적 Capsule Analyst(10)**가 더 알맞다. 팔꿈치, 손목 높이, 의자와의 거리를 직접 맞출 수 있다.

2026-12-07 기준 7개 스타일 계열에서 18개 시안을 렌더했다. 후보 수에는 같은 팩의 서로 다른 완성 캐릭터와 자체 디자인 2종이 포함된다. 유료 4종은 별도 참고 목록이다. 도판 번호는 아래 비교표, 개별 PNG의 ID와 대응한다. [18종 한눈에 보기](overview.png) · [5인 팀 라인업](lineups.png) · [개별 원본 픽셀 PNG](renders/)

## 선택할 네 방향

추가 공수는 기존 Three.js 장면에 팀원 5명, 업무 상태, 방진복 전환을 적용하고 책상에서 손·발 접점을 다듬는 **3D/프런트 구현자 1명의 추정 인일**이다. 실측 일정은 아니다.

| 방향 | 현재 줌에서 얻는 것 | 남은 동작·방진복 작업 | 추정 |
|---|---|---|---:|
| **1. 치비 + 역할색**, B4를 기본형으로 B1 등 혼합 | 100% 줌에서 B4는 폭 약 45px. 12가지 머리·피부·옷 조합과 보조기구가 있고 7본으로 가볍다. B1·B4의 가운 안에도 본래 얼굴이 남는다. | 역할색을 넓은 상의 면과 배지에 적용. 목발 폭은 약 59px여서 책상 간섭 확인. 타이핑은 7본 양팔의 간략한 루프, 대화는 고개와 한 팔 동작을 추가. 나머지 머리·소매 피팅 필요. | 3–5인일 |
| **2. 블록형 업무팀**, C1 | 18가지 외형, 넓은 사각 몸판, 앉기·조작·예/아니오. 1인분 연구 GLB는 meshopt 59,152 B. 기존 Kenney 기계와 시각 언어가 가깝다. | 얼굴 UV를 노출하는 사각 후드와 장갑 텍스처 제작. 기본 팔은 한 덩어리여서 손목 타건보다 팔 전체의 단말 조작이 자연스럽다. 대화·실패 제스처 추가. | 2–4인일 |
| **3. 사람 비례 + 동작 라이브러리**, A1 | 무료 UAL에서 앉고 일어서기, 앉은 대화, 긍정·부정을 직접 확인했다. 작업 과정 설명이 많거나 확대할 때 몸짓의 차이가 크다. | 100%에서 인물 폭이 약 17px. 상의에 넓은 역할색 필요. 5인 사무복·머리·가운 피팅, 타건과 의자 높이 보정. 전체 조립본 35.2 MB에서 사용할 클립과 텍스처만 골라야 한다. | 5–8인일 |
| **4. 절차적 미니멀**, D1·D2 | 같은 관절과 역할색으로 사복·방진복·업무 손동작을 맞출 수 있다. D1은 사람 얼굴, D2는 화면형 얼굴로 구분된다. 외부 모델이나 텍스처 다운로드가 필요 없다. | 5인 외형 차이와 보행의 무게감은 직접 연출해야 한다. 상태 전환 블렌딩, 손과 키보드 접점, 실패 동작의 의미를 다듬는다. D2를 팀원으로 쓸지는 사람과 봇을 어떻게 구분할지에 달려 있다. | 2–4인일 |

## 후보 번호와 도판

| 계열 | 도판 번호 · 개별 파일 ID | 판독 결과 |
|---|---|---|
| [A 사람 비례](family-A.png) | 01 A1 Universal Base + UAL · 02 A2 Modular Casual · 03 A3 Cesium Man | 앉은 대화는 A1이 가장 풍부하다. 원거리에서 소매·상의 색이 작게 보인다. |
| [B 치비·툰](family-B.png) | 04 B1 Mini Female A · 05 B2 KayKit Rogue · 06 B3 Gobkit Office Lady · 07 B4 Mini Male D | B2는 의자 동작, B3는 전화기와 사원증, B1·B4는 큰 머리와 역할색으로 읽힌다. |
| [C 블록·복셀](family-C.png) | 08 C1 Blocky Executive Q · 09 C2 Metro Minis Suit | C1은 기본 동작과 의상군, C2는 실제 같은 팩의 Hazmat 교체가 강점이다. C2 방호복에서 같은 얼굴은 확인되지 않는다. |
| [D 절차적 미니멀](family-D.png) | 10 D1 Capsule Analyst · 11 D2 Terminal Bot | 역할색 면적과 작업 동작을 설계할 수 있다. 확대했을 때 얼굴·손 디테일은 단순하다. |
| [E 애니·VRM](family-E.png) | 12 E1 Shibu · 13 E2 Vita | 표정과 눈매는 확대용이다. 원본 신체 클립은 0개이며 방진복에서는 두 인물의 차이가 작아진다. |
| [F 작업복·보호복](family-F.png) | 14 F1 Rae · 15 F2 Space Kit Astronaut A · 16 F3 Yellow Hazmat Suit | F3은 장갑·부츠·후드가 자연스럽다. F1은 얼굴을 확인할 수 있고 F2는 가볍다. 세 모델 모두 사무복 제작이 추가된다. |
| [S 2D 빌보드](family-S.png) | 17 S1 Toon Characters · 18 S2 16×16 Industrial | S1에는 실제 대화·환호 프레임이 있다. S2의 단색 실루엣은 잘 보이지만 다섯 사람의 외형을 전달하기 어렵다. |

계열 도판은 왼쪽부터 대기, 보행, 가장 적절한 업무·제스처, 동일인 방진복 연구, 100% 줌 순서다. **Study / authored / proxy**는 연구자가 만든 동작을 뜻한다. 원본에 포함된 업무 동작도 구분했다. 예를 들어 B1·B2는 앉은 상태, A1은 앉은 대화, A2·B4·C1은 손을 뻗는 상호작용이다. D·E만 실제 양손 타이핑 시안을 보여 준다.

라인업은 현행 팀의 **리더(파랑) → 데이터 스튜어드(녹색) → SQL(청회색) → 문서 리서처(갈색) → 구조 분석가(보라)** 순서다. B와 C는 같은 팩 안에서 다섯 외형을 골랐다. 나머지는 각 계열의 비교 후보를 순서대로 반복했다. 연구용 몸통 색띠·ID 표식·발밑 링을 추가했다. 파랑과 청회색을 구별해야 하는 두 역할에서 링만 보이는 경우에는 근거리 배지나 제품의 역할 라벨이 필요하다.

## 기본 줌과 검증 범위

- 기준 화면은 1440×970인 제품 캡처의 100% 줌이다. 참조 화면에서 지도 영역 폭을 약 976 CSS px로 잡았다. 현재 제품의 직교 시선 `normalize(0.29, 0.97, 1.16)`, 월드 경계 `(-22.4, -0.64, -9.4)…(14.3, 4.85, 10.23)`, `fitCamera`의 여백 계수 2.28을 사용했다. 이 비율에서는 가로가 배율을 결정한다. 축소된 전체 층을 다시 리사이즈하지 않고, 중앙 256×144px만 같은 픽셀 밀도로 렌더했다. 바닥과 책상은 인물 가독성 비교를 위한 간략 재구성이다. [기준 스크린샷](../../../screenshots/ui-4-verdict.png) · [카메라](../../../poc/web/src/camera.ts) · [프레이밍](../../../poc/web/src/camera-math.ts)
- 현재 operator의 로컬 대기 높이 실측 1.5372 × 매니페스트 스케일 1.42 ≈ 2.183 월드 단위를 공통 기준으로 삼았다. 기본 줌에서 같은 눈금의 기존 캐릭터는 약 44px이고, 후보별 대기 실루엣의 투영 높이는 약 36–51px였다. 기기와 화면 폭이 바뀌면 제품의 자동 맞춤 배율도 달라진다. 깊게 앞으로 나온 손·목발은 높은 시점에서 외곽을 더 크게 만든다. 이 수치는 투영된 버텍스 범위이며 그림자와 링은 제외한다. 확대 컷은 단일 세로 시야 3.03, 같은 조명과 시선에서 렌더했다. [장면·조명](../../../poc/web/src/scene.ts) · [제품 모델 로더](../../../poc/web/src/models.ts) · [기존 자산 출처](../../../poc/THIRD_PARTY_ASSETS.md)
- Three.js 0.179.1과 headless Chromium WebGL을 사용했다. 반구광 `#ffffff / #889294` 강도 1.85, 방향광 `#fff3e5` 강도 2.0·위치 `(-14, 23, 12)`를 맞췄다. 제품의 정적 그림자와 달리 비교 컷에서는 인물의 접지와 방향이 보이도록 그림자도 계산했다. 3D GLB는 `SkeletonUtils.clone`으로 전체 계층을 복제하고 각 복제본의 믹서에 파일 내 정확한 이름의 클립을 연결했다. 모든 스킨의 변형된 버텍스를 월드 좌표로 읽어 **대기 포즈에서 한 번 잡은 기준 키**를 보행·착석에도 유지했다. 별도 의상 파일은 대응 모델 단위로 피팅했다. 직교 카메라 설정을 바꿀 때마다 투영행렬을 갱신하고 캡처된 포즈를 확인했다. [라운드 1 확대판](../contact-sheet-closeup.png)
- 방진복 컷은 제작 방식을 함께 읽어야 한다. B1·B4·A1·E1·E2는 본을 공유하는 의복 또는 몸판을 새로 제작했다. A2·A3·B2·B3·C1은 원래 의상 위에 머리에 연결된 개방형 후드·마스크를 피팅한 초기 목업이다. D1·D2는 관절을 공유하는 별도 복장 상태다. F1·F2는 원래 작업복의 머리 관절에 보호창과 마스크를 맞췄다. C2는 같은 팩의 방호복 메시를 바꾸고, F3은 원래 갖춘 보호복에 색만 바꾼 대조군이다. S1·S2는 대기 프레임 한 장만 보호복으로 다시 그렸다. 모든 후보에서 장갑 밀폐, 소품 가림, 전 동작의 관통 여부를 검수한 생산용 의상은 미검증이다.
- 결과물은 후보마다 PNG 5장, 계열마다 5인 팀 PNG 1장, D 계열 추가 제스처 6장이다. 시트는 개별 PNG로 구성했다. 제품 코드·매니페스트·기존 서버에는 적용하지 않았다. 실제 단말의 FPS, VRM 물리, 최종 번들 전송 시간은 미검증이다. 원본과 조사 스크립트는 Git 제외 대상이며 저장 대상은 이 보고서와 작은 PNG뿐이다.

## 계열별 후보 상세

### A · 사람 비례의 로우폴리

A1은 앉아 대화하는 프레임과 동일인 가운을 함께 검토할 수 있는 후보이다. A2는 사무복이 이미 있고 다섯 명의 외형을 만드는 비용이 낮다. A3에서 원거리에도 남는 특징은 얼굴보다 실루엣과 색이며, 이 샘플의 무늬에는 상표 조건이 붙는다.

| ID · 후보 / 제작자 | 권리 · 형식 · 휴머노이드 구조 | 원본 동작과 이번 업무 컷 | 다양성 · 동일인 방진복 · 현재 씬 | 원본 → Meshopt (바이트) |
|---|---|---|---|---:|
| A1 Universal Base Characters + UAL 1·2 Standard / Quaternius | 세 패키지 모두 CC0 1.0 Universal. glTF+BIN+PNG 베이스와 GLB 모션을 조립한 GLB. 스킨 1, 65본, `pelvis/spine_01/Head/upperarm_l/hand_l` 등. | 무료 라이브러리 각 43클립. 실제 같은 리그의 대기·걷기·앉기·앉아서/서서 대화·도구 작업·긍정·부정 지원. 업무 컷은 `Sitting_Talking_Loop`이다. 키보드 타건·명시적 환호/슬픔 없음. | 확인한 무료 glTF는 Superhero 남녀 2체와 헤어 6종(수염 포함), 눈썹 2종. 전체판 광고의 6체/헤어 20종과 구분. 이 시안의 셔츠·바지와 머리 모양은 연구용 제작. 방진복은 같은 스킨 가중치에 여유분을 준 몸판·장갑·부츠와 Head 가중치 후드·고글·마스크. 외관은 차분하나 작은 얼굴과 근육질 체형은 캐주얼한 설비에서 눈에 덜 띈다. 후드 목 여밈, 체형별 피팅, 의자 손 위치 보정 필요. | 조립본 35,190,592 → 17,142,856. 렌더용 9클립·512px 2,140,400 → 1,700,472. 같은 구성의 256px 시험 837,104 B |
| A2 Ultimate Modular Women · Female Casual / Quaternius | CC0 1.0 Universal. GLB, 스킨 1, 62본, `Root/Hips/Torso/Head/UpperArm.L` 등. | 원본 24클립. `Idle/Walk/Interact/Wave`. 업무 컷은 한 손을 내미는 Interact. 앉기·타건·지속 대화·환호/긍정·부정/슬픔 없음. | 여성 팩 10명/4분할, 남성 팩과 조합 가능. 밝은 티셔츠·갈색 바지는 책상 근처에서 자연스럽다. 동일인 가운의 헤어 가림, 긴팔·장갑, 체형별 웨이트는 별도 제작. 공통 후드 목업 단계. | 1,668,252 → 470,912 |
| A3 Cesium Man / Cesium | CC Attribution 4.0 International, Cesium 로고 별도. GLB, 스킨 1, 19본, `Skeleton_torso_joint_1/Skeleton_neck_joint_2/leg_joint_R_1` 등. | 원본 무명 걷기 1개. 렌더에서 이름 부여. 대기 `OfficeIdle`, 양팔 콘솔 동작 `InspectConsole`은 이번 제작. 앉기·대화·감정 없음. | 한 체형·한 텍스처, 피부·머리·사무복 없음. 가늘고 매끈한 머리라 후드 피팅은 쉽다. 녹청색 로고가 디자인을 지배해 브랜딩된 팀원에는 낮은 우선순위. | 438,044 → 207,768. 연구 클립 포함 442,236 → 210,344 |

A1의 무료 버전은 두 라이브러리 파일에서 직접 열어 이름과 트랙을 확인했다. 제작자가 홍보하는 120+/130+는 전체 키트 수이다. UBC 단독 모델에 모션이 들어 있다는 뜻도 아니다. 남성 조립본은 무료 UBC와 양 라이브러리를 합친 미러의 `test/human_male.glb`를 사용했다. 해당 저장소의 세 패키지별 라이선스 텍스트도 각각 CC0 1.0을 명시한다. A2는 라운드 1 GLB와 미러 커밋의 SHA-256이 일치한다. 원 제작자 배포본과 미러 간 바이트 일치는 미검증이다. [UBC 제작자](https://quaternius.com/packs/universalbasecharacters.html) · [UAL 1](https://quaternius.com/packs/universalanimationlibrary.html) · [UAL 2](https://quaternius.com/packs/universalanimationlibrary2.html) · [UBC·UAL 실제 배포 트리 및 Standard 라이선스 텍스트](https://github.com/NafisRayan/Animate-Rigged-Humanoid-No-Blender/tree/5821923af517ac5fdc82505faa92a0d575fc1b1a) · [A2 제작자](https://quaternius.com/packs/ultimatemodularwomen.html) · [A2 실제 GLB](https://github.com/LuanDucate/Ducz.CharacterCreator/blob/fcd215b58eec5c9ed97d0ba5f696d0e7dc085e08/public/models/Female/Casual.glb)

A3 이미지 및 모델 크레딧은 **Cesium Man, © 2017 Cesium, CC BY 4.0**이다. 이번 작업에서 대기·콘솔 제스처, 역할색 표시와 의상 연구 목업을 추가했다. 모델 파일의 복제·개작·웹 배포는 출처·라이선스·변경 표시를 조건으로 허용된다. **Cesium 로고 © 2015 Cesium**은 별도 상표 가이드라인을 따르며, 제품 팀의 독립 마크로 사용할 권리는 주어지지 않는다. [원 모델 및 크레딧](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CesiumMan) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [동봉 상표 조건](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/main/LICENSES/LicenseRef-LegalMark-Cesium.txt)

### B · 치비와 큰 머리 툰

동작을 보여 줄 캐릭터로는 정장을 입은 **B4**가 가장 단순하다. 목발을 짚는 **B1**은 같은 팩의 접근성 표현과 동일인 방진복 전환을 평가하는 후보이다. 두 모델 모두 고개나 팔 전체가 움직이지만 팔꿈치·손가락 관절이 없어 타자 치는 손을 정밀하게 구현하기 어렵다. **B2**는 팔꿈치와 의자에 앉고 일어서는 동작을 갖췄고, **B3**는 사원증·휴대전화·테이크아웃 컵으로 업무 맥락을 보여 준다.

| ID · 후보 / 출처 | 실제 포맷·리그 / 다양성 | 원본 → 비교용 단일 GLB → meshopt (B) | 업무 동작·동일인 방진복·장면 적합성 |
|---|---|---:|---|
| B1 Mini Characters 1 · Female A / Kenney, CC0 1.0 Universal | GLB+외부 PNG, FBX/OBJ도 제공. 몸·머리 스킨 2개가 같은 7개 관절 사용. 여성형·남성형 각 6개, 머리·피부·옷·보조기구가 다른 완성 모델 12개 | 273,448 + 8,706 → 243,476 → 78,444 | 원본 `idle/walk/sit`, 예·아니오·한 손 조작. 목발은 캐릭터에 포함된다. 시안에는 같은 얼굴·목발을 유지하고 머리 본에 열린 후드와 주름 마스크, 몸통·상완·다리에 가운·덧소매·덧신을 제작했다. 실사용에는 목발 손잡이와 장갑의 접점 보정이 필요하다. 둥근 머리와 보조기구는 멀리서도 읽힌다. [제작자 팩](https://kenney.nl/assets/mini-characters) · [ZIP과 제작자 라이선스](https://opengameart.org/content/mini-character-1) |
| B2 Adventurers 1.0 · Rogue / Kay Lousberg, CC0 1.0 Universal | 자체 텍스처 GLB, FBX도 제공. 41관절 `Rig`, `hips/spine/chest/head/upperarm.l/lowerarm.l/wrist.l/hand.l`. 기본판 캐릭터 5개, 후드 착용/미착용 로그 포함. 무료 파일의 인물별 피부·옷은 고정 | 3,616,284 → 3,236,704 → 1,808,532 | 원본 `Idle/Walking_A/Sit_Chair_Idle`, 의자에 앉고 일어서기, `Interact/Use_Item/Cheer`. 대화·고개 저음·슬픔·타이핑 전용 클립 없음. 무기 5개와 망토 메시를 제거해 캡처했다. 허리띠·가죽 부츠가 남아 있어 사무복과 후드 일체형 덧옷 제작 난이도 중~상. 녹색 튜닉은 작은 인물에도 읽힌다. [제작자와 무료판 범위](https://kaylousberg.itch.io/kaykit-adventurers) · [이번에 검사한 1.0 원본과 LICENSE](https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0) |
| B3 Free Character Pack Vol.1 · Office Lady / Gobkit (Alsomind Tech), CC0 1.0 Universal | GLB, 텍스처 내장, 스킨 1개·13관절. `ahn3vx/fajheg/kgt65p/ekp3jr/ape5q7` 등 비표준 이름으로 자동 휴머노이드 매핑 곤란. 원본 팩 8명에 사무직·점장·계산원·배송원 등이 있고 이 GLB에는 사원증과 안경을 쓴 1명이 들어 있다 | 444,100 → 450,740 → 165,856 | 원본 `Idle/Walk` 포함, 사무 동작·대화·환호 없음. 연구용 `StudyPhoneCheck`는 원본 Idle의 팔·머리 트랙을 조절하여 휴대전화 화면을 확인하도록 제작했다. 컵·휴대전화·머리 장식이 통합 메시에 있어 방진복 대응 난이도 상. 사원증은 확대했을 때 보이며 기본 배율에서는 머리와 소품 실루엣으로 구분한다. [제작자·조건](https://gobkit.itch.io/gobkit-free-character-pack-vol-1) · [직접 배포 원본](https://gobkit.com/freebies/human001/OfficeLady.glb) |
| B4 Mini Characters 1 · Male D / Kenney, CC0 1.0 Universal | B1과 동일한 7관절·2스킨, 원본의 다른 완성 모델. 주황색 머리와 검정 정장을 착용하고 양손이 비어 있다 | 245,184 + 8,706 → 215,508 → 74,416 | `walk` 0.17초에 팔과 발을 엇갈리는 프레임 확인, 업무 후보 `interact-right`. B1의 본 부착 후드·가운을 공유하고 주황 머리의 재질을 별도로 숨겼다. 눈매와 밝은 피부는 그대로 노출되며, 장갑을 청록색으로 제작했다. B1과 같은 체형에 다른 복장이 원거리에서 어떻게 보이는지 대조 가능. [제작자 팩](https://kenney.nl/assets/mini-characters) |

**Kenney Mini 포즈 검증.** 라운드 1의 `new OrthographicCamera()`는 기본 좌우·상하 범위가 모두 ±1이다. 뷰어가 이후 가까운 뷰 3.4m와 넓은 뷰 20m를 대입한 뒤 `updateProjectionMatrix()`를 호출하지 않아 두 설정 모두 실제 투영에는 반영되지 않았다. 320×220 캔버스에서 폭이 높이에 비해 약 1.45배 늘어났다. 원본의 큰 머리, Female A의 양 목발은 제작자 프리뷰에도 있다. 두 스킨의 7개 본과 역바인드 행렬이 대응하고, 같은 모델 복제본에서 0.29초의 왼팔 쿼터니언은 idle `(0,0,.27,-.96)`, walk `(.04,-.12,.34,-.93)`, sit `(0,0,.38,-.92)`로 달랐다. 원본 리그를 유지하고 포즈에 따라 변형된 버텍스로 높이를 계산했다. 스킨 두 개를 별개 캐릭터처럼 복제하거나 다른 리그로 리타게팅할 필요는 없다.

### C · 블록형과 복셀

**C1**은 18가지 정장·캐주얼·작업복·로봇 등의 스킨과 한 손 조작, 예·아니오 동작이 이미 있어 가장 짧은 도입 경로다. **C2**는 작은 큐브가 만드는 머리·수트·방호복의 윤곽이 또렷하다. 손가락과 표정 움직임이 필요하면 별도 제작이 필요하다.

| ID · 후보 / 출처 | 실제 포맷·리그 / 다양성 | 원본 → 비교용 단일 GLB → meshopt (B) | 업무 동작·동일인 방진복·장면 적합성 |
|---|---|---:|---|
| C1 Blocky Characters 2.0 · Character Q / Kenney, CC0 1.0 Universal | GLB+외부 PNG, FBX/OBJ도 제공. `root/torso/head/arm-left/arm-right/leg-left/leg-right` 노드가 6개의 단단한 부품을 움직임. 스킨 가중치·팔꿈치 없음. 완성 GLB 및 텍스처 18종. 검정 정장의 Q를 렌더 | 113,596 + 16,102 → 104,784 → 59,152 | `idle/walk/sit/interact-right/emote-yes/emote-no`. 한 손을 뻗는 동작을 작업으로 사용. 통화·타이핑 전용 동작 없음. 블록 머리의 UV 얼굴을 유지하고 후드·직사각형 창·청정복 텍스처를 교체하기 쉬움. 동일한 제작자의 설비와 각진 실루엣이 잘 맞고 그룹별 색면이 넓다. [제작자 팩](https://kenney.nl/assets/blocky-characters) · [2.0 ZIP과 CC0](https://opengameart.org/content/3d-rigged-characters) |
| C2 Mini Mike’s Metro Minis · Suit 1 / Mike Judge, CC BY 4.0 International | 원본 `.vox`·Collada·FBX, 원본 리그와 클립 없음. 정장 4종, 작업자 3종, 과학자, Hazmat 2종 등 약 100개 캐릭터. 1개 VOX는 완성형 1명 | 2,224 VOX → 67,452 → 23,644. 별도 Hazmat 1은 2,344 VOX → 70,688 → 23,844 | 노출면을 메시로 바꾸고 머리·몸통·양팔·양다리 피벗 및 연구용 `StudyIdle/StudyWalk/StudyTerminal`을 제작했다. 원본에 실제 사무 동작·제스처 없음. 같은 팩의 노란 방호복·창·장갑을 같은 피벗 구조로 교체한 대표 예시. 동일 얼굴이 확인되는 짝은 아니므로 실제 방진복에는 얼굴 창·배지와 일관된 ID가 필요하다. 광택 없는 복셀 모서리가 로우폴리 산업 장비와 잘 구분된다. [제작자 저장소](https://github.com/mikelovesrobots/mmmm) · [CC BY 4.0](https://github.com/mikelovesrobots/mmmm/blob/master/LICENSE) |

B1·B4의 일곱 관절 이름은 `root/torso/head/arm-left/arm-right/leg-left/leg-right`다. B·C의 크기는 선택한 캐릭터 1명 기준이다. Kenney GLB에는 PNG가 외부 참조로 들어 있어 원본 열에 각각 표기했다. 중간 GLB는 외부 PNG를 내장하고 보고된 소품 제거·연구용 동작을 반영했다. meshopt는 glTF Transform 4.2.1 `meshopt(level=high, quantizePosition=15)`로 중간 GLB의 전체 클립을 보존해 실측했다. C2는 복셀과 삼각형 표현이 달라 GLB 변환 후 크기가 증가한다. Kenney 두 팩과 KayKit은 배포 ZIP/저장소의 LICENSE에서 CC0 1.0 링크와 상업 이용 허용을 확인했고 Gobkit은 원본 GLB 안의 CC0 1.0 명시와 제작자 페이지를 확인했다. C2의 크레딧에는 “Mini Mike’s Metro Minis — Mike Judge”, 원본 URL, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 링크와 복셀→GLB·피벗·동작·방호복 전환 변경 사항을 표시한다.

### D · 절차적 미니멀

두 캐릭터는 Agent Office 연구용 자체 Three.js 디자인이다. 별도 외부 모델 URL이나 배포 라이선스 지정은 없다. 현행 제품의 캡슐 대체 모델과는 다른 실루엣·관절·복장을 제작했다.

| ID · 캐릭터 | 형식 · 구조와 다양성 | 업무·감정 · 동일인 방진복 · 적합성 | 크기 |
|---|---|---|---:|
| D1 Capsule Analyst | 구형 머리와 캡슐형 상체, 분리한 머리·골반·몸통·어깨·팔꿈치·넓적다리·무릎의 Three.js 피벗. 피부 5색, 머리 매듭, 역할색 상의와 가슴표. 손가락·얼굴 모프 없음 | 숨쉬기, 교대 보행, 앉아서 양손 타이핑, 설명할 때 한 팔 들기, 양팔 환호, 고개 젓기를 시간 함수로 제작. 같은 눈·피부가 후드 창으로 보이고 보호 마스크, 장갑, 부츠와 색띠로 갈아입는다. 역할색이 넓고 설비의 단순한 면과 잘 맞는다. | 정지 GLB 295,392 → meshopt 22,716 B |
| D2 Terminal Bot | 둥근 모서리의 모니터형 머리와 안테나, 작은 몸통, D1의 관절 배열. 화면형 눈 한 쌍과 역할색 케이스. 피부·헤어 대신 케이스와 흉부 띠를 변형 | D1과 같은 6개 상태. 방진 상태에서 안테나를 숨기고 이음매를 덮은 흰 케이스, 측면 필터, 커프와 부츠를 추가한다. 화면 눈이 남아 같은 봇으로 읽힌다. 많은 장비 사이에서는 사람보다 작은 단말처럼 보일 수 있다. | 정지 GLB 331,596 → meshopt 25,164 B |

별도 애니메이션 파일은 없다. 메시와 동작을 함께 만드는 공유 모듈은 4,134 B이며 Three.js와 기존 애드온 런타임을 제외한 소스 크기다. 표의 GLB는 독립 비교를 위해 **대기 프레임 한 장면만** 내보낸 값이다. 압축에는 gltfpack의 `-cc -ce ext -kn -km`을 사용했다. 명시적인 슬픔과 말소리 립싱크는 구현하지 않았다. [설명 제스처](renders/d1-talk.png) · [환호](renders/d1-cheer.png) · [고개 젓기](renders/d2-no.png)

### E · 애니메이션풍 VRM

두 모델은 pixiv의 **구 β 버전**이다. 각 모델의 공식 페이지가 CC0 1.0을 명시한다. 실제 VRM 0.x 파일의 `VRM.meta.licenseName`은 `Other`이고, 연결된 Hub 조건은 기업 영리 이용·변경·재배포 허용 및 크레딧 불필요를 표시한다. 원본 제공 가능한 두 경로가 일치한다. 현재 AvatarSample_A/B/C 및 VRoidPreset_A–Z는 별도 약관이다. 원본·VRM의 유상 재배포, CC0 재지정, 캐릭터 생성 서비스 전용 등의 제한이 있어 구 β 모델의 조건을 적용하면 안 된다. [공식 분류](https://vroid.pixiv.help/hc/en-us/articles/4402614652569) · [현대 프리셋 약관](https://vroid.pixiv.help/hc/en-us/articles/4402394424089) · [구 파일 배포처 및 버전 대조](https://opengameart.org/content/vroid-studio-cc0-models)

| ID · 모델 / 저작자 | 라이선스 · 형식 | 원본 → meshopt → 캡처용 GLB (바이트) | 같은 인물의 의상·업무 적합성 |
|---|---|---:|---|
| E1 β Ver AvatarSample_1 / Shibu · pixiv VRoid Project | CC0 1.0 Universal · VRM 0.x, 원본 파일 AvatarSample_D.vrm | 16,851,352 → 13,144,340 → 657,128 | 단발·핀·교복으로 원거리 실루엣이 비교적 단정. 피부/체형/착장은 파일 안에서 각각 고정. 다른 공식 Darkness판이 있지만 별도 인물로 집계하지 않았다. 본 연구에서 얼굴을 보존한 방진복을 제작했다. [공식 모델·CC0](https://vroid.pixiv.help/hc/en-us/articles/360012381793) |
| E2 β Ver AvatarSample_3 / Vita · pixiv VRoid Project | CC0 1.0 Universal · VRM 0.x, 원본 파일 AvatarSample_F.vrm | 14,198,800 → 10,870,616 → 641,912 | 은발·사이버 귀·서로 다른 눈색의 무대 의상. 원본은 단일 인물·의상이며, 일상복은 새로 필요하다. 귀와 머리가 가려지는 방진복에서는 눈만으로 신원을 읽기 어려워 역할색 면적이 중요하다. [공식 모델·CC0](https://vroid.pixiv.help/hc/en-us/articles/360014900113) |

**동작과 골격.** 두 파일 모두 humanoid 매핑 54개, Face·Body·Hair 스킨 3개다. 본 이름은 `J_Bip_C_Hips`, `J_Bip_C_Spine`, `J_Bip_C_Head`, `J_Bip_L_UpperArm`, `J_Bip_R_LowerLeg` 식이다. 원본 신체 애니메이션 목록은 빈 배열이다. 제공되는 표정 그룹은 Neutral, A, I, U, E, O, Blink, Blink_L, Blink_R, Angry, Fun, Joy, Sorrow, Surprised, Extra이다. 모음·기쁨·슬픔은 얼굴 모프이며 몸의 대화·환호·거절 클립과 구분해야 한다. 확대 도판의 대기·보행·착석 타이핑은 본 매핑으로 직접 만든 1초짜리 세 루프다. 작업 프레임에서 약 0.34m 낮춘 골반, 굽힌 무릎, 실제 키보드 위치에 맞춘 양손을 볼 수 있다. 의자와 키보드도 연구용 제작물이다. 입력 상태 API에 연결할 말하기/제스처·yes/cheer·no/sad 전신 동작과 앉기 전환은 추가 작업이다.

**방진복과 비용.** 동일한 얼굴·휴머노이드 본을 남기고 일상복과 머리 메쉬를 숨긴 별도 시안에 눈 주변을 연 후드, 입 마스크, 긴 몸통, 소매, 장갑, 바지, 부츠를 붙였다. 원본 스킨을 흰색으로 바꾸지 않았다. 각 동작에서 팔꿈치·무릎·목의 틈과 피부 노출을 정리하고 체형별 웨이트를 다듬는 작업이 남는다. 1인 3D 작업 기준, 두 모델을 제품용 사무복·방진복과 공통 동작으로 다듬는 데 4–8인일로 추정한다. 얼굴 표정이 크게 보이는 별도 화면에 어울리고, 현재 기본 줌에서는 헤어·눈의 묘사를 살리기 어렵다. E2 캡처는 원래의 은발이 밝은 바닥과 분리되도록 머리 재질에 은청색을 약간 곱했다.

**성능 측정 범위.** 원본 E1은 34,395 삼각형·65 프리미티브, E2는 27,002·82다. 위 두 번째 크기는 gltfpack 1.3 `-cc -ce ext -kn -km -ke`로 **텍스처 재인코딩 없이** 만든 일반 GLB다. 이 변환은 전용 VRM 메타데이터를 유지하는 배포 VRM이 아니다. 세 번째 크기는 자체 클립 3개와 최대 512px WebP를 쓴 GLB이고, 삼각형을 줄이지 않았다. 인물 프리미티브 수는 각각 17·16이고 연구용 의자·키보드가 132삼각형·11프리미티브를 추가한다. E1 5명이라면 인물만 171,975개 삼각형·85개 프리미티브, E2 5명은 135,010개·80개다. 이는 FPS 측정값이 아니며 중복 파일 다운로드를 뜻하지 않는다. Three.js glTF의 unlit 대체 재질로 캡처했고 VRM MToon·스프링 헤어 물리는 재현하지 않았다.

### F · 작업복과 보호복

F1은 열린 얼굴을 통해 같은 인물을 알아보기 쉬운 캐릭터형, F2는 현재 산업 설비와 같은 Kenney 계열의 저비용형, F3은 실제 후드·장갑·부츠의 실루엣을 살린 보호복형이다. 우주복과 화학 보호복에는 반도체 클린룸 복장의 고증이 추가로 필요하다.

| ID · 후보 / 제작자 | 권리 · 형식 · 리그 | 포함 동작과 업무 컷 | 다양성 · 동일인 방진복 · 현재 씬 | 원본 → Meshopt (바이트) |
|---|---|---|---|---:|
| F1 Ultimate Space Kit · Astronaut Rae the Red Panda / Quaternius | 팩 페이지 CC0 1.0 Universal. 자체 포함 glTF를 GLB로 변환. 스킨 1, 43본, `Root/Hips/Torso/Head/UpperArm.L/Foot.R`. | 원본 18개, Idle·Walk·Wave·Yes·No. 양팔로 콘솔을 조작하는 `InspectConsole`은 신규 연구 클립. 앉기·타건·지속 대화·환호/슬픔 없음. | 우주인 4종(벌·플라밍고·개구리·레서판다). 몸 전체 우주복과 장갑을 유지하고, 총 소품을 숨겼다. 동일 Head에 두건·패킹·투명 보호창·마스크를 추가해 얼굴로 동일 개체를 식별하도록 했다. 큰 손과 동물 머리는 원거리 표식으로 좋지만 사무실의 사실감은 낮다. 제품에는 우주복 연결부 정리와 전용 사무복이 필요. | 1,778,957 → 267,924. 콘솔 동작 및 소품 제거본 577,832 → 262,204 |
| F2 Space Kit 2.0 · Astronaut A / Kenney | 원본 ZIP License.txt CC0 1.0 Universal. GLB, 스킨 없음. `armLeft/armRight/body/head/legLeft/legRight` 6개 피벗 부품, 296 삼각형. | 원본 0. 대기·제자리 걷기·콘솔 동작 3개 모두 이번 제작. 팔꿈치·손가락 관절, 앉기·대화·감정 없음. | A/B 두 모델, 낮은 금속도로 패널 색이 보이게 했다. 원래 머리 피벗에 후드·투명창·마스크를 붙인 가운 시안. 동일 몸과 걸음 유지가 쉬우나 독립적인 사무복, 5인 체형과 표정은 추가 작업. 설비와 재질/각진 실루엣이 자연스럽다. | 27,912 → 13,344. 연구 3클립 34,860 → 18,112 |
| F3 Yellow Hazmat Suit / Mint | 모델 자체 CC0 1.0 Universal. GLB, 원본 스킨·본·클립 0, 19,234 삼각형, 텍스처 3장. 연구용 15본 `Hips/Spine/Head/UpperArmL/ForearmL/HandL/ThighL/ShinL/FootL` 등. | 원본 0. `OfficeIdle/WalkCycle/InspectConsole` 전부 연구용 자동 웨이트 리그의 신규 클립. 손가락·앉기·대화·감정 없음. | 모델 한 벌. 원래 형상의 보호창·후드·장갑·장화·봉제선 유지. 가운 컷은 같은 스킨·자세에 노란 직물만 회백색으로 조정했다. 팹에서는 보호복으로 읽히지만 일상복과 얼굴이 없어 팀원을 식별하려면 새 바디·역할 패치가 필요. 팔과 몸통 경계 수작업 웨이트, 생산용 팔꿈치·무릎 교정과 실제 방진복 디테일 검수 필요. | 1,160,192 → 662,972. 연구 리그·3클립 1,416,960 → 697,504 |

F1은 제작자 배포 폴더에서 정확한 모형명 4개를 확인했다. 원본 파일 요청의 Drive 다운로드 할당량 제한 때문에 실제 캡처는 파일명을 명시한 미러의 glTF를 사용했다. F2는 저장소에 이미 있는 Space Kit 2.0 ZIP에서 해당 GLB 및 License.txt를 읽었다. 원래 glTF는 부모가 있는 노드를 장면 루트로도 지정하여 gltfpack이 거부한다. 화면이 동일한 항등 부모를 루트로 수정한 사본에서 압축했다. F3은 제작자 페이지의 CC0 표기, 제작자 이름, 원 제작자의 상업 사용·수정·재배포 허용 문구를 확인하고 해당 페이지에 연결된 GLB를 측정했다. 세 후보의 CC0 파일은 별도 크레딧 없이 원본 모델을 웹 번들에 포함할 수 있다. Poly Molly의 흰 가운 Lab Technician은 `Sit Desk`까지 제시하지만 Free License v1.2 §3은 추출·재사용 가능한 독립 파일 배포를 제한한다. 직접 GLB URL로 배포하는 제품의 허용 범위가 미검증이므로 제외했다. [F1 제작자](https://quaternius.com/packs/ultimatespacekit.html) · [F1 공식 모델 목록](https://drive.google.com/drive/folders/1JDKZ5R1EI2Ts21riOkmotulyAEUPuhOV) · [F1 미러 크레딧](https://github.com/danvanderboom/Aetherium/blob/5763cd52114a9f8ec69285a2c289a97ef09726a4/samples/unity/Aphelion/ATTRIBUTIONS.md) · [F2 제작자](https://kenney.nl/assets/space-kit) · [F2 배포 조건](https://kenney-assets.itch.io/space-kit) · [F3 제작자 및 라이선스](https://mint.gg/free-3d-models/yellow-hazmat-suit#license) · [Lab Technician](https://polymolly.dev/characters/lab-tech) · [Poly Molly Free License](https://polymolly.dev/license)

### S · 3D 공간의 2D 빌보드

책상 사이에 세로 쿼드(삼각형 2개)를 세우고 좌우 방향만 카메라에 맞췄다. 바닥 원근, 가림과 그림자는 3D 장면에서 계산한다. 같은 실루엣을 어느 방향에서나 보여 주므로 책상 쪽을 바라보는 연기는 별도 방향 프레임이 필요하다.

| ID · 제작자 · 조건 | 데이터·다양성 | 업무·감정·방진복과 적합성 | 원본 아틀라스 / 쿼드 GLB → meshopt |
|---|---|---|---:|
| S1 Toon Characters 1 · Female Person / Kenney, CC0 1.0 Universal | PNG·XML 및 벡터 원본, 분리 팔다리, 내장 본·스킨 없음. 남녀 인물·남녀 모험가·좀비·로봇 6캐릭터, 각 45프레임. 갈색 피부·머리띠의 인물을 선택 | `idle`, `walk3`, `interact` 직접 렌더. `talk`, `think`, `cheer0/1`을 바로 쓸 수 있다. 앉아 타이핑, 명시적 no/sad는 추가 제작. 같은 눈·얼굴을 남긴 후드·주름 경계·마스크·장갑을 idle 한 프레임에 다시 그렸다. 전 동작에 적용하려면 파츠로 조합하거나 프레임마다 그려야 한다. 현재 바닥에서는 종이 인형처럼 또렷하다. [제작자 배포·CC0](https://opengameart.org/content/toon-characters-1) | HD PNG 241,096 B (일반 99,490 B) / 242,260 → 243,512 B |
| S2 16×16 Industrial Tileset · Operator / 0x72 (Robert), CC0 1.0 Universal | PNG 픽셀 아틀라스 1장, 본·스킨 없음. 작업 캐릭터 1종과 기계·적. 원본에 사람의 체형·피부·복장 변형은 없음 | 제작자가 설명한 대기, 착지 압축, 달리기, 발사, 레버/액션 행을 확인. 보행 칸에는 달리기 프레임, 업무 칸에는 레버 액션을 썼다. 타이핑·대화·환호·부정은 없음. 연구용 idle에만 픽셀 후드·보호창과 역할색을 그렸다. 설비와 명암 대비는 강하지만 기본 줌의 한 픽셀이 커서 인물·방향 식별은 어렵다. [제작자·CC0](https://0x72.itch.io/16x16-industrial-tileset) · [제작자 프레임 설명](https://0x72.itch.io/16x16-industrial-tileset/comments?after=2) | 전체 PNG 22,668 B / 23,832 → 25,076 B |

S1의 ZIP 안 `License.txt`와 S2 판매자의 라이선스 필드에서 CC0 1.0을 확인했다. 역할색 재작화, 프레임 추출, 웹 번들에 PNG 포함이 가능하다. 두 PNG의 압축 비교는 텍스처를 그대로 임베드한 동일 쿼드를 gltfpack으로 처리한 실측이다. 이미 압축된 PNG와 삼각형 두 개에서는 컨테이너 정보 때문에 파일이 오히려 커진다. 제품에서 PNG를 직접 읽으면 쿼드 파일은 필요 없다.

S1 원본의 45개 프레임 이름은 `attack0–2, attackKick, back, behindBack, cheer0–1, climb0–1, down, drag, duck, fall, fallDown, hang, hit, hold, hurt, idle, interact, jump, kick, rope, run0–2, shove, shoveBack, show, side, slide, switch0–1, talk, think, walk0–7, wide`다. S2에는 명명된 애니메이션 컨테이너가 없다. 각 행에서 추출한 PNG에 최근접 필터를 사용했다.

### G · 유료 레퍼런스

2026-12-07 조사 시 미국 공식 스토어의 표시 가격(USD, 세금 별도 가능). 구매·모델 다운로드·렌더 없이 판매자 이미지로 비교했다. 원본 크기, 실제 본 이름, 동작 품질은 미검증이다.

| 제품 · 제작자 | 표시 가격 | 무엇을 비교할 수 있나 | 공식 상품 / 미리보기 |
|---|---:|---|---|
| POLYGON Office · Synty Studios | $49.99 / 기본 5석 | 사무원·개발자·청소·보안·리더 등 18명, 대체 색상. FBX·Mecanim, 내장 동작 0개. 업무복 실루엣·팀 캐스팅 참고 | [상품](https://syntystore.com/products/polygon-office-pack) · [공식 이미지](https://cdn.shopify.com/s/files/1/2231/6843/products/Screenshot_07_cb8184f9-3ee6-4779-8132-bc4bcc068fe7.png?v=1584477869) |
| POLYGON City · Synty Studios | $19.99 / 기본 5석 | 정장·셔츠·후디·코트 등 9명, 의상색 4종·피부톤 3종. FBX·Mecanim, 내장 동작 0개. 동일 신원의 방진복은 미확인 | [상품](https://syntystore.com/products/polygon-city-pack) · [공식 인물 도판](https://cdn.shopify.com/s/files/1/2231/6843/products/POLYGONCity_Characters_UnrealLayout.png?v=1765236456) |
| POLYGON Apocalypse · Synty Studios | $349.99 / 기본 5석 | 30명에 Hazmat Male 포함. FBX·Mecanim, 내장 동작 0개. 격리복 비례·후드 참고. 사무원과 동일 인물이 갈아입는 구조는 미검증 | [상품](https://syntystore.com/products/polygon-apocalypse-pack) · [공식 이미지](https://cdn.shopify.com/s/files/1/2231/6843/products/Screenshot_04_cb258f01-9011-46c2-b1ff-2c7b52449658.png?v=1588125534) |
| KayKit Prototype Bits EXTRA · Kay Lousberg | $3.95 이상 (편집용 SOURCE $5.95 이상) | EXTRA에 애니메이션 캐릭터 1개. FBX·glTF, KayKit Character Animations 호환. 본 이름·동봉 클립명·착장 수 미검증. 간결한 작업용 마스코트 비례 참고 | [상품·CC0 표기](https://kaylousberg.itch.io/prototype-bits) · [공식 이미지](https://img.itch.zone/aW1nLzMzMzA2Nzk0LmpwZw==/original/coDRsu.jpg) |

**내부 웹 도구에 쓸 때.** Synty Store의 2026-07-09 One Time Purchase Licence는 비디오게임과 판매자가 서면으로 승인한 다른 제작물을 대상으로 한다. 일반 사내 업무 도구라면 제품 범위부터 서면 확인이 필요하다. 팀 밖으로 원본을 공유하거나 제3자가 재사용하도록 배포할 수 없으며, 정적 URL로 GLB를 내려주는 현재 구조의 허가도 확인되지 않았다. 생성형 AI 개발·관련 홍보물에 별도 제한이 있다. 위 Synty 세 팩은 가격을 지불해도 현 단계에서는 참고 전용이다. KayKit 공식 판매 페이지는 이 팩을 CC0 1.0 Universal로 명시하므로 유료 입수 뒤 상업 사용·수정·원본 웹 제공이 가능한 대조 사례다. 저자는 원본 그대로 재판매하거나 자기 작품이라고 주장하는 일은 삼가 달라고 적었다. [Synty 1회 구매 약관](https://syntystore.com/pages/one-time-purchase-licence) · [KayKit 판매자 조건](https://kaylousberg.itch.io/prototype-bits)

Synty의 공식 상품 목록에서 독립 상품명 **POLYGON Lab**은 미검증이다. 실제 인물 목록에 Hazmat Male이 있는 Apocalypse를 대신 비교했다. [공식 상품 색인](https://syntystore.com/sitemap.xml) · [Hazmat 포함 목록](https://syntystore.com/products/polygon-apocalypse-pack)

## 원본 클립 색인

- **A1 UAL 1 Standard (43)** `A_TPose`, `Crouch_Fwd_Loop`, `Crouch_Idle_Loop`, `Dance_Loop`, `Death01`, `Driving_Loop`, `Fixing_Kneeling`, `Hit_Chest`, `Hit_Head`, `Idle_Loop`, `Idle_Talking_Loop`, `Idle_Torch_Loop`, `Interact`, `Jog_Fwd_Loop`, `Jump_Land`, `Jump_Loop`, `Jump_Start`, `PickUp_Table`, `Pistol_Aim_Down`, `Pistol_Aim_Neutral`, `Pistol_Aim_Up`, `Pistol_Idle_Loop`, `Pistol_Reload`, `Pistol_Shoot`, `Punch_Cross`, `Punch_Jab`, `Push_Loop`, `Roll`, `Sitting_Enter`, `Sitting_Exit`, `Sitting_Idle_Loop`, `Sitting_Talking_Loop`, `Spell_Simple_Enter`, `Spell_Simple_Exit`, `Spell_Simple_Idle_Loop`, `Spell_Simple_Shoot`, `Sprint_Loop`, `Swim_Fwd_Loop`, `Swim_Idle_Loop`, `Sword_Attack`, `Sword_Idle`, `Walk_Formal_Loop`, `Walk_Loop`.
- **A1 UAL 2 Standard (43)** `A_TPose`, `Chest_Open`, `ClimbUp_1m`, `Consume`, `Farm_Harvest`, `Farm_PlantSeed`, `Farm_Watering`, `Hit_Knockback`, `Idle_FoldArms_Loop`, `Idle_Lantern_Loop`, `Idle_No_Loop`, `Idle_Rail_Call`, `Idle_Rail_Loop`, `Idle_Shield_Break`, `Idle_Shield_Loop`, `Idle_TalkingPhone_Loop`, `LayToIdle`, `Melee_Hook`, `Melee_Hook_Rec`, `NinjaJump_Idle_Loop`, `NinjaJump_Land`, `NinjaJump_Start`, `OverhandThrow`, `Shield_Dash`, `Shield_OneShot`, `Slide_Exit`, `Slide_Loop`, `Slide_Start`, `Sword_Block`, `Sword_Dash`, `Sword_Heavy_Combo`, `Sword_Regular_A`, `Sword_Regular_A_Rec`, `Sword_Regular_B`, `Sword_Regular_B_Rec`, `Sword_Regular_C`, `Sword_Regular_Combo`, `TreeChopping_Loop`, `Walk_Carry_Loop`, `Yes`, `Zombie_Idle_Loop`, `Zombie_Scratch`, `Zombie_Walk_Fwd_Loop`.
- **A2 Modular Women (24)** `Death`, `Gun_Shoot`, `HitRecieve`, `HitRecieve_2`, `Idle`, `Idle_Gun`, `Idle_Gun_Pointing`, `Idle_Gun_Shoot`, `Idle_Neutral`, `Idle_Sword`, `Interact`, `Kick_Left`, `Kick_Right`, `Punch_Left`, `Punch_Right`, `Roll`, `Run`, `Run_Back`, `Run_Left`, `Run_Right`, `Run_Shoot`, `Sword_Slash`, `Walk`, `Wave`.
- **F1 Ultimate Space Kit (18)** `Death`, `Duck`, `HitReact`, `Idle`, `Idle_Gun`, `Jump`, `Jump_Idle`, `Jump_Land`, `No`, `Punch`, `Run`, `Run_Gun`, `Run_Gun_Shoot`, `Walk`, `Walk_Gun`, `Wave`, `Weapon`, `Yes`.
- **A3** 무명 걷기 1개. **F2/F3** 원본 클립 없음. A1의 두 라이브러리는 같은 이름의 `A_TPose`를 각각 한 개씩 포함한다.

- B1·B4 (32개) — `static`, `idle`, `walk`, `sprint`, `jump`, `fall`, `crouch`, `sit`, `drive`, `die`, `pick-up`, `emote-yes`, `emote-no`, `holding-right`, `holding-left`, `holding-both`, `holding-right-shoot`, `holding-left-shoot`, `holding-both-shoot`, `attack-melee-right`, `attack-melee-left`, `attack-kick-right`, `attack-kick-left`, `interact-right`, `interact-left`, `wheelchair-sit`, `wheelchair-look-left`, `wheelchair-look-right`, `wheelchair-move-forward`, `wheelchair-move-back`, `wheelchair-move-left`, `wheelchair-move-right`.
- B2 (76개) — `1H_Melee_Attack_Chop`, `1H_Melee_Attack_Slice_Diagonal`, `1H_Melee_Attack_Slice_Horizontal`, `1H_Melee_Attack_Stab`, `1H_Ranged_Aiming`, `1H_Ranged_Reload`, `1H_Ranged_Shoot`, `1H_Ranged_Shooting`, `2H_Melee_Attack_Chop`, `2H_Melee_Attack_Slice`, `2H_Melee_Attack_Spin`, `2H_Melee_Attack_Spinning`, `2H_Melee_Attack_Stab`, `2H_Melee_Idle`, `2H_Ranged_Aiming`, `2H_Ranged_Reload`, `2H_Ranged_Shoot`, `2H_Ranged_Shooting`, `Block`, `Block_Attack`, `Block_Hit`, `Blocking`, `Cheer`, `Death_A`, `Death_A_Pose`, `Death_B`, `Death_B_Pose`, `Dodge_Backward`, `Dodge_Forward`, `Dodge_Left`, `Dodge_Right`, `Dualwield_Melee_Attack_Chop`, `Dualwield_Melee_Attack_Slice`, `Dualwield_Melee_Attack_Stab`, `Hit_A`, `Hit_B`, `Idle`, `Interact`, `Jump_Full_Long`, `Jump_Full_Short`, `Jump_Idle`, `Jump_Land`, `Jump_Start`, `Lie_Down`, `Lie_Idle`, `Lie_Pose`, `Lie_StandUp`, `PickUp`, `Running_A`, `Running_B`, `Running_Strafe_Left`, `Running_Strafe_Right`, `Sit_Chair_Down`, `Sit_Chair_Idle`, `Sit_Chair_Pose`, `Sit_Chair_StandUp`, `Sit_Floor_Down`, `Sit_Floor_Idle`, `Sit_Floor_Pose`, `Sit_Floor_StandUp`, `Spellcast_Long`, `Spellcast_Raise`, `Spellcast_Shoot`, `Spellcasting`, `T-Pose`, `Throw`, `Unarmed_Idle`, `Unarmed_Melee_Attack_Kick`, `Unarmed_Melee_Attack_Punch_A`, `Unarmed_Melee_Attack_Punch_B`, `Unarmed_Pose`, `Use_Item`, `Walking_A`, `Walking_B`, `Walking_Backwards`, `Walking_C`.
- B3 (7개) — `Attack`, `Death`, `Hit`, `Idle`, `Run`, `Walk`, `Special`.
- C1 (27개) — `static`, `idle`, `walk`, `sprint`, `sit`, `drive`, `die`, `pick-up`, `emote-yes`, `emote-no`, `holding-right`, `holding-left`, `holding-both`, `holding-right-shoot`, `holding-left-shoot`, `holding-both-shoot`, `attack-melee-right`, `attack-melee-left`, `attack-kick-right`, `attack-kick-left`, `interact-right`, `interact-left`, `wheelchair-sit`, `wheelchair-move-forward`, `wheelchair-move-back`, `wheelchair-move-left`, `wheelchair-move-right`.
- C2 원본에는 클립이 없다. B1·B4 및 C1의 예·아니오는 명시된 제스처이며, 대화·환호·슬픔 전용 클립은 없다.
