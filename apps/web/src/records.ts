import type { Office } from '@agent-office/world/scene'
import type { Display, Message, Step } from './api'
export interface Row {
  id: string
  actor: string
  place?: string | null
  who: string
  what: string
  tool: string
  time: number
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
  const labels: Record<string, string> = {
    prompt: '질문을 받음',
    execution: '조사',
    delegation: '작업 위임',
    usage: '토큰 사용량',
    compaction: '대화 요약',
    error: '오류 발생',
    gap: '연결이 끊긴 구간',
    todo: '할 일 확인',
    session: '대화',
    speech: '답변',
  }
  const phases: Record<string, string> = {
    started: '시작',
    progress: '진행 중',
    completed: '완료',
    failed: '실패',
    cancelled: '취소',
  }
  const rows = new Map<string, Row>(),
    represented = new Set<string>()
  const currentPrompt = steps.findLast((s) => s.timelineKind === 'prompt' && !s.parentSessionID)
  for (const s of steps) {
    if (s.timelineKind === 'usage' || s.timelineKind === 'session' || s === currentPrompt) continue
    const a = scene.assignments.find((a) => a.id === s.stepId && a.session === s.sessionID)
    const actor = a?.actor ?? (s.agent === 'user' ? 'user' : s.agent ? 'agent/' + s.agent : 'cast/leader')
    const activity = a && office?.activities[a.activity]
    const what =
      s.text ||
      (activity ? activity.verb : (labels[s.timelineKind ?? ''] ?? s.tool ?? '작업')) +
        ' ' +
        (phases[s.phase ?? ''] ?? '')
    if (s.messageID && s.text) represented.add(s.messageID)
    const id = s.stepId ?? s.id,
      prior = rows.get(id)
    rows.set(id, {
      id,
      actor,
      place: a?.place,
      who:
        office?.avatars[actor]?.displayName ??
        (actor === 'user' ? '사용자' : actor === 'agent/unknown' ? '담당자' : actor.split('/').at(-1)!),
      what,
      tool: [s.server, s.tool].filter(Boolean).join('.') || (s.childAgent ?? ''),
      time: prior?.time ?? s.created,
    })
  }
  for (const m of messages) {
    for (const tool of m.tools ?? []) {
      if (steps.some((s) => s.messageID === m.id && s.callID === tool.id)) continue
      const id = m.id + '/' + tool.id,
        actor = 'agent/' + (m.agent ?? 'assistant')
      const state =
        (
          { completed: '완료', error: '실패', running: '진행 중', streaming: '준비 중' } as Record<
            string,
            string
          >
        )[tool.status ?? ''] ?? ''
      rows.set(id, {
        id,
        actor,
        who: office?.avatars[actor]?.displayName ?? m.agent ?? '담당자',
        what: '도구 실행 ' + state,
        tool: tool.name,
        time: m.created ?? 0,
      })
    }
    if (!m.text || represented.has(m.id) || steps.some((s) => s.text === m.text && s.sessionID === session))
      continue
    const user = m.type === 'user',
      actor = user ? 'user' : 'agent/' + (m.agent ?? 'assistant')
    rows.set(m.id, {
      id: m.id,
      actor,
      who: user ? '사용자' : (office?.avatars[actor]?.displayName ?? m.agent ?? '담당자'),
      what: m.text,
      tool: '',
      time: m.created ?? 0,
    })
  }
  return [...rows.values()].sort((a, b) => a.time - b.time)
}
export function latestQuestion(steps: Step[], messages: Message[]) {
  return (
    steps.filter((s) => s.timelineKind === 'prompt' && !s.parentSessionID && s.text).at(-1)?.text ??
    messages.filter((m) => m.type === 'user').at(-1)?.text
  )
}
