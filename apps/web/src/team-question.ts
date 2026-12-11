import type { TeamQuestion } from '@agent-office/scene'
import type { Office } from '@agent-office/world/scene'
import type { Step } from './api'

// Project only the root turn's lifetime. The recorded LOT also seeds replay when text is private.
export function teamQuestion(timeline: readonly Step[], office: Office): TeamQuestion | undefined {
  const turns = new Map<string, TeamQuestion>()
  const delegations = new Map<string, Set<string>>()
  const leaderTurns = new Set<string>()
  let latestFinished: TeamQuestion | undefined
  for (const step of timeline) {
    if (!step.lot) continue
    const turn = turns.get(step.lot)
    if (turn && leaderTurns.has(step.lot) && step.partId &&
      ((step.timelineKind === 'session' && step.status === 'started' && step.parentSessionID === step.rootSessionID) ||
        (step.kind === 'delegation' && !step.parentSessionID && step.childSessionID && step.status === 'running')) &&
      turn.partId !== step.partId) {
      turn.partId = step.partId
      turn.startedAt = step.created
    }
    if (turn && (step.kind === 'tool.start' || step.kind === 'tool.end' || step.kind === 'delegation')) {
      const id = step.stepId ?? JSON.stringify([step.sessionID, step.messageID ?? '', step.callID ?? step.id])
      const ids = turn.workIds ??= []
      if (!ids.includes(id)) ids.push(id)
      if (step.kind === 'delegation') {
        const pending = delegations.get(step.lot) ?? new Set<string>()
        if (step.status === 'started' || step.status === 'running') pending.add(id)
        else pending.delete(id)
        delegations.set(step.lot, pending)
      }
    }
    if (step.kind !== 'session.status' || step.parentSessionID ||
      (step.rootSessionID && step.rootSessionID !== step.sessionID)) continue
    if (step.timelineKind === 'prompt' && step.status === 'started') {
      if (step.leaderRouting) leaderTurns.add(step.lot)
      turns.set(step.lot, {
        id: step.lot,
        partId: step.partId ?? (step.leaderRouting ? '' : office.routing.defaultPartId),
        startedAt: step.created,
      })
    } else if (step.timelineKind === 'execution' || step.timelineKind === 'prompt') {
      if (!['succeeded', 'failed', 'cancelled'].includes(step.status ?? '')) continue
      // A native leader yields its execution while parallel subagents work. Their
      // reports wake it for another execution in the same LOT.
      if (turn && !(step.status === 'succeeded' && delegations.get(step.lot)?.size)) {
        latestFinished = { ...turn, finishedAt: step.created }
        turns.delete(step.lot)
        leaderTurns.delete(step.lot)
      }
    }
  }
  return Array.from(turns.values()).at(-1) ?? latestFinished
}
