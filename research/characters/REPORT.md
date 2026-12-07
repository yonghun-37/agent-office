# Agent Office 캐릭터 후보 조사

조사일: 2026-12-07. 제품 코드는 변경하지 않았다. 번호는 두 콘택트 시트 및 개별 PNG와 같다. 8개는 독립 팩 8개가 아니라 실제로 비교한 **두 팩의 캐릭터 8종**이다. 라이선스는 해당 팩 제작자 페이지와 Kenney 원본 ZIP의 License.txt를 확인했다. 파일 크기는 다운로드한 GLB 원본 바이트이며 Meshopt 결과는 측정하지 않았다. 1.5 MB 목표는 미검증이다.

| 번호 | 이름 | 제작자와 URL | 라이선스 정확히 | 형식, 리깅/애니메이션 | 다양성 및 원본 용량 | 방진복 난이도 | 장단점 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | Female Casual | Quaternius · [Ultimate Modular Women](https://quaternius.com/packs/ultimatemodularwomen.html) | CC0 1.0 Universal | GLB, 스킨 1개, Q 클립 | 캐주얼, 1,668,252 B | 중~상: 의복 교체·후드 스키닝 필요 | 분석가에 자연스러운 실루엣; 표정 동작 부족 |
| 02 | Female Formal | Quaternius · [동일 팩](https://quaternius.com/packs/ultimatemodularwomen.html) | CC0 1.0 Universal | GLB, 스킨 1개, Q 클립 | 정장, 1,631,212 B | 중~상 | 드레스형 의상으로 리더 후보; 엄격한 사무복은 아님 |
| 03 | Female Worker | Quaternius · [동일 팩](https://quaternius.com/packs/ultimatemodularwomen.html) | CC0 1.0 Universal | GLB, 스킨 1개, Q 클립 | 작업복, 1,638,260 B | 상: 조끼 등 돌출부 제거 필요 | 공정 담당 역할에 적합; 방진복과 실루엣 차이 큼 |
| 04 | Male Casual Hoodie | Quaternius · [Ultimate Modular Men](https://quaternius.com/packs/ultimatemodularcharacters.html) | CC0 1.0 Universal | GLB, 스킨 1개, Q 클립 | 후드, 1,646,632 B | 중~상: 기존 후드와 새 후드 간섭 | 데이터 팀의 캐주얼 변형; 후드 때문에 방진복 혼동 가능 |
| 05 | Male Suit | Quaternius · [동일 팩](https://quaternius.com/packs/ultimatemodularcharacters.html) | CC0 1.0 Universal | GLB, 스킨 1개, Q 클립 | 정장, 1,803,052 B | 중~상 | 정장 실루엣은 명확하나 원본에 총 소품이 있어 제거 필요; 비교 중 가장 큼 |
| 06 | Male Worker | Quaternius · [동일 팩](https://quaternius.com/packs/ultimatemodularcharacters.html) | CC0 1.0 Universal | GLB, 스킨 1개, Q 클립 | 작업복, 1,541,248 B | 상: 장비·옷 돌출부 처리 | 엔지니어 역할 구분; 실제 방진복 제작 필요 |
| 07 | Mini Female A | Kenney · [Mini Characters](https://kenney.nl/assets/mini-characters) · [원본 ZIP](https://opengameart.org/content/mini-character-1) | CC0 1.0 Universal | GLB, 스킨 2개, K 클립 | 미니 체형, 273,448 B | 상: 아틀라스와 통합 메쉬에 후드·마스크 추가 | 가볍고 산업 씬과 같은 Kenney 계열; 지팡이 형태 소품 확인 |
| 08 | Mini Male A | Kenney · [동일 팩](https://kenney.nl/assets/mini-characters) | CC0 1.0 Universal | GLB, 스킨 2개, K 클립 | 미니 체형, 246,916 B | 상: 07과 동일 | 가벼움, 여러 외형과 보조도구 포함; 감정 표현 제한 |

Q는 각 실제 GLB에서 확인한 24개 클립: `Death`, `Gun_Shoot`, `HitRecieve`, `HitRecieve_2`, `Idle`, `Idle_Gun`, `Idle_Gun_Pointing`, `Idle_Gun_Shoot`, `Idle_Neutral`, `Idle_Sword`, `Interact`, `Kick_Left`, `Kick_Right`, `Punch_Left`, `Punch_Right`, `Roll`, `Run`, `Run_Back`, `Run_Left`, `Run_Right`, `Run_Shoot`, `Sword_Slash`, `Walk`, `Wave`. `Interact`를 작업 후보, `Wave`를 인사 후보로 볼 수 있으나 타이핑·대화·환호·슬픔으로서의 적합성은 미검증이다. `HitRecieve`는 피격이므로 슬픔과 동일하지 않다.

K는 각 실제 GLB에서 확인한 32개 클립: `static`, `idle`, `walk`, `sprint`, `jump`, `fall`, `crouch`, `sit`, `drive`, `die`, `pick-up`, `emote-yes`, `emote-no`, `holding-right`, `holding-left`, `holding-both`, `holding-right-shoot`, `holding-left-shoot`, `holding-both-shoot`, `attack-melee-right`, `attack-melee-left`, `attack-kick-right`, `attack-kick-left`, `interact-right`, `interact-left`, `wheelchair-sit`, `wheelchair-look-left`, `wheelchair-look-right`, `wheelchair-move-forward`, `wheelchair-move-back`, `wheelchair-move-left`, `wheelchair-move-right`. `sit`, `interact-right`, `emote-yes/no`는 후보일 뿐 타이핑·대화·환호·슬픔을 충족하는지는 미검증이다.

Quaternius GLB는 제작자가 명시한 CC0 팩을 [Ducz.CharacterCreator 공개 저장소](https://github.com/LuanDucate/Ducz.CharacterCreator)에서 확보했다. 원 제작자 원본과 미러의 바이트 동일성은 미검증이다. 두 팩은 4부품 조합과 각 24개 애니메이션을 설명하며 여성 팩은 휴머노이드 리그 버전도 명시한다. 나이 다양성은 확인하지 못했고 피부·머리·의상별 실제 조합과 애니메이션 호환성은 별도 검증해야 한다.

## 추천 우선순위

1. **01 + 02 + 05 등 Quaternius 모듈형 남녀 조합**: 가장 사무실에 가까운 의상과 명확한 역할별 실루엣을 확보할 수 있다. 다만 적절한 작업·감정 애니메이션과 스킨된 방진복을 새로 확보해야 한다.
2. **07 + 08 Kenney Mini Characters**: 기존 Kenney 설비와 일관되고 원본 크기가 작다. 원거리에서 의복 구분과 감정 전달을 확인하고, 별도 방진복과 작업 동작을 제작해야 한다.
3. **03 + 06 Quaternius Worker**: 공정 엔지니어를 강조하는 조합이다. 장비·작업복의 돌출부를 제거해야 하며 사무실 담당자에는 일상복 변형을 섞는 편이 낫다.

어느 후보도 현재 타이핑·대화·환호·슬픔 및 제대로 된 동일인 방진복을 전부 입증하지 못했다. [Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html)는 CC0, glTF, 6개 베이스와 20개 헤어, 휴머노이드 리그 및 [Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html) 호환성을 명시하지만 적절한 사무복·방진복 및 실제 리타게팅은 미검증이다. 라이브러리의 전체 120+ 클립은 유료판에 해당하며 무료 제공분의 정확한 목록은 미검증이다.

## 렌더 방식과 한계

[전체 배율](contact-sheet.png)과 [확대](contact-sheet-closeup.png): 각 후보별 좌상·우상은 사무복 idle/walk, 좌하·우하는 흰색 목업 idle/walk이다. [개별 PNG](renders/)도 같은 순서로 저장했다. Playwright와 headless Chromium, 프로젝트 Three.js 0.179.1을 사용했다. 직교 시선 `(0.29, 0.97, 1.16)`, Hemisphere `#ffffff/#889294` 1.85, Directional `#fff3e5` 2.0 및 방향 `(-14,23,12)`은 제품 코드에서 가져왔다. 포즈 적용 뒤 모델의 바운딩 박스도 재정규화한다. 밝은 바닥을 사용했고 확대 이미지는 세로 시야 3.4m, 전체 배율은 약 20m로 근사했다. 제품의 실제 뷰포트 종횡비와 바운드에 따라 기본 배율은 달라지므로 정확한 픽셀 일치는 아니다. 크기는 1.55m로 정규화하고 캡처한 프레임은 idle 0.23초, walk 0.37초다.

흰색 재질 교체와 간단한 구·마스크 오브젝트를 덧붙인 **시각 목업**일 뿐 방진복 GLB가 아니다. 후드와 마스크는 본에 연결되지 않아 움직임을 따라가지 않고 원래 머리카락·돌출부를 제거하지 않는다. 07·08의 캡처는 팔이 벌어지고 머리 비율이 과도하며 idle/walk 차이도 거의 보이지 않는다. Kenney GLB의 스킨·애니메이션을 이 간이 뷰어에서 정상 재생했다고 판단할 수 없으므로 해당 두 행은 신뢰할 수 있는 외형 비교가 아니다. 원인과 정상적인 포즈는 미검증이다. 모든 후보에서 같은 캐릭터를 재사용했다는 비교만 보여주며, 실제 마스크·장갑·부츠·덮개와 정체성 유지가 검증된 것은 아니다. 렌더 실행 방법: 저장소 루트에서 `python3 -m http.server 8860 --bind 127.0.0.1`을 별도 프로세스로 실행하고, `npm install --prefix research/characters/.tools --no-save playwright-core@1.58.2` 후 `CHROMIUM=/path/to/chrome-headless-shell node research/characters/viewer/capture.cjs`를 실행한다. 원본은 `.gitignore`로 제외하므로 위 링크에서 재확보해야 하며 미러의 파일 배치는 `src/models/`, Kenney ZIP은 `src/mini/`에 맞춘다. 종료 시 시작한 서버 PID만 종료한다.

## 라이선스와 대안 검토

- CC0는 상업적 사용과 GLB 재배포에 적합하며 저작자 표시는 필수가 아니지만 출처·변경 사항을 기존 크레딧에 기록한다. CC-BY 후보는 이번에 확인된 8개에 없다.
- [Adobe Mixamo FAQ](https://helpx.adobe.com/creative-cloud/faq/mixamo-faq.html) 및 [Adobe 커뮤니티의 배포 설명](https://community.adobe.com/questions-696/mixamo-faq-licensing-royalties-ownership-eula-and-tos-589400?lang=en)은 원본 파일 재배포를 제한한다. 브라우저에서 개별 GLB로 제공하는 방식의 허용 여부는 불명확하므로 법무 확인 전 제외한다.
- [Sketchfab Standard](https://sketchfab.com/licenses)는 제3자가 독립 파일에 접근·추출하는 배포를 제한한다. 개별 CC0/CC-BY 모델과 혼동하지 말 것. 이번에는 검증 가능한 리깅·배포 권한을 갖춘 특정 사무실/클린룸 모델을 확보하지 못했다.
- Ready Player Me는 [파트너 공지](https://learn.framevr.io/blog/rpm-closure)에 따르면 2026-01-31 서비스 종료로 신규 의존 대상으로 부적합하다. 기존 아바타의 개별 사용권은 미검증.
- [Ultimate Space Kit](https://quaternius.com/packs/ultimatespacekit.html)는 CC0 및 애니메이션 캐릭터를 명시하지만 우주복은 클린룸 방진복과 다르며 같은 캐릭터 대응은 미검증이다. Kenney [Blocky Characters](https://kenney.nl/assets/blocky-characters)는 CC0 애니메이션 팩이나 이번에 모델을 검사하지 않았다. Poly Pizza, KayKit 비판타지, VRoid 샘플, itch.io, Synty 유료 팩은 개별 모델의 라이선스·리깅·접근성을 충분히 검증하지 못해 추천 목록에 넣지 않았다.

## 향후 통합 계획

1. 선정된 원본의 출처·버전·SHA-256 및 라이선스를 `poc/tools/assets/sources.json`과 크레딧 생성 흐름에 추가한다. 원본을 보존하고 빌드 단계에서 단위·바닥 원점·리그·애니메이션을 정규화한 뒤 실제 Meshopt 크기와 시각 품질을 측정한다. 이 조사는 제품 파일을 변경하지 않았다.
2. 기존 `characters.default.asset`, `scale`, `labelHeight`, `anim`을 기준으로 내보내고, 팀별 외형 선택과 사무실/팹 전환에는 현 매니페스트 및 `models.ts`의 단일 모델 가정을 바꾸는 구현이 필요하다. 사무복과 방진복은 같은 리그와 캐릭터 ID를 유지하고, 전환 시 기존 애니메이션 상태·위치를 유지하도록 검증한다.
3. 우선 Q의 `Idle`/`Walk` 또는 K의 `idle`/`walk`를 기존 `idle`/`walk`에 대응한다. `Interact`/`interact-right`, `sit`, `Wave`는 미리보기 후 각각 `work`, `seated`, 대화 후보로 검토하고, 정확한 typing·stand·cheer·error는 별도 클립 제작 또는 호환 리타게팅이 필요하다. 현재 상태에는 별도 talking 슬롯이 없다. 모든 대응은 본 이름, 축, 루트 이동, 시간, 책상 높이와 클리핑을 실제 런타임에서 검증한다.
4. 흰 방진복은 피부·머리·원래 의상을 가리는 스킨된 후드·마스크·장갑·부츠로 만들고 동일 스켈레톤에 붙인다. 팀 색상은 의상 전체 재색칠 대신 좁은 패치·이름표·기존 배지에 사용해 팀원을 구분하고 마스크·안전 실루엣을 유지한다. 대비와 기본 배율 가독성을 확인한다.
5. 로딩 실패 폴백, `SkeletonUtils.clone`, 상태 전환, 앉기/일어서기와 에어샤워 전환, 캐릭터별 용량·전체 전송량을 테스트하고 `THIRD_PARTY_ASSETS.md` 및 로컬 크레딧을 갱신한다.
