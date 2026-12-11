import { motionMapping, suggestMotionCard } from './motion-cards.js'
import { assignmentWorkPlaces, createInterpreter, defaultActorId, deskFirstQuery, motionPreviewActor, type Assignment } from './projection.js'
import type { Tool } from './rules.js'
import type { Office } from './types.js'

export const builtInMotionTools: Readonly<Record<string, readonly [string, string]>> = {
  read: ['파일 읽기', '파일이나 폴더의 내용을 읽습니다.'],
  grep: ['파일 내용 검색', '파일에서 일치하는 문자열을 찾습니다.'],
  webfetch: ['웹 페이지 읽기', '주소로 웹 페이지의 내용을 가져옵니다.'],
  websearch: ['웹 검색', '웹에서 관련 정보를 찾습니다.'],
  subagent: ['다른 에이전트에게 위임', '별도 에이전트에게 작업을 맡깁니다.'],
  todowrite: ['할 일 정리', '작업 목록과 진행 상태를 갱신합니다.'],
  edit: ['파일 수정', '기존 파일의 내용을 수정합니다.'],
  write: ['파일 쓰기', '파일을 만들거나 내용을 씁니다.'],
  shell: ['셸 명령 실행', '터미널에서 명령을 실행합니다.'],
  bash: ['Bash 명령 실행', 'Bash에서 명령을 실행합니다.'],
}

type InventoryTool = Tool & { source: 'live' | 'history' }
type ObservedTool = Pick<Tool, 'tool' | 'server'> & { description?: string }

export function mergeMotionTools(inventory: InventoryTool[], history: ObservedTool[]) {
  const tools = new Map<string, Tool & { source: InventoryTool['source'] | 'builtin' }>()
  function add(tool: Tool, source: InventoryTool['source'] | 'builtin') {
    const key = JSON.stringify([tool.server, tool.tool])
    if (!tools.has(key)) tools.set(key, { ...tool, source })
  }
  for (const source of ['live', 'history'] as const) {
    for (const tool of inventory) if (tool.source === source) add(tool, source)
  }
  for (const { tool, server, description = '' } of history) add({ tool, server: server || null, description }, 'history')
  for (const tool of Object.keys(builtInMotionTools)) add({ server: null, tool, description: '' }, 'builtin')
  return [...tools.values()]
}

export type MotionSampleStage = 'quick' | 'terminal' | 'machine'

export function motionSample(office: Office, tool: Tool, actorId = defaultActorId(office), stage: MotionSampleStage = 'quick') {
  const engine = createInterpreter(office)
  const call = { ...tool, server: tool.server ?? undefined, sessionID: 'preview',
    agent: actorId?.replace(/^agent\//, '') ?? '미리보기' }
  const first = { ...call, id: 'first', stepId: 'first', kind: 'tool.start', created: 0, fabContext: stage !== 'quick' }
  engine.apply(first)
  if (stage === 'machine') {
    engine.apply({ ...first, id: 'end', kind: 'tool.end', created: 1 })
    engine.apply({ ...call, id: 'next', stepId: 'next', kind: 'tool.start', created: 2, fabContext: true })
  }
  return engine.snapshot()
}

export function motionMappingView(office: Office, tool: Tool) {
  const mapping = motionMapping(office, tool)
  const suggestion = mapping.source === 'unassigned' && tool.server !== null ? suggestMotionCard(tool) : null
  const actor = mapping.card ? motionPreviewActor(office, mapping.card) : undefined
  const quick = motionSample(office, tool, actor).assignments.at(-1)
  const query = !!quick && deskFirstQuery(office, quick.activity)
  const stage = (sample: MotionSampleStage) => motionSample(office, tool, actor, sample).assignments.at(-1)
  const terminal = query ? stage('terminal') : undefined
  const activity = quick && office.activities[quick.activity]
  const ownDeskCard = activity?.motionCard === 'desk' && !activity.main && !activity.places.length
  const missingCardPlace = !!quick && !!activity?.motionCard && !ownDeskCard &&
    !assignmentWorkPlaces(office, quick).length
  const stops = new Map<string, string>()
  function append(id: string | null | undefined, assignment?: Assignment) {
    if (!id) return
    const item = office.world.items[id]
    const line = item.bay && office.lines.find(line => line.bayIds.includes(item.bay!))
    const spareDesk = !item.deskOwner && ['desk', 'workstation'].includes(item.type) &&
      (!mapping.rule || query || ownDeskCard || missingCardPlace)
    if (spareDesk || item.deskOwner && item.deskOwner === assignment?.actor) stops.set('desk', '자기 자리')
    else if (line && (query || mapping.card === 'equipment'))
      stops.set('line:' + line.id, line.name + ' 라인')
    else stops.set('item:' + id, item.label)
  }
  for (const id of quick?.tour ?? []) append(id, quick)
  append(quick?.place, quick)
  if (terminal?.fabSession) {
    append(terminal.place, terminal)
    const machine = stage('machine')
    append(machine?.place, machine)
  }
  const missing = mapping.source !== 'unassigned' && (
    !quick?.spot || (query && !terminal?.fabSession) ||
    (!query && missingCardPlace)
  )
  const status = missing ? 'missing' : suggestion ? 'recommended' : mapping.source === 'unassigned' ? 'unassigned' : 'ok'
  const route = [...stops.values()]
  if (!query && route.length && !stops.has('desk')) route.unshift('자기 자리')
  return { mapping, actor, query, suggestion, status, route: route.join(' → ') || '—', stops: [...stops] } as const
}
