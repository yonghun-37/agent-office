장면 에셋과 사내 도구 스테이션을 저장소에서 편집할 수 있게 구현했습니다. **원본 파일은 작업 트리에 추가했습니다. `.git`이 읽기 전용이라 스테이징과 커밋은 완료하지 못했습니다.**

- **에셋.** `poc/assets/sources/`에 원본 GLB 30개, 텍스처 3개, CC0 라이선스 7개를 추가했습니다. 총 **4.72 MiB**이며 Git LFS는 필요하지 않습니다. 원본 ZIP과 `.tools` 없이 재생성한 배포 GLB 12개가 기존 파일과 바이트 단위로 일치했습니다. [에셋 편집 및 재빌드 안내](/home/yonghun/project/agent-office/poc/docs/ASSETS.md)
- **도구 추가.** 필터의 `TOOL_KIND_MAP`에 이름을 등록하고 `manifest.json`의 `stations[]`에 소품, 작업 위치, 담당자, 팹 출입 여부를 지정하면 됩니다. 미등록 도구는 기본 스테이션으로 배정되고 실제 호출 이름이 대화에 표시됩니다. 수집기 v1 스키마는 유지했습니다. [SPC 도구 추가 예제](/home/yonghun/project/agent-office/poc/docs/ADD_A_TOOL.md) · [SPC 실행 화면](/home/yonghun/project/agent-office/screenshots/add-a-tool-spc.png)
- **검증.** 단위 테스트 105개, 타입 검사, 웹 빌드, 브라우저 테스트가 통과했습니다. 기존 SQL 작업과 `bond_lift` 판정 화면의 전후 PNG가 각각 일치했습니다. 매니페스트 오류 배너와 개발 전용 `?debug=layout`도 확인했습니다. [변경 전](/home/yonghun/project/agent-office/screenshots/assets-before.png) · [변경 후](/home/yonghun/project/agent-office/screenshots/assets-after.png) · [좌표 오버레이](/home/yonghun/project/agent-office/screenshots/debug-layout.png)

절차형 소품의 Blender용 일괄 GLB 내보내기는 선택 항목으로 남겼습니다. 배치, 크기, 색상은 매니페스트에서 편집할 수 있습니다.