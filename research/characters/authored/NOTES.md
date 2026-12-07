# 후공정 분석팀 캐릭터

## 2차 납품본

기본 5명, 예비 6명, 공통 멤버 1명의 사무복·방진복 총 24벌을 제작했다. 모든 의상은 같은 동작 34개와 소품 부착점 3개를 사용한다. 2차 파일은 [export2/](export2/), 기존 외형 검토용 파일은 [export/](export/)에 있다. 이 작업의 범위는 에셋 제작과 독립 장면 검증이다. 제품 연동은 후속 작업이다.

| 확인할 내용 | 이미지 |
|---|---|
| 기존·신규 멤버 전체 | [사무복 12명](renders/lineup-office-v2.png) · [방진복 12명](renders/lineup-suit-v2.png) |
| 예비 역할과 공통 멤버의 세 가지 배색 | [확장 멤버](renders/lineup-spares.png) |
| 리뷰 전후 확대 비교 | [머리와 옷단의 두 차례 수정](renders/tailoring-review-v2.png) |
| 동작과 카메라 배율 | [한국어 동작표](renders/anim-contact-sheet.png) · [클립별 움직임](renders/anim-gifs/) · [기본 줌](renders/inscene-v2.png) |

### 조형과 재질

턱 기준선은 바닥을 기준으로 약 1.33이다. 1차보다 다리·몸통의 세로 치수를 6% 줄이고, 턱 위 두상과 얼굴을 함께 조정했다. GLB 바인드 자세에서 리더는 키 1.995에 2.99등신, 쿼리는 키 2.000에 2.97등신이다. 나머지 사무복도 턱–정수리 기준 약 3등신이다. 머리 장비까지 포함하면 인프라 헤드셋은 2.90등신, 방진 후드는 2.93등신으로 보인다. 단발의 각진 다발은 둥근 외곽선과 소수의 가는 결로 바꾸고, 쿼리 엔지니어는 귀가 드러나는 짧은 옆 가르마로 구별했다. 방진복은 가슴 이니셜과 왼팔 완장으로 역할을 구별한다.

| 예비 멤버 ID | 외형으로 구별하는 단서 | 기본 `Accent` |
|---|---|---|
| `spc` | SPC/MES 공정 데이터 분석가. 청록 조끼형 상의, 밝은 소매, 안경 | `#E4A95B` |
| `equipment` | 설비 엔지니어. 짧은 머리, 양쪽 덮개 주머니가 달린 작업 조끼 | `#CC7049` |
| `qa` | 품질 엔지니어. 연파랑 셔츠, 골반 옆 홀스터에 꽂은 태블릿 | `#4C88AC` |
| `junior` | 신입 분석가. 긴 앞머리, 세이지 재킷 안에 끈이 달린 후드 | `#D99260` |
| `senior` | 시니어 여성 연구원. 희끗한 쪽머리, 안경줄, 장밋빛 카디건 | `#765880` |
| `infra` | 보안·인프라 담당. 짙은 니트와 붐 마이크 헤드셋 | `#6CB5A8` |
| `generic` | 공통 멤버. 단정한 짧은 머리, 세 가지 재질로 구성한 옷 | `#AD7557` |

모든 멤버의 목걸이줄·방진복 패치는 `Accent`다. 공통 멤버에서는 상의·주원단이 `Primary`, 바지·신발·보조 원단이 `Secondary`다. 공통 사무복 기본색은 차례로 `#8D999E`, `#4B5462`, `#AD7557`이며 방진복 기본색은 `#E6ECEA`, `#C1CECF`, `#AD7557`이다. 얼굴·머리카락과 각 배역의 고유 배색은 `Dyed fabric and porcelain`의 정점색에 들어 있다. 런타임 슬롯에서는 이중 착색을 막기 위해 정점색을 제거했다.

### 두 차례의 렌더 검토

1. 첫 조형을 나란히 놓아 보니 리더와 쿼리의 앞머리가 비슷했고 품질 엔지니어의 태블릿이 허벅지에 묻혔다. 쿼리의 가르마·정수리와 설비 담당의 짧은 머리를 다듬고, 태블릿을 몸 앞쪽으로 옮겼다.
2. 두 번째 렌더를 확대하니 둥글린 바짓단 위로 신발 발등이 올라와 경계가 울퉁불퉁했다. 이너도 셔츠 아래로 짧게 튀어나왔다. 신발 목을 바짓단 안쪽으로 넣고 원주 전체의 밑단을 올렸다. 이너 길이를 줄이고 가장자리에 둥근 단면을 더했다. 최종 확대 컷에서 바짓단, 재킷 끝, 방진복 부츠 경계를 확인했다. [수정 비교](renders/tailoring-review-v2.png)
3. 동작 검토에서는 커피잔 가장자리가 입 아래에서 멈추고 환호할 때 손목이 급격하게 돌아갔다. 빈손 제스처의 손목 회전을 팔꿈치에 맞추고 잔을 든 손의 위치를 다시 잡았다. 수정 후 쿼리 사무복의 음용 자세에서 입과 잔 안쪽 가장자리의 최근접 거리는 모델 좌표 0.00042였다.

### 제품 카메라와 가구

제품 기준 커밋 `e3c6a87`의 `FloorCamera`, 바닥 경계, 사무실 가구, 기존 `operator.glb`를 독립 Three.js 장면에 불러왔다. 측정 조건은 **뷰포트 920 × 560 CSS px, 기본 줌 1.00, 21.506 px/월드 단위**다. 직교 카메라의 시선 방향은 `(0.45, 1.18, 1.28)`이며 픽셀 높이는 `idle`의 25% 지점에서 변형된 정점들을 화면에 투영한 범위다. [원본 픽셀 비교](renders/inscene-v2.png)

| 기본 줌에서의 모델 | 배율 | 화면 높이 |
|---|---:|---:|
| 기존 제품 `operator.glb` | 1.42 | 44.3 px |
| 새 의상 24벌 | 1.00 | 37.9–38.8 px |
| 새 의상 24벌, 기존 manifest 값 | 1.42 | 53.9–55.1 px |
| **새 의상 24벌, 제안값** | **1.35** | **51.2–52.4 px** |

권장 값은 **`characters.default.scale = 1.35`**다. 목표 범위인 48–56 px의 중앙에 위치해 기존 책상 폭을 그대로 쓸 수 있다. 카메라는 전체 바닥을 뷰포트에 맞춘다. 640 × 480에서는 같은 배율이 약 36 px이며, 같은 가독성을 내려면 카메라 줌이 약 1.45여야 한다.

| 접점 | 기준 가구 | 배율 1.35에서의 연동 치수 제안 (월드 단위) |
|---|---|---|
| 책상·키보드 | 일반 상판 2.50 × 1.13, 리더 2.80 × 1.18. 상판 높이 0.835, 키보드 상단 0.877 | 상판 가로·깊이를 유지하고 높이 0.85–0.86, 키 상단 약 0.89로 조정한다. 타이핑 중 손 최저점은 약 0.89–0.94. 키보드 중심을 캐릭터 정면으로 약 0.58에 둔다. 일반 좌석은 현재 약 0.87이므로 키보드나 착석 위치를 약 0.29 가깝게 옮긴다. |
| 의자 | 제품 GLB 좌판 지지면 0.465 × 0.310, 높이 0.388. 의자 원점은 캐릭터 뒤로 0.19 | 앉은 자세의 엉덩이 접점 높이는 약 0.34, 예비 멤버의 넓은 바지까지 포함한 최대 폭은 약 0.83이다. 좌판 폭 0.86–0.90, 깊이 0.48–0.52, 윗면 높이 0.34. 좌판 중심을 캐릭터 원점에서 정면으로 약 0.08에 맞춘다. |

이미지의 사무실에는 기준 가구가 그대로 보인다. 가구 치수는 시트·팔다리의 실측에서 도출한 후속 연동값이다. 위치 조정 후 착석과 보행 경로를 제품에서 함께 확인해야 한다.

### 동작 사전

24 fps에서 포즈를 베이크했다. 시간은 프레임 간격 수를 24로 나눈 값이며 표에서만 반올림했다. 이동은 앱이 담당한다. 골반의 수직 변위는 착석·점프에 남겨 두었고, 에어샤워의 몸 회전은 제자리에서 한 바퀴 돈다. 정확한 길이·반복 플래그·대표 프레임 위치는 [clips.json](export2/clips.json)에 있다. 표의 이름을 누르면 해당 동작의 미리보기가 열린다.

| 클립 | 동작 | 초 | 재생 |
|---|---|---:|---|
| [`idle`](renders/anim-gifs/idle.webp) | 대기 | 3.00 | 반복 |
| [`idle_look_around`](renders/anim-gifs/idle_look_around.webp) | 둘러보기 | 4.00 | 반복 |
| [`idle_stretch`](renders/anim-gifs/idle_stretch.webp) | 기지개 | 3.50 | 1회 |
| [`walk`](renders/anim-gifs/walk.webp) | 걷기 | 1.08 | 반복 |
| [`walk_fast`](renders/anim-gifs/walk_fast.webp) | 빠르게 걷기 | 0.92 | 반복 |
| [`run`](renders/anim-gifs/run.webp) | 달리기 | 0.75 | 반복 |
| [`sit_down`](renders/anim-gifs/sit_down.webp) | 의자에 앉기 | 1.33 | 1회 |
| [`sit_idle`](renders/anim-gifs/sit_idle.webp) | 앉아서 대기 | 3.00 | 반복 |
| [`stand_up`](renders/anim-gifs/stand_up.webp) | 일어서기 | 1.17 | 1회 |
| [`typing`](renders/anim-gifs/typing.webp) | 타이핑 | 1.33 | 반복 |
| [`typing_fast`](renders/anim-gifs/typing_fast.webp) | 빠른 타이핑 | 1.00 | 반복 |
| [`mouse_click`](renders/anim-gifs/mouse_click.webp) | 마우스 클릭 | 1.25 | 1회 |
| [`read_screen`](renders/anim-gifs/read_screen.webp) | 화면 읽기 | 3.33 | 반복 |
| [`think`](renders/anim-gifs/think.webp) | 생각하기 | 2.67 | 반복 |
| [`talk`](renders/anim-gifs/talk.webp) | 말하기 | 2.25 | 반복 |
| [`talk_listen`](renders/anim-gifs/talk_listen.webp) | 경청하기 | 2.83 | 반복 |
| [`nod_yes`](renders/anim-gifs/nod_yes.webp) | 끄덕이기 | 1.25 | 1회 |
| [`shake_no`](renders/anim-gifs/shake_no.webp) | 고개 젓기 | 1.33 | 1회 |
| [`wave`](renders/anim-gifs/wave.webp) | 손 흔들기 | 2.08 | 1회 |
| [`point`](renders/anim-gifs/point.webp) | 가리키기 | 1.75 | 1회 |
| [`present`](renders/anim-gifs/present.webp) | 발표하기 | 2.83 | 1회 |
| [`cheer`](renders/anim-gifs/cheer.webp) | 환호 | 2.17 | 1회 |
| [`celebrate_jump`](renders/anim-gifs/celebrate_jump.webp) | 축하 점프 | 1.50 | 1회 |
| [`sad`](renders/anim-gifs/sad.webp) | 낙담 | 3.00 | 1회 |
| [`error_shock`](renders/anim-gifs/error_shock.webp) | 깜짝 놀람 | 1.54 | 1회 |
| [`facepalm`](renders/anim-gifs/facepalm.webp) | 이마 짚기 | 2.62 | 1회 |
| [`coffee_drink`](renders/anim-gifs/coffee_drink.webp) | 커피 마시기 | 3.00 | 1회 |
| [`carry_box`](renders/anim-gifs/carry_box.webp) | 운반함 들기 | 2.67 | 반복 |
| [`push_cart`](renders/anim-gifs/push_cart.webp) | 카트 밀기 | 1.42 | 반복 |
| [`scan_badge`](renders/anim-gifs/scan_badge.webp) | 출입증 태그 | 2.08 | 1회 |
| [`air_shower_spin`](renders/anim-gifs/air_shower_spin.webp) | 에어샤워 회전 | 4.00 | 1회 |
| [`gown_up`](renders/anim-gifs/gown_up.webp) | 방진복 착용 | 2.67 | 1회 |
| [`wait_tap_foot`](renders/anim-gifs/wait_tap_foot.webp) | 발로 박자 맞추기 | 2.08 | 반복 |
| [`sleep_doze`](renders/anim-gifs/sleep_doze.webp) | 꾸벅꾸벅 졸기 | 6.00 | 반복 |

### 내보내기와 용량

사무복은 `<id>.glb`, 방진복은 `<id>-suit.glb`다. `animations.glb` 한 개에 공용 동작이 들어 있다. 인물별 파일에는 스킨과 바인드 골격을 담았다. 24벌에 같은 트랙을 반복 저장하는 비용을 줄이고, Three.js가 같은 이름의 본에 클립을 바인딩하는 점을 이용했다. 한 번 받은 동작을 의상 교체와 여러 인스턴스에서 재사용한다. 일반판은 [export2/](export2/), 압축판은 같은 이름의 [export2/meshopt/](export2/meshopt/)에 있다. 압축판도 원본의 삼각형과 조인트 바인드를 유지한다.

| 인물 | 사무복 일반 B | 사무복 Meshopt B | 방진복 일반 B | 방진복 Meshopt B |
|---|---:|---:|---:|---:|
| `leader` | 407,128 | 111,864 | 322,148 | 90,952 |
| `steward` | 372,808 | 105,420 | 334,676 | 94,076 |
| `query` | 434,300 | 118,820 | 324,952 | 91,680 |
| `research` | 361,848 | 102,504 | 344,880 | 96,592 |
| `structure` | 353,256 | 100,372 | 323,760 | 91,304 |
| `spc` | 395,328 | 109,032 | 345,276 | 96,640 |
| `equipment` | 402,564 | 110,780 | 335,040 | 94,264 |
| `qa` | 437,092 | 119,380 | 324,536 | 91,532 |
| `junior` | 401,224 | 110,132 | 322,964 | 91,172 |
| `senior` | 499,472 | 134,492 | 345,692 | 96,776 |
| `infra` | 488,764 | 131,084 | 322,072 | 90,980 |
| `generic` | 350,880 | 107,392 | 277,208 | 93,444 |

| 공용 파일 | 일반 B | Meshopt B |
|---|---:|---:|
| `animations.glb` | 275,988 | 148,044 |
| `props/coffee-cup.glb` | 41,272 | 20,580 |
| `props/tablet.glb` | 26,932 | 17,380 |
| `props/clipboard.glb` | 34,936 | 22,464 |
| `props/foup.glb` | 111,820 | 65,440 |
| `props/laptop.glb` | 81,880 | 48,240 |
| **GLB 30개 합계 (의상 포함)** | **9,400,696** | **2,802,832** |

### Three.js 연동

기준 버전의 `teamCharacter()`는 메시 이름을 보고 마스크를 숨기고 색을 덮어쓴다. 또 `Asset`은 자기 GLB의 `animations`만 읽는다. 후속 작업에서 새 의상은 원본 재질과 마스크를 그대로 쓰고 공유 파일의 클립을 해당 모델의 믹서에 연결해야 한다. Three.js 0.179.1에서 확인한 로딩 패턴은 아래와 같다. 경로 변수는 같은 일반판 또는 Meshopt판 디렉터리를 가리킨다.

```js
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const [skin, bank] = await Promise.all([
  loader.loadAsync(skinURL), loader.loadAsync(bankURL),
]);
const model = SkeletonUtils.clone(skin.scene);
model.scale.setScalar(1.35);
const colors = { Primary: '#7EAA9E', Secondary: '#4A6374', Accent: '#E0A379' };
model.traverse(part => {
  if (!part.isMesh || !Object.hasOwn(colors, part.material.name)) return;
  part.material = part.material.clone();
  part.material.color.set(colors[part.material.name]);
});
const mixer = new THREE.AnimationMixer(model);
const byName = new Map(bank.animations.map(clip => [clip.name, clip]));
const action = mixer.clipAction(byName.get('typing'));
action.setLoop(THREE.LoopRepeat, Infinity).play();
```

캐시는 스킨 URL과 동작 URL별로 두고 믹서·재생 시간·바뀌는 재질은 인스턴스별로 둔다. 루프는 `LoopRepeat`, 1회 동작은 `LoopOnce`와 `clampWhenFinished`를 쓰고 완료 이벤트에서 다음 상태로 전환한다. 현행 `play()`는 앱 상태 일부만 1회로 다룬다. 새 상태는 `clips.json`의 플래그를 사용한다. `stand`의 기존 속도 배수는 1.35이므로 원래 제작 시간으로 보려면 1.0을 쓴다.

| 현재 또는 후속 앱 상태 | 제안 클립과 전환 |
|---|---|
| 기본 manifest `anim` | `idle → idle`, `walk → walk`, `work → typing`, `seated → sit_idle`, `stand → stand_up`, `cheer → cheer`, `error → error_shock` |
| 대기·이동 | 휴식 시 `idle_look_around`, 긴 대기 `idle_stretch` 또는 `wait_tap_foot`. 이동 속도에 따라 `walk`, `walk_fast`, `run` |
| 개인석·SQL 터미널 | 좌석 진입 `sit_down → sit_idle`, SQL `typing`, 집중 입력 `typing_fast`, 확인 `mouse_click`, 이탈 `stand_up → walk` |
| 용어 키오스크·카탈로그 | 서서 조회할 때 `think`, 항목 지시에는 `point`. 좌석형 조회 화면이면 `read_screen` 사용 |
| 문서 검색·구조 분석 | RAG 자료실에서 서서 검토 `think`, 착석 문서 열람 `read_screen`. 구조 분석 테이블 설명 `point` 또는 `present` |
| 에어샤워 진입·퇴장 | `scan_badge → air_shower_spin → gown_up`. 마지막 회전 중간에 옷을 교체하고 새 믹서에서 같은 클립·같은 시각을 적용 |
| 데이터 팹 | FOUP을 집으면 `carry_box`와 양손 사이 소품을 사용. 카트를 밀며 이동할 때 `push_cart`. `carry_box`는 양손 운반 자세를 유지하는 루프다. |
| 회의 | 서서 발표 `present` 또는 `talk`, 경청 `talk_listen`, 의사 표시 `nod_yes` / `shake_no`. 착석을 유지할 때는 `sit_idle`. 발표 동작은 서기 전환 후 재생 |
| 판정·오류 | 성공 `cheer` 또는 `celebrate_jump`, 부정 판정 `sad`, 실행 오류 `error_shock`. 감정 동작 종료 후 `idle` 또는 `sit_idle` 복귀 |

### 소품과 부착점

19개 조인트 중 16개가 몸을 변형한다. `hand_R_prop`와 `hand_L_prop`는 각 손바닥 중심, `head_top`은 상태 아이콘용 머리 위 기준점이다. GLB 축은 +Y 위, +Z 정면이다. 기준 자세에서 소켓의 월드 축은 모델 축과 일치한다. Three.js의 `model.getObjectByName(...)`으로 찾을 수 있다.

- 커피잔 원점은 손잡이 중앙이다. `hand_R_prop.add(cup.scene)` 후 로컬 위치·회전 0, 배율 1을 쓴다. `tablet`과 `clipboard`는 하단 그립, 펼친 `laptop`은 바닥 중앙이 원점이다.
- `carry_box` 대표 자세에서 손바닥은 모델 좌표 `(±0.245, 0.965, 0.347)`이다. FOUP은 두 소켓의 월드 위치 중점에 두고 캐릭터의 방향을 따르게 한다. 모델의 자식이라면 중점을 `model.worldToLocal()`로 바꾼다. 상자 정면은 +Z이며 양손 간격에 맞춰 제작했다.
- `head_top`의 바인드 위치는 `(0, 2.04, 0)`이다. 인물 스케일과 머리 회전을 적용한 월드 좌표를 아이콘·이름표의 기준점으로 쓴다. 겹침 방지 여백은 화면에서 더한다.

### 검증과 재생성

Khronos glTF Validator 2.0.0-dev.3.10으로 일반 GLB 30개와 압축 GLB 30개를 검사했다. Validator가 Meshopt 데이터 스트림을 직접 해석하지 않으므로 glTF Transform 4.2.1로 압축판을 각각 디코딩한 뒤에도 검사했다. **오류 0, 경고 0**. Three.js 0.179.1의 실제 `GLTFLoader`, `MeshoptDecoder`, `SkeletonUtils.clone`, `AnimationMixer`로 의상 24벌 × 동작 34개 × 인코딩 2종, **1,632회** 재생했다. 34개 WebP의 모든 프레임을 디코딩해 크기·재생 시간을 확인했다. 미리보기는 200 × 220 px, 약 10 fps이며 1회 동작은 마지막 자세를 잠시 유지한 뒤 다시 보여 준다. 조인트 순서·이름·부모·역바인드 행렬, 공용 파일의 기준 자세, 스킨 표면 정점의 움직임, 반복 클립의 처음과 끝, 재질 슬롯도 검사했다. 제품 서버와 실제 상태 전환은 후속 연동 검증 범위다.

Blender 4.5.9, 기존 PoC의 Node 의존성, `gltf-validator`, Pillow(WebP 지원), Noto Sans CJK KR, Playwright용 Chromium이 필요하다. `NODE_PATH`는 Validator가 설치된 `node_modules`, `PYTHON`은 Pillow가 있는 인터프리터, `CHROMIUM`은 필요한 경우 사용할 Chromium 실행 파일을 가리킨다. 제품 기준 장면은 Git의 `e3c6a87`에서 읽으며 임시 작업물은 이 폴더의 `.work-v2/`에 둔다.

```bash
bash research/characters/authored/scripts/build_v2.sh
# 이미 내보낸 GLB 전체를 다시 검사할 때
node research/characters/authored/scripts/check_v2.mjs
```

<details>
<summary>승인된 1차 외형과 기존 export 파일의 제작 기록</summary>

## 1차 외형 제작 기록

사무복 5벌과 같은 인물의 방진복 5벌을 제작했다. 첫 검토는 [콘셉트 대조표](renders/compare-concept.png), [사무복](renders/lineup-office.png), [방진복](renders/lineup-suit.png), [제품 배율](renders/inscene.png) 순서가 적합하다. 캐릭터, 의복, 소품, 책상은 모두 절차적으로 만든 자체 메시다. 비교표 왼쪽에만 제공된 콘셉트 이미지를 사용했다. GLB에는 외부 메시, 텍스처, 폰트가 들어있지 않다.

## 인물과 색

최신 3등신 지시를 적용했다. 사무복 실측 키는 2.187~2.204 월드 단위, 턱에서 정수리까지 약 0.78로 약 2.8등신이다. 볼 옆을 넓히고 턱을 둥글게 모았다. 눈동자와 반사점, 눈썹, 작은 미소는 머리에 고정한 기하다. 얼굴 표정이 몇 픽셀로 줄어드는 거리에서는 머리 바깥선과 상·하의의 명도 배치를 주된 구별 수단으로 쓴다.

| 인물 | 실루엣과 옷 | 상의 / 하의 | 목걸이줄·완장 |
|---|---|---|---|
| 리더 | 턱선 단발, 금색 단추 두 줄과 꺾인 라펠, 베이지 니트와 슬랙스 | `#29394E` / `#BCAF98` | `#2E6FD0` |
| 데이터 스튜어드 | 이마가 보이는 회색 머리와 사각 안경, 세이지 오버셔츠와 크림 이너 | `#879584` / `#45494B` | `#368367` |
| 쿼리 엔지니어 | 옆으로 넘긴 픽시컷, 걷어 올린 소매, 넓은 네이비 바지와 흰 운동화 | `#8396AC` / `#343F53` | `#477E9D` |
| 문서 리서처 | 가르마와 둥근 안경, 갈색 카디건의 V자 여밈 | `#917961` / `#818189` | `#A66F58` |
| 구조 분석가 | 뒤로 낮게 묶은 머리, 라일락 니트 밑단의 골과 올리브 와이드 팬츠 | `#B7A4C7` / `#72765D` | `#816BAB` |

방진복은 후드 개구부에 앞머리, 안경, 눈썹이 보인다. 이마에 올린 고글, 주름진 마스크, 장갑, 부츠 덮개, 허리 밴드와 등솔기를 모델링했다. 왼팔에는 역할색 완장, 가슴에는 역할 이니셜을 수놓은 명찰을 달았다. 흰 원단 `#E6ECEA`에 회녹색 시보리 `#C1CECF`를 조합했다.

## 렌더를 보고 고친 부분

| 이미지 | 관찰과 변경 |
|---|---|
| [첫 렌더](renders/iter-01.png) | 구형 두피가 볼·이마와 교차해 앞머리에 살색 점이 생겼다. 가슴의 평평한 원단 조각이 재킷 안으로 들어갔고 포니테일은 몸 뒤에 가려졌다. |
| [첫 수정](renders/iter-02.png) | 얼굴 단면을 따라 두피를 바깥으로 밀고 가르마를 따라 굽은 머리 다발을 얹었다. 옷깃을 가슴 곡면에 밀착시키고 묶은 머리를 옆에서 볼 수 있게 했다. 방진복 테스트에서는 단발 끝이 후드를 뚫었고 흰색 하의와 부츠 경계가 흐렸다. |
| [최종 수정](renders/iter-03.png) | 후드 속 앞머리는 개구부 전용 패턴으로 잘랐다. 허리·덮개·명찰을 분리하고 후두부의 구멍을 닫았다. 사무복은 스튜어드의 사각 안경, 픽시컷 옆선, 눈의 반사점, 팔의 휴식 각도를 다듬었다. |

[리더 회전도](renders/turnaround-leader.png)와 [쿼리 엔지니어 회전도](renders/turnaround-query.png)는 정면·측면·후면·사선을 사무복과 방진복 같은 순서로 보여준다.

## 공유 골격과 파일 예산

16개 본의 이름, 계층, 로컬 변환, 역바인드 행렬은 열 파일에서 동일하다. 중심은 Hips → Spine → Neck → Head, 양쪽은 UpperArm → Forearm → Hand와 Thigh → Shin → Foot이다. 팔꿈치와 무릎 근처는 인접 본에 나누어 가중했고, 얼굴·안경·후드는 Head에 고정했다. 의상마다 스킨 메시 1개, 프리미티브 1개, 정점색 재질 1개다. Blender의 -Y 정면은 GLB에서 +Z 정면이 된다.

| 파일 ID | 사무복 삼각형 | 사무복 바이트 | 방진복 삼각형 | 방진복 바이트 |
|---|---:|---:|---:|---:|
| leader | 5,388 | 48,648 | 5,383 | 46,820 |
| steward | 5,389 | 49,004 | 5,379 | 47,080 |
| query | 5,388 | 48,916 | 5,387 | 46,692 |
| research | 5,390 | 48,732 | 5,380 | 46,940 |
| structure | 5,389 | 48,772 | 5,385 | 46,872 |

[export/](export/)의 파일명은 `<id>.glb`와 `<id>-suit.glb`다. 표는 Meshopt 압축 후 측정했다. 원본 렌더와 압축 에셋 사이에는 메시 단순화에 따른 미세한 면 차이가 있다.

## 검증과 한계

- [포즈 테스트](renders/pose-test.png)에서 쿼리 엔지니어의 착석·타이핑과 한 발을 내딛는 자세를 확인했다. 확대 컷은 같은 장면의 양손과 키캡이다. 변형한 양손의 최저점과 중간 키열 상단이 모두 높이 0.769에서 접촉했다. 손 위치에 맞춘 시험용 책상이다. 실제 제품 가구와의 접점은 2차에서 맞춰야 한다.
- [제품 배율 이미지](renders/inscene.png)는 Three.js의 시선 벡터 `(0.45, 1.18, 1.28)`를 Blender 축으로 변환한 직교 카메라를 사용한다. 두 패널을 각각 20·40 px/월드 단위로 다시 렌더하고 시트에 원본 픽셀 크기로 얹었다. 변형 후 정점의 수직 투영 범위는 기본 줌에서 왼쪽부터 37.9, 38.4, 39.3, 38.5, 38.7 px다. 이 거리에서 사무복은 머리와 상하의 배색이 읽힌다. 안경 모양, 방진복 명찰의 글자와 비슷한 두 파란 완장은 확대해야 구분하기 쉽다.
- glTF Transform 4.2.1의 `inspect`와 `validate`를 열 파일 각각에 실행했다. 형식 오류는 0개다. Blender가 스킨 메시를 골격 아래에 두어 각 파일에 `NODE_SKINNED_MESH_NON_ROOT` 경고가 1개 있다. 뷰어 검증에서는 제품 도구의 Three.js GLTFLoader와 MeshoptDecoder로 전부 읽고, Head를 돌린 뒤 스킨 경계가 실제로 바뀌는 것을 확인했다.
- 제품의 기존 `teamCharacter()`는 메시 이름에 따라 재질을 덮어쓰고 기본 스케일 1.42를 적용한다. 새 에셋은 역할색이 포함된 정점색과 약 2.2 단위의 완성 키를 갖는다. 연동 시 전용 로딩 경로와 배율을 확인해야 한다. 이번 검증은 독립 장면에서 했다.

## 재생성

원본은 [scripts/](scripts/)에 있다. `people.py`가 신체 단면·헤어·의상 패턴, `forms.py`가 메시와 가중치, `rig.py`가 골격과 시험 자세, `studio.py`가 조명·카메라·내보내기를 담당한다. `pack.mjs`는 기존 `poc/tools/assets`의 의존성을 읽어 단순화·압축한 뒤 다시 디코딩해 예산, 골격 일치, 가중치를 검사한다. `sheets.py`는 렌더 위에 검토용 표기를 배치한다.

루트에서 아래 명령을 실행한다. Python에 Pillow, 시스템에 fontconfig와 Noto Sans CJK KR이 필요하다. `PYTHON`과 `BLENDER` 환경변수로 실행 파일을 지정할 수 있다.

```bash
bash research/characters/authored/scripts/build.sh
```

Blender 4.5.9 LTS Linux x64 압축 파일의 SHA-256은 `dcdc3eca6c9825bb35a8033b689c053f3cb5a9b0cd2a61b2eac2a49436b4ad3d`이다. 공식 체크섬과 대조한 기존 설치본을 재사용했다. 이 WSL 세션에서는 CUDA·OptiX 검색 결과가 비어 Cycles CPU로 렌더했다. [Blender 공식 체크섬](https://download.blender.org/release/Blender4.5/blender-4.5.9.sha256)

</details>
