import type { ServerResponse } from 'node:http'
import { isDeepStrictEqual } from 'node:util'
import { createInterpreter, type Office } from '@agent-office/world'
import type { Step } from '@agent-office/opencode-adapter'
import { failureKind } from '@agent-office/opencode-adapter/failure'
import { publicFailureStep } from './failures.js'

type Fields = Record<string, unknown>
type Change = { path: string[]; value?: unknown; remove?: true; append?: unknown[] }
function fields(v: unknown): v is Fields {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
function changes(previous: Fields, next: Fields): Change[] {
  const patch: Change[] = []
  const visit = (a: unknown, b: unknown, path: string[]) => {
    if (isDeepStrictEqual(a, b)) return
    if (fields(a) && fields(b)) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (Object.hasOwn(b, k)) visit(a[k], b[k], [...path, k])
        else patch.push({ path: [...path, k], remove: true })
      }
    } else if (
      Array.isArray(a) &&
      Array.isArray(b) &&
      b.length > a.length &&
      isDeepStrictEqual(a, b.slice(0, a.length))
    ) {
      patch.push({ path, append: b.slice(a.length) })
    } else patch.push({ path, value: b })
  }
  visit(previous, next, [])
  return patch
}
function timeline(input: Step) {
  const step = publicFailureStep(input)
  const {
    id,
    kind,
    sessionID,
    created,
    parentSessionID,
    partId,
    leaderRouting,
    rootSessionID,
    messageID,
    callID,
    parentCallID,
    agent,
    childAgent,
    childSessionID,
    server,
    tool,
    status,
    text,
    tokens,
    lot,
    todo,
    stepId,
    phase,
    timelineKind,
    resultChars,
    failure,
    evidence,
  } = step
  return {
    id,
    kind,
    sessionID,
    created,
    parentSessionID,
    partId,
    leaderRouting,
    rootSessionID,
    messageID,
    callID,
    parentCallID,
    agent,
    childAgent,
    childSessionID,
    server,
    tool,
    status,
    text,
    lot,
    stepId,
    phase,
    timelineKind,
    resultChars,
    failure,
    hasErrorDetail: step.hasErrorDetail || undefined,
    evidence: evidence?.input ? { input: evidence.input } : undefined,
    tokens: tokens && {
      input: tokens.input,
      output: tokens.output,
      reasoning: tokens.reasoning,
      cache: { read: tokens.cache?.read, write: tokens.cache?.write },
    },
    todo: todo?.map((t) => ({ status: t.status })),
  }
}
function send(res: ServerResponse, frame: string) {
  if (res.writableLength > 1024 * 1024) {
    res.destroy()
    return
  }
  res.write(frame)
}
export class Feed {
  private interpreter: ReturnType<typeof createInterpreter>
  private promotionTimer?: NodeJS.Timeout
  private sampledThrough = -Infinity
  private history: Step[] = []
  private openCalls = new Map<string, Step>()
  private openExecutions = new Map<string, Step>()
  private missingAgents: string[] = []
  private agentRegistry = { missing: 0, revision: 0 }
  private visible: Fields
  private sequence = Date.now() * 1000
  private ring: { seq: number; frame: string }[] = []
  private clients = new Set<ServerResponse>()
  constructor(private office: Office) {
    this.interpreter = createInterpreter(office)
    this.visible = this.project()
  }
  private project() {
    const scene = this.interpreter.snapshot()
    const recent = new Set(this.history.map(step => step.id))
    const active = [...this.openExecutions.values(), ...this.openCalls.values()].filter(step => !recent.has(step.id))
    return structuredClone({
      ...scene,
      agentRegistry: this.agentRegistry,
      chat: this.office.display.shareText ? scene.chat : [],
      timeline: [...active, ...this.history].map(timeline),
    })
  }
  setMissingAgents(ids: string[]) {
    if (isDeepStrictEqual(this.missingAgents, ids)) return
    this.missingAgents = ids
    this.agentRegistry = { missing: ids.length, revision: this.agentRegistry.revision + 1 }
    this.publishChanges()
  }
  tools() {
    const seen = new Map<string, { server: string | null; tool: string; description: string }>()
    for (const { tool, server, description } of this.history) {
      if (tool)
        seen.set(JSON.stringify([server, tool]), {
          tool,
          server: server ?? null,
          description: description ?? '',
        })
    }
    return [...seen.values()]
  }
  snapshot() {
    return { sequence: this.sequence, scene: this.visible }
  }
  private publish(type: string, data: unknown) {
    this.sequence++
    const frame = this.frame(type, data)
    this.ring.push({ seq: this.sequence, frame })
    if (this.ring.length > 512) this.ring.shift()
    for (const client of this.clients) send(client, frame)
  }
  private frame(type: string, data: unknown) {
    return (
      'id: ' +
      this.sequence +
      '\nevent: ' +
      type +
      '\ndata: ' +
      JSON.stringify({ sequence: this.sequence, ...(data as Fields) }) +
      '\n\n'
    )
  }
  private retain(step: Step): Step {
    if (this.office.display.shareText && !(step.timelineKind === 'prompt' && step.parentSessionID))
      return step
    const { text: _, errorMessage: _error, evidence: _evidence, todo, ...visible } = step
    return { ...visible, failure: failureKind(step, false), todo: todo?.map((t) => ({ status: t.status })) }
  }
  private rebuild() {
    this.sampledThrough = -Infinity
    this.interpreter = createInterpreter(this.office)
    const recent = new Set(this.history.map((step) => step.id))
    for (const start of this.openCalls.values())
      if (!recent.has(start.id)) this.interpreter.apply(publicFailureStep(start))
    for (const step of this.history) this.interpreter.apply(publicFailureStep(step))
  }
  private schedulePromotion() {
    clearTimeout(this.promotionTimer)
    const deadline = this.interpreter.nextDeadline()
    if (!Number.isFinite(deadline)) return
    this.promotionTimer = setTimeout(() => {
      this.sampledThrough = deadline
      this.interpreter.advanceTime(deadline)
      this.publishChanges()
      this.schedulePromotion()
    }, Math.max(0, deadline - Date.now()))
    this.promotionTimer.unref()
  }
  private publishChanges() {
    const next = this.project()
    const patch = changes(this.visible, next)
    this.visible = next
    if (patch.length) this.publish('delta', { patch })
    return next
  }
  apply(input: Step) {
    const step = this.retain(input)
    if (step.timelineKind === 'execution') {
      if (step.status === 'started' || step.status === 'running') this.openExecutions.set(step.sessionID, step)
      else this.openExecutions.delete(step.sessionID)
    } else if (step.timelineKind === 'session' && step.status === 'cancelled') {
      this.openExecutions.delete(step.sessionID)
    }
    const key = JSON.stringify([
      step.sessionID,
      step.stepId ?? step.messageID,
      step.stepId ?? step.callID ?? step.id,
    ])
    if (step.kind === 'tool.start' || (step.kind === 'delegation' && step.status === 'started'))
      this.openCalls.set(key, step)
    const start = this.openCalls.get(key)
    if (start && step.kind === 'tool.detail' && step.evidence?.input)
      this.openCalls.set(key, { ...start, evidence: step.evidence })
    if (
      step.kind === 'tool.end' ||
      (step.kind === 'delegation' && ['succeeded', 'failed', 'cancelled'].includes(step.status ?? ''))
    ) {
      if (start && !this.history.some(event => event.id === start.id)) this.history.unshift(start)
      this.openCalls.delete(key)
    }
    if (step.kind === 'error' || step.timelineKind === 'execution' && failureKind(step)) {
      for (const [id, start] of this.openCalls)
        if (start.sessionID === step.sessionID) this.openCalls.delete(id)
    }
    this.history.push(step)
    if (this.history.length > 1024) {
      this.history = this.history.slice(-512)
      this.rebuild()
    } else if (step.created < this.sampledThrough) this.rebuild()
    else this.interpreter.apply(publicFailureStep(step))
    const next = this.publishChanges()
    this.schedulePromotion()
    if (step.kind === 'tool.end') {
      const id = step.stepId ?? JSON.stringify([step.sessionID, step.messageID ?? '', step.callID ?? step.id])
      return next.assignments.find((assignment) => assignment.id === id)?.place ?? null
    }
  }
  update(office: Office) {
    this.office = office
    this.history = this.history.map((step) => this.retain(step))
    for (const [key, step] of this.openCalls) this.openCalls.set(key, this.retain(step))
    for (const [key, step] of this.openExecutions) this.openExecutions.set(key, this.retain(step))
    this.rebuild()
    this.visible = this.project()
    this.schedulePromotion()
    this.ring = []
    this.publish('snapshot', { scene: this.visible })
  }
  attach(res: ServerResponse, cursor: string | undefined) {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    })
    res.flushHeaders()
    const seq = cursor && /^\d+$/.test(cursor) ? Number(cursor) : -1
    const first = this.ring[0]?.seq ?? this.sequence + 1
    if (seq < first - 1 || seq > this.sequence) send(res, this.frame('snapshot', { scene: this.visible }))
    else for (const item of this.ring) if (item.seq > seq) send(res, item.frame)
    this.clients.add(res)
    const timer = setInterval(() => send(res, ': heartbeat\n\n'), 15000)
    timer.unref()
    res.once('close', () => {
      clearInterval(timer)
      this.clients.delete(res)
    })
  }
  close() {
    clearTimeout(this.promotionTimer)
    for (const client of this.clients) client.end()
    this.clients.clear()
  }
}
