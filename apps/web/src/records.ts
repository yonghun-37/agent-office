import type { Office } from '@agent-office/world/scene'
import type { Bubble } from '@agent-office/scene'
import type { Display, Message, Step } from './api'
export interface Row {
  id: string
  actor: string
  bubble?: { text: string; label: string; session: string; time: number; job?: string; running?: boolean }
  place?: string | null
  who: string
  what: string
  tool: string
  time: number
}
export function recordBubbles(rows: Row[], mode: Office['display']['bubbles']): Bubble[] {
  if (mode === 'off') return []
  const bubbles: Bubble[] = []
  for (const { actor, id, bubble } of rows) {
    if (bubble)
      bubbles.push({ ...bubble, actor, row: id, text: mode === 'compact' ? bubble.label : bubble.text })
  }
  return bubbles
}
export function records(
  scene: Display,
  office: Office | undefined,
  session: string,
  messages: Message[],
): Row[] {
  const steps = scene.timeline.filter(
    (s) => !session || s.sessionID === session || s.rootSessionID === session,
  )
  type Entry = Row & { work?: boolean; scope: string; running?: boolean; heading?: boolean }
  const entries = new Map<string, Entry>()
  const current = steps.findLast((s) => s.timelineKind === 'prompt' && !s.parentSessionID)
  const lastQuestion = messages.findLast((m) => m.type === 'user')
  const phases: Record<string, string> = {
    started: '시작',
    progress: '진행 중',
    completed: '완료',
    failed: '실패',
    cancelled: '취소',
  }
  function put(
    id: string,
    actor: string,
    what: string,
    time: number,
    scope: string,
    extra: Partial<Entry> = {},
  ) {
    const who =
      office?.avatars[actor]?.displayName ?? (actor === 'user' ? '사용자' : actor.split('/').at(-1)!)
    entries.set(id, { id, actor, who, what, scope, tool: '', time: entries.get(id)?.time ?? time, ...extra })
  }
  const nativeMessages = new Map(messages.filter((m) => m.text).map((m) => [m.id, m]))
  const speech = new Map<string, string[]>()
  for (const s of steps) {
    const assignment = scene.assignments.find((a) => a.id === s.stepId && a.session === s.sessionID)
    const speaker = s.agent === 'user' ? 'user' : s.agent ? 'agent/' + s.agent : 'cast/leader'
    const actor = assignment?.actor ?? speaker
    const bubble = (label: string, text: string, job?: string) => ({
      label,
      text: office?.display.shareText === false ? label : text.replace(/\s+/g, ' ').trim().slice(0, 72),
      session: s.rootSessionID ?? s.sessionID,
      time: s.created,
      job,
      running: !!job && assignment?.status === 'running',
    })
    const scope = s.sessionID
    const id = JSON.stringify([scope, s.stepId ?? s.id])
    const tool = [s.server, s.tool].filter(Boolean).join('.')
    if (s.timelineKind === 'prompt' || s.timelineKind === 'speech' || s.kind === 'text') {
      if (s === current) {
        put(id, 'user', '', s.created, scope, { heading: true })
        continue
      }
      if (s.timelineKind === 'speech' && !s.text && office?.display.shareText === false) {
        put(id, actor, '발화', s.created, scope, { bubble: bubble('발화', '발화') })
        continue
      }
      if (!s.text || (s.parentSessionID && s.timelineKind === 'prompt')) continue
      const mid = s.messageID ?? s.id,
        key = JSON.stringify([scope, mid, 'message'])
      const parts = speech.get(key) ?? []
      parts.push(s.text)
      speech.set(key, parts)
      put(
        key,
        actor,
        (scope === session && nativeMessages.get(mid)?.text) || parts.join('\n'),
        s.created,
        scope,
        {
          tool: s.timelineKind === 'speech' ? (office?.display.titles.stage7 ?? '') : '',
          bubble: actor !== 'user' && s.timelineKind !== 'prompt' ? bubble('발화', s.text) : undefined,
        },
      )
    } else if (s.kind === 'delegation' || s.timelineKind === 'delegation') {
      put(id, speaker, '작업 위임 ' + (phases[s.phase ?? ''] ?? ''), s.created, scope, {
        tool: s.childAgent ?? tool,
        bubble: bubble(
          '작업 위임',
          s.childAgent
            ? (office?.avatars['agent/' + s.childAgent]?.displayName ?? s.childAgent) +
                (s.phase === 'completed' ? ' 위임 완료' : '에게 요청')
            : '작업 위임',
        ),
      })
    } else if (s.kind === 'tool.start' || s.kind === 'tool.end') {
      const stages: Record<string, string> = {
        glossary: 'stage2',
        catalog: 'stage2',
        terminal: 'stage3',
        library: 'stage4',
        structure: 'stage5',
        validation: 'stage6',
        histogram: 'stage6',
        anomaly: 'stage6',
      }
      const label =
        assignment &&
        (office?.display.titles[stages[assignment.activity]] ?? office?.activities[assignment.activity]?.verb)
      const activity =
        assignment?.label ?? office?.activities[assignment?.activity ?? '']?.verb ?? '도구 실행'
      const target = office?.world.items[assignment?.place ?? '']?.label
      put(id, actor, label ?? '도구 실행', s.created, scope, {
        work: true,
        running: s.kind === 'tool.start',
        tool,
        place: assignment?.place,
        bubble: bubble(activity, [target, activity + ' 중'].filter(Boolean).join(' · '), assignment?.id),
      })
      if (s.status === 'failed' || s.status === 'cancelled') {
        put(
          id + '/error',
          actor,
          s.status === 'failed' ? '도구 실행 실패' : '도구 실행 취소',
          s.created,
          scope,
          { tool },
        )
      }
    } else if (
      s.timelineKind === 'error' ||
      s.kind === 'error' ||
      (s.timelineKind === 'execution' && ['failed', 'cancelled'].includes(s.phase ?? ''))
    ) {
      put(id, actor, s.text ?? (s.phase === 'cancelled' ? '실행 취소' : '실행 오류'), s.created, scope)
    } else if (['todo', 'compaction', 'gap'].includes(s.timelineKind ?? '')) {
      const labels: Record<string, string> = {
        todo: '할 일 확인',
        compaction: '대화 요약',
        gap: '연결이 끊긴 구간',
      }
      put(id, actor, s.text ?? labels[s.timelineKind!], s.created, scope)
    }
  }
  for (const m of messages) {
    const actor = m.type === 'user' ? 'user' : 'agent/' + (m.agent ?? 'assistant')
    for (const t of m.tools ?? []) {
      if (steps.some((s) => s.sessionID === session && s.messageID === m.id && s.callID === t.id)) continue
      const id = JSON.stringify([session, m.id, t.id])
      if (t.name === 'subagent' || t.name === 'task')
        put(id, actor, '작업 위임', m.created ?? 0, session, { tool: t.name })
      else
        put(id, actor, '도구 실행', m.created ?? 0, session, {
          work: true,
          running: t.status === 'running',
          tool: t.name,
        })
      if (t.status === 'error')
        put(id + '/error', actor, '도구 실행 실패', m.created ?? 0, session, { tool: t.name })
    }
    if (!m.text) continue
    if (m === lastQuestion && (!current || m.text === current.text)) {
      if (!current) put(m.id, actor, '', m.created ?? 0, session, { heading: true })
      continue
    }
    const key = JSON.stringify([session, m.id, 'message'])
    if (!entries.has(key) && !steps.some((s) => !s.messageID && s.text === m.text && s.sessionID === session))
      put(key, actor, m.text, m.created ?? 0, session, {
        tool: m.type === 'assistant' ? (office?.display.titles.stage7 ?? '') : '',
      })
  }
  const out: Row[] = []
  let burst:
    | { row: Row; scope: string; label: string; count: number; running: boolean; tools: Set<string> }
    | undefined
  for (const entry of [...entries.values()].sort((a, b) => a.time - b.time)) {
    if (!entry.work) {
      burst = undefined
      if (!entry.heading) out.push(entry)
      continue
    }
    if (!burst || burst.scope !== entry.scope || burst.row.actor !== entry.actor) {
      const row = { ...entry }
      out.push(row)
      burst = { row, scope: entry.scope, label: entry.what, count: 0, running: false, tools: new Set() }
    }
    burst.count++
    burst.running ||= !!entry.running
    if (entry.tool) burst.tools.add(entry.tool)
    burst.row.what = burst.label + ' ' + burst.count + '건 · ' + (burst.running ? '진행 중' : '종료')
    burst.row.tool = [...burst.tools].join(' · ')
    burst.row.bubble = entry.bubble
    burst.row.place = entry.place ?? burst.row.place
  }
  return out
}
export function latestQuestion(steps: Step[], messages: Message[]) {
  return (
    steps.findLast((s) => s.timelineKind === 'prompt' && !s.parentSessionID && s.text)?.text ??
    messages.findLast((m) => m.type === 'user')?.text
  )
}
