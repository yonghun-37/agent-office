# AI 에이전트 가상 오피스용 반도체 후공정 리서치

**추천은 고정 아이소메트릭 시점의 2D 픽셀 아트와 ‘요청 1건 = 로트 1개’ 은유입니다.** 방진복을 입은 에이전트가 입고, 검사, 본딩, 테스트, 출하 구역을 오가고, 같은 로트 번호가 화면에 따라다니면 현재 작업과 진행 상태를 함께 읽을 수 있습니다. 후공정의 정체성은 원형 웨이퍼, 본딩 와이어, 검은 몰드 패키지, 테스트 소켓, 출하 릴로 살리는 편이 좋습니다.

## 1. 후공정 흐름과 시각 구역

**대표 조립 흐름**  
웨이퍼 입고·검사 → 백그라인딩 → 웨이퍼 다이싱 → 다이 부착·전기 접속 → 몰딩 → 마킹·개별화 → 전기 테스트·최종 외관검사 → 포장·출하

와이어 본딩과 플립칩은 접속 방식에 따른 분기입니다. 웨이퍼 프로브는 조립 전 웨이퍼 상태에서 실시하며, 입고 전에 완료된 웨이퍼가 들어올 수도 있습니다. 마킹과 테스트의 순서, 번인 적용 여부와 위치는 제품과 라인에 따라 달라집니다. 리드형 패키지에는 트림·폼이 들어갈 수 있고, 기판형 BGA에는 솔더볼 부착과 패키지 절단이 들어갈 수 있습니다. [SK하이닉스 컨벤셔널 패키지 공정](https://news.skhynix.co.kr/seominsuk-column-types-of-packages-6/) · [TI 조립·테스트](https://www.ti.com/en-us/about-ti/worldwide-manufacturing/assembly-test) · [Amkor 자동차용 패키지 공정도, 7쪽](https://imapsource.org/article/151198-firewalls-in-semiconductor-assembly-ensuring-quality-reliability-in-automotive-applications/attachment/316978.pdf#page=7)

| 구역 | 실제 역할 | 화면에서 알아볼 수 있는 외형·색·동작 |
|---|---|---|
| 웨이퍼 입고·검사 | 로트를 인수하고 식별 정보와 상태를 확인합니다. 광학검사는 적용 위치에 따라 웨이퍼 표면·가장자리 등의 결함을 확인합니다. | 캐리어가 도킹하면 로트 번호가 뜹니다. 은청색 원판 위로 스캔 띠가 지나가고 웨이퍼 맵에 결함 점이 찍힙니다. [KLA 웨이퍼 검사](https://ask.kla-tencor.com/products/packaging-manufacturing/wafer-inspection-and-metrology-for-advanced-packaging) |
| 백그라인딩 | 회로가 형성된 면의 반대쪽을 연삭해 웨이퍼를 얇게 만듭니다. | 회색 연삭 휠과 원형 척이 회전합니다. 측면 확대에서 웨이퍼 두께가 줄어듭니다. [DISCO 백그라인딩 원리](https://glass-kakou.disco.co.jp/en/solution/grinding.html) |
| 웨이퍼 다이싱 | 블레이드로 절단하거나, 레이저 어블레이션으로 표면 재료를 제거합니다. 스텔스 다이싱은 웨이퍼 내부에 개질층을 만든 뒤 테이프를 늘려 다이를 분리합니다. | 블레이드는 격자를 따라 왕복하고, 어블레이션은 표면을 따라 움직이는 작은 점으로 표현합니다. 스텔스는 단면에 내부 점선이 생긴 뒤 링 프레임 속 다이 간격이 벌어집니다. [DISCO 다이싱 기술](https://www.disco.co.jp/eg/technology/) · [Hamamatsu 스텔스 다이싱](https://www.hamamatsu.com/jp/en/product/semiconductor-manufacturing-support-systems/stealth-dicing-technology.html) |
| 다이 어태치 | 분리된 다이를 집어 리드프레임이나 패키지 기판에 정렬하고 부착합니다. | 픽업 헤드가 청색 테이프 위의 사각 다이를 집어 은색 리드프레임에 내려놓습니다. [SK하이닉스 공정 도해](https://news.skhynix.co.kr/seominsuk-column-types-of-packages-6/) |
| 와이어 본딩 | 다이 패드와 리드 또는 기판 단자를 가는 금속선으로 연결합니다. | 캐필러리 헤드가 두 지점을 차례로 찍고, 금색이나 구리색 와이어 아치가 하나씩 생깁니다. [Palomar 와이어 본더 데모](https://www.palomartechnologies.com/8000i-wire-bonder-high-reliability-wire-bonder-ball-stud-bumper) |
| 플립칩 범핑·접합 | 웨이퍼 단계에서 미세 범프나 구리 필러를 형성합니다. 이후 다이의 접속면을 아래로 향하게 배치하고, 솔더 리플로 또는 열압착 등 해당 방식으로 연결합니다. | 은색 점 배열이 보이는 다이가 뒤집혀 기판에 정렬됩니다. 리플로 경로는 밀폐형 열 구간을 통과하는 동작으로 표현합니다. [TI 웨이퍼 범핑](https://www.ti.com/en-us/about-ti/worldwide-manufacturing/assembly-test) · [ASMPT 접합 장비](https://semi.asmpt.com/en/company/semiconductor-solutions/) |
| 몰딩 | 금형 안에서 수지를 성형·경화해 칩과 접속부를 보호합니다. | 금속 프레스가 위아래로 닫혔다 열리면 검은 패키지가 줄지어 있는 스트립이 나옵니다. [TOWA 몰딩 원리](https://www.towajapan.co.jp/jp/wp-content/uploads/sites/2/2024/11/cp2410e.pdf#page=6) |
| 마킹 | 패키지 표면에 제품 식별자, 추적 코드 등을 새깁니다. | 밀폐된 창 안에서 작은 점이 주사하고 검은 표면에 밝은 회색 코드가 남습니다. [TI 조립·테스트](https://www.ti.com/en-us/about-ti/worldwide-manufacturing/assembly-test) |
| 싱귤레이션·트림폼 | 스트립이나 패널에서 **완성 패키지**를 개별화합니다. 리드형은 연결부를 잘라내고 리드를 규격에 맞게 굽힙니다. | 사각 패키지 줄이 낱개로 갈라집니다. 리드형에서는 펀치가 내려간 뒤 은색 다리가 굽는 동작을 보여줍니다. [Iwatani 트림·폼 장비](https://www.iwatani.co.jp/eng/business/machinery/e-equipment/trim/detail.html) |
| 웨이퍼 프로브·소트 | 조립 전 프로버가 웨이퍼를 이동시키고, 프로브 카드가 다이 패드에 접촉해 전기적으로 선별합니다. | 원형 웨이퍼가 X–Y로 움직이고 접촉할 때마다 맵의 칸이 채워집니다. 입고 AOI는 스캔, 프로브는 접촉으로 구분합니다. [SK하이닉스 웨이퍼·패키지 테스트](https://news.skhynix.com/en/semiconductor-back-end-process-episode-1-understanding-semiconductor-testing/) |
| 파이널 테스트 | 핸들러가 **완성 패키지**를 소켓에 넣고 결과에 따라 선별합니다. 테스트 헤드와 자동시험장비(ATE)가 신호를 인가·측정해 기준 충족 여부를 판정합니다. | 사각 칩이 소켓에 눌려 들어가고, 파형과 `PASS`·`FAIL`이 뜬 뒤 서로 다른 트레이로 이동합니다. [Advantest 테스트 시스템 도해](https://www.advantest.com/en/about/business/) |
| 번인 | 제품에 따라 온도와 전기적 스트레스를 가해 초기 고장 가능성이 있는 소자를 걸러냅니다. | 슬롯이 여러 개 달린 챔버에 번인 보드가 들어갑니다. 문이 닫히면 온도와 경과 시간이 표시됩니다. [Amkor 번인 장비·시험 흐름](https://amkor.com/wp-content/uploads/2021/07/Amkor-Product-Burn-In-Test-Services-Article_EN.pdf#page=3) |
| 최종 외관검사 | 패키지의 균열, 마킹, 리드나 솔더볼 상태 등을 카메라로 확인합니다. | 링 조명 아래에서 상·하면이 번갈아 확대되고, 누락된 볼이나 휜 리드에 윤곽선이 뜹니다. [KLA 패키지 광학검사](https://ask.kla-tencor.com/products/packaging-manufacturing/ic-component-inspection-and-metrology) |
| 포장·출하 | 제품에 맞춰 트레이, 테이프앤릴, 튜브 등을 사용하고 필요에 따라 방습 포장과 라벨링을 합니다. | 검은 릴이 한 칸씩 감기거나 트레이가 쌓입니다. 은색 방습백이 밀봉되고 출하 라벨이 붙습니다. [TI 반도체 포장 가이드](https://www.ti.com/lit/an/szza021c/szza021c.pdf) |

### 첨단 패키징 구역

| 기술 | 공정·구조 | 화면에서 구분하는 방법 |
|---|---|---|
| **HBM·TSV** | 여러 DRAM 다이를 수직 적층합니다. TSV는 실리콘을 관통하는 전기 통로이며, 층간 접속에는 마이크로범프나 하이브리드 본딩 등을 사용할 수 있습니다. | 얇고 어두운 층이 차례로 쌓이고, 구리색 수직 통로가 위아래로 이어집니다. [SK하이닉스 HBM 구조](https://research.skhynix.com/research-areas/advanced-package/advanced-memory-package-architecture) |
| **2.5D·CoWoS** | 로직과 HBM 스택 등을 인터포저 위에 나란히 통합합니다. TSMC CoWoS는 실리콘 인터포저형 S, 재배선층(RDL)형 R, 국소 실리콘 연결과 RDL을 조합한 L이 있습니다. | 넓은 기판 위에 낮은 로직 다이와 높은 HBM 스택을 배치하고, 아래층의 수평 배선이 이어지는 모습을 보여줍니다. [TSMC CoWoS 구조도](https://3dfabric.tsmc.com/english/dedicatedFoundry/technology/cowos.htm) |
| **팬아웃** | RDL로 다이 가장자리 바깥까지 접점을 재배치합니다. 대표적인 칩 우선 방식에서는 다이를 재배치하고 몰딩한 뒤 RDL을 형성합니다. | 원형 웨이퍼 또는 사각 패널 위에서 배선이 작은 다이의 외곽으로 퍼집니다. [ASE 팬아웃 패키징](https://ase.aseglobal.com/fan-out-packaging/) |
| **하이브리드 본딩** | 정밀 정렬한 두 표면의 금속과 절연막을 솔더 범프 없이 직접 접합합니다. | 두 판이 천천히 가까워집니다. 확대 단면에서 구리 패드가 맞닿고 접합 간격이 거의 사라집니다. [imec 다이-투-웨이퍼 시연](https://www.imec-int.com/en/press/imec-demonstrates-die-wafer-hybrid-bonding-cu-interconnect-pad-pitch-2mm) |

표의 색과 강조 동작은 연출 제안입니다. 귀사 라인의 장비 모델, 공정 순서, 복장 기준, 캐리어 규격은 **미검증**입니다.

## 2. 에이전트 행동과 공정 매핑

| 에이전트 행동 | 대응 구역 | 사용자에게 보이는 변화 |
|---|---|---|
| 사용자 요청 접수 | **웨이퍼 입고·로트 시작** | 캐리어가 도킹하고 요청 카드에 로트 번호가 붙습니다. |
| 문서·데이터 검색 | **스토커에서 인출 → AOI** | 후보 자료를 가져오면 스캔이 지나가고 채택된 근거 타일이 켜집니다. |
| 도구 호출 | **자동화 장비 셀** | 캐리어가 장비에 들어가고 `실행 중`, `응답 대기`, `완료`가 바뀝니다. 병렬 호출은 여러 셀에서 동시에 보입니다. |
| 추론·근거 종합 | **와이어 본딩** | 채택한 근거 타일 사이에 와이어가 이어집니다. `근거 연결 중`처럼 작업 상태를 표시합니다. |
| 답변 작성·조립 | **몰딩·마킹** | 여러 부분이 하나의 패키지로 닫히고 산출물 이름이 붙습니다. |
| 검증 | **파이널 테스트** | 항목별 통과·보류가 표시됩니다. 보류가 생기면 해당 로트가 검사나 조립 구역으로 돌아갑니다. |
| 사용자에게 전달 | **포장·출하** | 최종 패키지가 출하 지점에 도착하고 응답 카드가 열립니다. |

| 대안 | 잘 맞는 상황 | 직관성 판단 |
|---|---|---|
| **요청 1건 = 로트 1개** | 요청이 들어와 결과로 나가는 과정을 보여줄 때 | **가장 직관적.** 입고와 출하가 명확하고, 같은 로트 번호로 검색 반복과 재검증도 따라갈 수 있습니다. |
| **에이전트 = 공정 엔지니어** | 여러 에이전트나 병렬 도구 호출을 관제할 때 | 어느 캐릭터가 어떤 장비를 담당하는지 잘 보입니다. 요청의 전체 경로를 읽으려면 캐릭터와 로트의 연결 표시가 필요합니다. |
| **중간 결과 = 칩렛, 답변 = 통합 패키지** | 조사·분석·검증 결과가 하나로 합쳐지는 모습을 강조할 때 | 병렬 작업의 합류를 잘 보여줍니다. 칩렛과 인터포저를 처음 보는 직원에게는 용어 설명이 필요합니다. |

**클린룸 연출.** 흰색 후드·마스크·장갑·부츠를 갖춘 방진복 캐릭터, 밝은 중성광, 밝은 회색 바닥을 기본으로 제안합니다. 황색 조명은 감광재를 취급하는 범핑·RDL 포토 구역에만 쓰면 공정의 차이가 드러납니다. 웨이퍼 입고에는 밀폐형 FOUP, 조립에는 리드프레임 스트립 매거진, 테스트·출하에는 평평한 패키지 트레이와 릴을 배치합니다. 천장 AMHS 레일의 OHT가 캐리어를 내려놓는 동작은 구역 간 인수인계를 보여주기 좋습니다. [HKUST 포토 구역 조명](https://nff.hkust.edu.hk/website/static/files/NFF_booklet_18mar.pdf#page=5) · [Besi 트림·폼 이송 장비](https://www.besi.com/products-technology/product-details/product/fico-compact-line-x/) · [Daifuku 후공정 AMHS](https://www.daifuku.com/pro/cr/)

**MES와 수율 화면.** 로트 트래블러에는 `로트 ID · 현재 공정 · 대기 사유 · 다음 공정`을 넣습니다. 전체 화면의 수율 대시보드에는 작업 중 로트 수와 `통과한 검증 항목 / 실행한 검증 항목`을 표시하면 숫자의 의미를 바로 읽을 수 있습니다. [Siemens 반도체 MES](https://www.siemens.com/en-us/products/opcenter/execution/semiconductor/) · [TSMC 첨단 패키징 팹 자동화](https://www.tsmc.com/english/dedicatedFoundry/services/apm_intelligent_packaging_fab/intelligentFab_automation)

## 3. 기존 시각 레퍼런스

| 레퍼런스 | 참고할 부분 |
|---|---|
| [TI Assembly & Test 인터랙티브 투어](https://www.ti.com/en-us/about-ti/worldwide-manufacturing/assembly-test) | 웨이퍼 프로브·범핑·조립·마킹·테스트를 한 화면에서 둘러보는 구성. 후공정 구역을 어떻게 묶을지 보기 좋습니다. |
| [ASE OSAT 스마트 팩토리](https://ase.aseglobal.com/about-ase/smart-factory-5g/) · [Daifuku 후공정 AMHS 데모](https://www.daifuku.com/pro/cr/) | 실제 후공정의 AGV 이송, AOI, 원격관제 및 캐리어 인수인계 연출. |
| [fab24hr 장비 3D 도감](https://fab24hr.com/en/tools/) | 다이싱쏘, 다이·와이어 본더, 몰딩기, 최종 테스트 등을 분해도와 동작으로 보여줍니다. 클립·이미지의 공개 허용 범위는 출처를 표기한 비상업 교육용입니다. |
| [IGBT 패키징 라인 디지털 트윈, 그림 6–8](https://www.mdpi.com/1424-8220/24/2/612) | 다이 부착·진공 리플로·와이어 본딩·검사를 포함한 후공정 라인입니다. 장비 배치와 관제 화면을 함께 볼 수 있습니다. |
| [삼성 평택 팹 디지털 트윈](https://semiconductor.samsung.com/kr/news-events/tech-blog/samsung-showcases-agentic-ai-driven-semiconductor-engineering-innovation-at-nvidia-gtc-2026/) | MES에 연결된 실규모 팹 시각화와 관제 사례. 후공정 전용 구성 여부는 **미검증**입니다. |
| [FAB! — First Silicon](https://sihunkim.itch.io/fab-first-silicon) · [MicroFab](https://store.steampowered.com/app/4338780/MicroFab/) | 전자는 한국어 픽셀 공정 카드와 수율 진단 UI, 후자는 탑다운 픽셀 공장의 장비 배치와 물류 표현이 참고할 만합니다. 제작자 페이지와 공개 스크린샷 기준이며 실제 플레이는 **미검증**입니다. |

## 4. 사내 도구용 에셋과 라이선스

| 에셋 | 적합한 용도 | 제작자가 공개한 조건 |
|---|---|---|
| [MurphysDad Sci-Fi Facility](https://murphysdad.itch.io/sci-fi-facility) | 4방향 픽셀 보호복 캐릭터와 시설 타일. 탑다운 캐릭터의 출발점으로 적합 | **무료·CC0 1.0.** 상업 사용·수정·재배포 가능, 출처 표기 선택 |
| [Syntaxes of Play Pixel Factory Interior Props](https://synofplay.itch.io/pixel-factory-props-pack-free) | 픽셀 로봇팔과 공장 작업대 | **무료·CC0 1.0.** 상업 사용·수정·재배포 가능, 출처 표기 선택 |
| [Marcos Paulo TestLab](https://mpbdossantos.itch.io/testlab-game-asset-2d) | 16×16 연구실 타일과 움직이는 소품 | **무료·CC BY 4.0.** 상업 사용·수정·공유 가능. 공유 시 제작자, 라이선스 링크, 수정 여부 표시 |
| [tevy Cleanroom Airlock](https://tevy.dev/models/cleanroom-airlock) | 슬라이딩 도어와 에어샤워 노즐이 있는 3D 입구. 고정 시점 스프라이트로 렌더링 가능 | **무료·CC0 1.0.** 상업 사용·수정·재배포 가능, 출처 표기 선택 |
| [Tauront Isometric Sci-Fi Industrial](https://tauront7.itch.io/isometric-sci-fi-tile-set) | 아이소메트릭 픽셀 바닥·벽, 움직이는 문·컴퓨터·환기구 | **유료.** 상업 프로젝트 사용·수정 허용, 크레딧 필수. 수정본을 포함한 에셋 자체 재배포·재판매·재패키징 금지 |
| [Market0g Semiconductor Fab Equipment Set](https://www.turbosquid.com/3d-models/3d-model-semiconductor-fab-equipment-set-12-machines-2660603) | 백그라인더, 다이싱쏘, 프로버, 최종 테스트 핸들러 등 3D 장비 외형 | **유료·TurboSquid Standard License.** UI·시뮬레이션에 렌더 이미지 사용 가능. 앱에 원본 3D를 포함할 경우 추출 방지와 웹 배포 조건 적용. [라이선스 §II.6–7](https://www.turbosquid.com/licensing) |

유료 다운로드에 동봉된 추가 약관과 공개 페이지에 명시되지 않은 사내 원본 공유 범위는 **미검증**입니다. 탑다운 팩의 캐릭터와 아이소메트릭 타일을 함께 쓸 경우 시점과 비율을 맞추는 작업이 필요합니다. 장비 도안에는 벤더 로고 대신 `WIRE BOND`, `FINAL TEST` 같은 기능명을 권장합니다. CC0도 상표권에는 영향을 주지 않으므로 벤더 로고와 홍보 사진의 사용 조건은 별도로 확인해야 합니다. [CC0 원문](https://creativecommons.org/publicdomain/zero/1.0/) · [CC BY 4.0 원문](https://creativecommons.org/licenses/by/4.0/) · [ASMPT 이용약관](https://www.asmpt.com/en/legal-notice/terms-of-use/)

## 5. 시각 스타일 추천

| 방식 | 장점 | 이 용도에서의 제약 |
|---|---|---|
| **탑다운 2D 픽셀** | 캐릭터와 이동 경로가 잘 보이고 기존 타일을 쓰기 쉽습니다. | 장비 상부만 보이면 그라인더, 본더, 테스트 셀의 실루엣이 비슷해집니다. |
| **고정 아이소메트릭 2D 픽셀** | 장비의 앞면과 윗면을 함께 보여줘 도킹부, 관찰창, 캐리어, OHT 레일을 한 화면에 담기 좋습니다. | 높은 벽이나 장비가 캐릭터를 가릴 수 있어 배치와 높이를 조절해야 합니다. |
| **3D 모델 기반 2.5D** | 장비 외형, 다이 적층, 패키지 단면을 확대해 보여주기 좋습니다. | 모델 제작·구매와 렌더 스타일 통일에 더 많은 작업이 들고, 작은 화면에서는 세부 묘사가 상태 표시와 경쟁합니다. |

**기본 화면은 고정 아이소메트릭 픽셀 맵, 공정 상세는 클릭해서 보는 단면 확대**를 권장합니다. 기본 화면에는 `입고 → 검색·검사 → 장비 셀 → 본딩 → 몰딩 → 테스트 → 출하`가 한눈에 들어오게 배치하고, 번인과 첨단 패키징은 옆 구역으로 두면 주 동선이 읽기 쉽습니다. 장비별 대표 동작은 하나씩만 두고, 실행·대기·보류는 색과 함께 아이콘과 텍스트로 표시합니다. [W3C 색상 사용 지침](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)