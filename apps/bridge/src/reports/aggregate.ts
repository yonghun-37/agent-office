import type { Step } from '@agent-office/opencode-adapter'
import { failureDetail, failureKind, type FailureKind } from '@agent-office/opencode-adapter/failure'
import { reportArtifacts } from '../artifacts/report.js'
import { periodBounds } from '../history/dates.js'

export const sessionOf = (step: Step) => step.rootSessionID ?? step.sessionID
const root = (s: Step) => sessionOf(s) === s.sessionID && !s.parentSessionID
const lotKey = (s: Step) => JSON.stringify([sessionOf(s), s.lot])
export interface Entry {
  session: string
  lot?: string
  at: number
  text?: string
}
export interface FailureEntry extends Omit<Entry, 'text'> {
  status: string
  failure?: FailureKind
  detailId?: string
}
export interface Investigation {
  session: string
  lot?: string
  started: number
  ended: number
}
const entry = (s: Step): Entry => ({ session: sessionOf(s), lot: s.lot, at: s.created, text: s.text })

export function aggregate(steps: Step[], date: string, period: 'day' | 'week' | 'conversation' = 'day') {
  const { from, to } = period === 'conversation' ? { from: -Infinity, to: Infinity } : periodBounds(date, period)
  const inside = (stamp: number) => stamp >= from && stamp < to
  const questions: Entry[] = []
  const failures: FailureEntry[] = []
  const work = new Map<string, { agent: string; steps: number; calls: number; sessions: Set<string> }>()
  const investigations = new Map<string, Investigation>()
  const lastAnswer = new Map<string, Entry>()
  const confirmed = new Map<string, Entry>()
  const lastMessage = new Map<string, string | undefined>()
  const failedRuns = new Set<string>()
  const nativeId = (step: Step) => step.id.replace(/\/\d+$/, '')
  const companionErrors = new Map(steps.filter(step => step.kind === 'error' && failureDetail(step))
    .map(step => [nativeId(step), step]))
  for (const s of steps) {
    if (s.id.startsWith('artifact/')) continue
    const key = lotKey(s)
    const session = sessionOf(s)
    // Session creation and deletion may be days away from the investigation itself.
    if (s.lot || (s.timelineKind !== 'session' && s.timelineKind !== 'gap')) {
      const lot = investigations.get(key) ?? { session, lot: s.lot, started: s.created, ended: s.created }
      lot.ended = s.created
      investigations.set(key, lot)
    }
    if (root(s) && s.kind === 'text') {
      const answer = entry(s),
        previous = lastAnswer.get(key)
      if (s.messageID && s.messageID === lastMessage.get(key) && previous?.text && answer.text)
        answer.text = previous.text + '\n' + answer.text
      lastAnswer.set(key, answer)
      lastMessage.set(key, s.messageID)
    }
    if (root(s) && s.timelineKind === 'execution') {
      if (s.status === 'started') {
        lastAnswer.delete(key)
        lastMessage.delete(key)
      }
      if (s.status === 'succeeded' && lastAnswer.has(key)) confirmed.set(key, lastAnswer.get(key)!)
    }
    if (!inside(s.created)) continue
    if (root(s) && s.timelineKind === 'prompt' && (s.phase === 'started' || s.status === 'started'))
      questions.push(entry(s))
    if (s.agent !== 'user' && s.agent && (s.timelineKind !== 'session' || s.kind.startsWith('tool.'))) {
      const w = work.get(s.agent) ?? { agent: s.agent, steps: 0, calls: 0, sessions: new Set<string>() }
      w.steps++
      if (s.kind === 'tool.end') w.calls++
      w.sessions.add(session)
      work.set(s.agent, w)
    }
    if (
      s.kind !== 'tool.detail' &&
      !(s.kind === 'session.status' && s.timelineKind === 'session') &&
      (s.status === 'failed' || s.status === 'cancelled' || s.kind === 'error')
    ) {
      // The normalizer emits a companion error for a failed execution.
      const nativeID = nativeId(s)
      if (s.kind === 'error' && failedRuns.has(nativeID)) continue
      if (s.timelineKind === 'execution') failedRuns.add(nativeID)
      const source = s.timelineKind === 'execution' && !failureDetail(s) ? companionErrors.get(nativeID) ?? s : s
      failures.push({
        session, lot: s.lot, at: s.created,
        status: s.status ?? s.phase ?? 'failed',
        failure: failureKind(source),
        detailId: failureDetail(source) ? source.id : undefined,
      })
    }
  }
  const lots = [...investigations.values()].filter((l) => l.ended >= from && l.started < to && l.lot)
  const longest = [...investigations.values()]
    .filter((l) => l.ended >= from && l.started < to)
    .map((l) => ({ ...l, durationMs: l.ended - l.started }))
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, 10)
  const conclusions = [...confirmed.values()].filter((v) => inside(v.at))
  const agents = [...work.values()]
    .map((w) => ({ ...w, sessions: [...w.sessions] }))
    .sort((a, b) => b.calls - a.calls || b.steps - a.steps)
  return { date, period, questions, lots, agents, conclusions, failures, longest, artifacts: reportArtifacts(steps, from, to) }
}

export type Report = ReturnType<typeof aggregate>
