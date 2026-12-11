import type { OfficePart } from './types.js'

export interface PartTeamMember {
  id: string
  displayName: string
  description: string
  mode: 'primary' | 'subagent'
  prompt: string
  delegateIds: string[]
}

const specialists = [
  { id: 'process', pkgRole: '수율 분석', hbmRole: 'HBM 수율 분석',
    pkg: '제품과 LOT별 수율을 같은 기간의 기준군과 비교하고 공정 단계별 손실과 표본 수를 제시한다.',
    hbm: 'HBM 세대와 적층 단수별 수율을 분리하고 기준 기간 및 웨이퍼별 편차를 비교한다.' },
  { id: 'equipment', pkgRole: '공정·설비 분석', hbmRole: 'TSV·범프 공정 분석',
    pkg: '본더와 몰딩 장비의 공정 조건과 알람 및 정비 이력을 대조하여 설비별 차이를 찾는다.',
    hbm: 'TSV 가공과 범프 형성 조건을 확인하고 비아 및 범프 계측값을 장비 이력과 대조한다.' },
  { id: 'quality', pkgRole: '불량 분석', hbmRole: '적층·본딩 불량 분석',
    pkg: '외관 검사와 전기 검사에서 관측된 불량 유형을 분류하고 재검 결과를 확인한다.',
    hbm: '적층·본딩 과정의 접합부 검사와 전기 검사 결과를 대조하여 정렬 편차와 접합 불량의 분포를 확인한다.' },
  { id: 'data', pkgRole: '데이터 조회', hbmRole: 'HBM 데이터 조회',
    pkg: '카탈로그에서 지표 정의와 스키마를 확인하고 요청 기간의 패키지 생산·검사 자료를 조회한다.',
    hbm: 'HBM 제품·적층 단수·검사 단계를 구분해 카탈로그와 생산 자료를 조회하고 누락 및 적재 지연을 확인한다.' },
]

const reportInstructions = [
  '수율 또는 품질(불량·결함) 분석 질문에는 조사 결과와 근거를 종합한 뒤 .opencode/report-template.html을 읽고 한국어 HTML 리포트를 작성한다.',
  '템플릿의 제목, 질문, 기간과 기준, 핵심 지표, 분석 표와 막대 차트, 출처(MCP 도구와 실제 조회 쿼리), 한계를 조사 내용으로 채운다.',
  '스크립트나 외부 글꼴·이미지·스타일을 사용하지 않는다. 예시 값은 제거하고 확인된 지표만 사용한다.',
  '현재 프로젝트 기준 reports/<YYYYMMDD-HHmm>-<slug>.html에 저장하고, 채팅에는 짧은 요약과 저장된 상대 경로를 남긴다. 그 외 질문에는 리포트를 만들지 않는다.',
].join('\n')

// Layouts also accept Unicode part IDs. Keep native filenames portable and bounded.
function nativePrefix(id: string) {
  if (/^[a-z0-9][a-z0-9_-]{0,95}$/i.test(id)) return id
  let hash = 2166136261
  for (const byte of new TextEncoder().encode(id)) hash = Math.imul(hash ^ byte, 16777619)
  return 'part-' + (hash >>> 0).toString(16)
}

export function partTeamMembers(part: Pick<OfficePart, 'id' | 'name' | 'lineIds'>, availableWorkers?: ReadonlySet<string>): PartTeamMember[] {
  const prefix = nativePrefix(part.id)
  const hbm = part.lineIds.includes('spkg') || part.id === 'spkg' || /HBM|S\.PKG/i.test(part.name)
  const domain = hbm ? 'HBM 적층 패키지' : '일반 반도체 패키지'
  // Part names are labels, including when OpenCode expands native references.
  const label = part.name.replace(/[\r\n]/g, ' ').replaceAll('{', '｛').trim().replace(/\s+파트$/, '')
  const reporting = '실제 조회한 자료의 기간, 비교 기준 및 한계를 밝히고 확인하지 못한 값은 추정하지 않는다. 한국어로 보고한다.'
  const workers: PartTeamMember[] = specialists.map(({ id, pkgRole, hbmRole, pkg, hbm: stacked }) => {
    const role = hbm ? hbmRole : pkgRole
    const displayName = label + ' ' + role
    const duty = hbm ? stacked : pkg
    return { id: prefix + '-' + id, mode: 'subagent', displayName, description: domain + ' ' + role,
      prompt: '당신은 ' + displayName + ' 담당자다. ' + domain + ' 조사에서 ' + duty + '\n' + reporting + '\n',
      delegateIds: [] }
  })
  const delegates = availableWorkers ? workers.filter(worker => availableWorkers.has(worker.id)) : workers
  const delegateIds = delegates.map(worker => worker.id)
  const displayName = label + ' 파트장'
  const assignments = delegates.map(worker => worker.id + ' (' + worker.description + ')').join(', ')
  return [{ id: prefix + '-lead', mode: 'primary', displayName, description: domain + ' 분석·위임 담당 파트장',
    prompt: '당신은 ' + displayName + '이다. ' + domain + ' 질문에서 조사 범위와 비교 기준을 정한다.\n' +
      (delegates.length ? '독립적으로 확인할 항목은 subagent 도구로 각 담당자에게 병렬 위임한다. 담당자 목록은 ' + assignments + '이다. ' +
      '담당자의 최종 보고와 출처를 확인한 뒤 결과를 종합한다.\n' : '') + reporting + '\n' + reportInstructions + '\n',
    delegateIds }, ...workers]
}
