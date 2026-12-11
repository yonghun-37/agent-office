import type { Office } from '@agent-office/world/scene'
export const titleFields = {
  pageTitle: ['페이지 제목', '조사 기록'],
  product: ['제품명', 'Agent Office'],
  teamName: ['팀 이름', '분석팀'],
  browserTitle: ['브라우저 제목', 'Agent Office'],
  stage1: ['1단계', '질문'],
  stage2: ['2단계', '탐색'],
  stage3: ['3단계', '조회'],
  stage4: ['4단계', '맥락'],
  stage5: ['5단계', '구조'],
  stage6: ['6단계', '판정'],
  stage7: ['7단계', '보고'],
}
export const gowns = {
  random: '무작위',
  gown_classic: '기본 착용',
  gown_hop: '가볍게 뛰기',
  gown_check: '꼼꼼한 점검',
  gown_boots: '부츠 정리',
  gown_wave: '손 흔들기',
}
export function restoreDisplay(draft: Office, defaults: Office) {
  draft.brand = { ...defaults.brand }
  draft.display.titles = { ...defaults.display.titles }
  draft.display.teamActivity = defaults.display.teamActivity ?? true
  draft.display.bubbles = defaults.display.bubbles
  draft.display.lighting = { ...defaults.display.lighting }
  draft.display.officeTheme = defaults.display.officeTheme ?? 'default'
  draft.display.themeOutfits = defaults.display.themeOutfits ?? true
  draft.display.mascotDolls = defaults.display.mascotDolls ?? true
  draft.display.monitorScreen = defaults.display.monitorScreen ?? 'random'
  draft.display.housingCutaway = defaults.display.housingCutaway ?? 'working'
  for (const group of ['rooms', 'bays', 'items'] as const) {
    for (const [id, entry] of Object.entries(draft.world[group])) {
      const original = defaults.world[group][id]
      if (original) entry.label = original.label
    }
  }
}
export function ruleError(match: string) {
  if (!match.trim()) return '도구의 이름이나 패턴을 입력하세요.'
  if (match.startsWith('keyword:') && !match.slice(8).trim()) return '키워드를 입력하세요.'
  return ''
}
export function placeChoices(office: Office) {
  const values = new Set<string>()
  for (const [id, item] of Object.entries(office.world.items)) {
    if (item.visitable === false) continue
    values.add(id)
    values.add('type:' + item.type)
    item.tags.forEach((tag) => values.add('tag:' + tag))
    item.capabilities.forEach((cap) => values.add('cap:' + cap))
  }
  for (const room of Object.values(office.world.rooms)) {
    values.add('room-type:' + room.kind)
    room.tags?.forEach(tag => values.add('room-tag:' + tag))
  }
  for (const bay of Object.values(office.world.bays)) {
    values.add('room-type:bay')
    bay.tags?.forEach(tag => values.add('room-tag:' + tag))
  }
  return [...values].sort()
}

export function selectorError(office: Office, value: string) {
  if (Object.hasOwn(office.world.items, value) || /^(?:type|tag|cap|room-type|room-tag):\S.*$/.test(value)) return ''
  return '장비 ID를 선택하거나 type:종류 또는 tag:태그를 입력하세요.'
}
