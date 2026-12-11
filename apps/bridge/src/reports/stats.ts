import { failureDetail, failureKind, type FailureKind } from '@agent-office/opencode-adapter/failure'
import type { Office } from '@agent-office/world'
import { assignmentID, reconstructPlaces, type HistoryStep } from '../history/equipment.js'
import type { Step } from '@agent-office/opencode-adapter'
import { sessionOf } from './aggregate.js'

export type Group = 'tool' | 'equipment' | 'agent' | 'detail'
export interface Call {
  server: string
  tool: string
  agent: string
  equipment: string | null
  at: number
  session: string
  lot?: string
  latency: number | null
  failed: boolean
  message?: string
  failure?: FailureKind
  detailId?: string
}

export function toolCalls(steps: HistoryStep[], office: Office) {
  const missing = new Set(
    steps.filter((s) => s.kind === 'tool.end' && s.equipment === undefined).map(sessionOf),
  )
  const project = new Map<string, ReturnType<typeof reconstructPlaces>>()
  for (const id of missing) project.set(id, reconstructPlaces(office))
  const starts = new Map<string, Step>()
  const calls: Call[] = []
  // Code Mode can report the explanation only on execute, after its nested MCP failure.
  const parentErrors = new Map<string, Step>()
  for (const s of steps) {
    if (s.kind === 'tool.end' && s.tool === 'execute' && s.status === 'failed' && s.stepId)
      parentErrors.set(s.stepId, s)
  }
  for (const s of steps) {
    if (
      s.kind !== 'tool.start' &&
      s.kind !== 'tool.end' &&
      s.kind !== 'delegation' &&
      s.timelineKind !== 'execution'
    )
      continue
    const recovered = project.get(sessionOf(s))?.(s)
    const id = assignmentID(s)
    if (s.kind === 'tool.start') starts.set(id, s)
    if (s.kind !== 'tool.end' || !s.tool) continue
    const start = starts.get(id)
    starts.delete(id)
    // Nested Code Mode results sometimes carry start/end in one native event.
    const measured =
      start && !(s.created === start.created && start.id.replace(/\/\d+$/, '') === s.id.replace(/\/\d+$/, ''))
    const failed = s.status === 'failed'
    const parentError = failed && s.parentCallID && s.parentStep ? parentErrors.get(s.parentStep) : undefined
    const raw = failed ? failureDetail(s) : undefined
    const parentRaw = parentError && failureDetail(parentError)
    const source = !raw && parentError && parentRaw ? parentError : s
    calls.push({
      server: s.server ?? start?.server ?? '',
      tool: s.tool,
      agent: s.agent ?? start?.agent ?? 'unknown',
      equipment: s.equipment !== undefined ? s.equipment : (recovered ?? null),
      session: sessionOf(s),
      lot: s.lot ?? start?.lot,
      at: s.created,
      latency: measured ? Math.max(0, s.created - start.created) : null,
      failed,
      message: raw ?? (parentRaw ? '상위 호출 오류 · ' + parentRaw : undefined),
      failure: failureKind(source),
      detailId: raw || parentRaw ? source.id : undefined,
    })
  }
  return calls
}

export function statistics(calls: Call[], from: number, to: number, group: Group = 'detail') {
  const bins = new Map<string, Call[]>()
  for (const call of calls) {
    if (call.at < from || call.at >= to) continue
    const key =
      group === 'detail'
        ? [call.server, call.tool, call.agent, call.equipment]
        : group === 'tool'
          ? [call.server, call.tool]
          : [call[group]]
    const k = JSON.stringify(key)
    if (!bins.has(k)) bins.set(k, [])
    bins.get(k)!.push(call)
  }
  return [...bins.values()]
    .map((list) => {
      const c = list[0]
      const failed = list.filter((x) => x.failed)
      const last = failed.at(-1)
      const latencies = list.flatMap((c) => (c.latency === null ? [] : [c.latency])).sort((a, b) => a - b)
      const quantile = (fraction: number) => latencies[Math.ceil(fraction * latencies.length) - 1] ?? null
      const trend = Array<number>(8).fill(0)
      for (const item of list) trend[Math.min(7, Math.floor(((item.at - from) / (to - from)) * 8))]++
      return {
        server: group === 'tool' || group === 'detail' ? c.server : '',
        tool: group === 'tool' || group === 'detail' ? c.tool : '',
        agent: group === 'agent' || group === 'detail' ? c.agent : '',
        equipment: group === 'equipment' || group === 'detail' ? c.equipment : null,
        calls: list.length,
        failures: failed.length,
        failureRate: failed.length / list.length,
        p50: quantile(0.5),
        p95: quantile(0.95),
        trend,
        lastFailure: last
          ? { at: last.at, session: last.session, lot: last.lot, message: last.message, failure: last.failure, detailId: last.detailId }
          : null,
      }
    })
    .sort((a, b) => b.calls - a.calls)
}
