7개 공정과 IDLE BAY, 클린룸 환경, 작업자를 **CC0 1.0 Universal GLB 11개**로 교체했습니다. `web/public/assets/`의 총 크기는 **0.92 MB**입니다. 모델 로딩에 실패하면 기본 도형이 표시되며, HUD에서 에셋 크레딧을 열 수 있습니다.

- **Kenney** Factory Kit 3.0, Space Station Kit, Modular Space Kit, Space Kit 모노레일로 장비·바닥·벽·OHT 레일을 구성했습니다. [Factory Kit](https://kenney.nl/assets/factory-kit) · [Space Station Kit](https://kenney-assets.itch.io/space-station-kit) · [Modular Space Kit](https://opengameart.org/content/modular-space-kit) · [Space Kit](https://kenney-assets.itch.io/space-kit)
- **KayKit** `Rogue_Hooded`의 망토를 제거하고 오프화이트 방진복으로 재색상화했습니다. `Rig_Medium` 클립 5개를 연결했고, 실패 반응에는 `Hit_A`를 사용했습니다. [Adventurers](https://kaylousberg.itch.io/kaykit-adventurers) · [Character Animations](https://kaylousberg.itch.io/kaykit-character-animations)
- **tevy** Cleanroom Airlock v1 LOD2를 적용했습니다. [Cleanroom Airlock](https://tevy.dev/models/cleanroom-airlock)

**재생성**은 [README](/home/yonghun/project/agent-office/poc/README.md)의 원본 준비 절차를 따른 뒤 실행합니다.

```bash
npm --prefix tools/assets ci
node tools/assets/build.mjs
```

**검증** `npm test`, `tsc --noEmit`, `npm run build`, 수집기 테스트 6개가 통과했습니다. Chromium에서 GLB 11개 렌더링, 보행·작업 중 관절 움직임, 404 기본 도형 대체를 확인했습니다. 시뮬레이터 lot 3개가 출하됐고 최종 검증 수율은 **3/5**였습니다. [스크린샷 `/tmp/agent-office-browser/assets.png`](/tmp/agent-office-browser/assets.png)

**남은 단순화** FOUP, 웨이퍼, 와이어 본더 헤드, 테스트 핸들러, 릴, OHT 차량은 기본 도형으로 구성했습니다. 장비와 OHT는 정적입니다. GLB 검사 오류는 0건이며, 스킨 계층·에어록 접선 경고와 기존 Vite 청크 크기 경고는 남아 있습니다. [에셋 출처 및 변경 내역](/home/yonghun/project/agent-office/poc/THIRD_PARTY_ASSETS.md) · [기능 기록](/home/yonghun/project/agent-office/poc/docs/specs/cleanroom-assets/record.md)