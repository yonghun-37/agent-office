import { captureToolEvidence, evidenceExcerpt, type ToolEvidence } from './evidence.js'
import { openCodeFailure, type FailureKind } from './failure.js'
import { mutationPaths } from './artifact-paths.js'
import { modelRef, number, object, string, tokenTotal } from './protocol.js'

export type Phase = 'started' | 'progress' | 'completed' | 'failed' | 'cancelled'
export interface Usage {
  input: number
  output: number
  reasoning: number
  cache: { read: number; write: number }
}
// Retain only the presence of manufacturing context. SQL and argument values
// stay behind the evidence-sharing boundary.
export function namesFabContext(value: unknown): boolean {
  if (typeof value === 'string')
    return /(?:^|[^a-z0-9])(?:eqp|equipment|machine|lot|line)(?:id|no|name)?(?:$|[^a-z])/i.test(value) ||
      /설비|장비|로트|라인|\b(?:[cs]\.pkg|(?:pkg|hbm|met|rt)-[a-z0-9]+)\b/i.test(value);
  return !!value && typeof value === 'object' && Object.entries(value).some(
    ([key, entry]) => namesFabContext(key) || namesFabContext(entry));
}

export interface Step {
  id: string
  kind:
    | 'tool.start'
    | 'tool.end'
    | 'tool.detail'
    | 'delegation'
    | 'text'
    | 'todo'
    | 'session.status'
    | 'error'
    | 'usage'
  sessionID: string
  created: number
  evidence?: ToolEvidence
  fabContext?: boolean
  artifactPaths?: string[]
  directory?: string
  agent?: string
  childAgent?: string
  parentSessionID?: string
  partId?: string
  leaderRouting?: boolean
  messageID?: string
  callID?: string
  parentCallID?: string
  tool?: string
  server?: string
  description?: string
  text?: string
  status?: string
  stepId?: string
  timelineKind?: TimelineStep['kind']
  phase?: TimelineStep['phase']
  parentStep?: string
  resultChars?: number
  errorMessage?: string
  failure?: FailureKind
  tokens?: Usage
  todo?: { status: string; content?: string }[]
  childSessionID?: string
  inboxID?: string
  lot?: string
  rootSessionID?: string
}

interface TimelineStep {
  scope: string
  rootSession: string
  session: string
  lot?: string
  stepId: string
  parentStep?: string
  nativeEventId?: string
  actor?: string
  caller?: string
  recipient?: string
  time: number
  kind:
    | 'session'
    | 'prompt'
    | 'execution'
    | 'delegation'
    | 'tool'
    | 'speech'
    | 'compaction'
    | 'gap'
    | 'todo'
    | 'usage'
    | 'error'
  phase: Phase
  tool?: string
  server?: string
  publicText?: string
  leaderRouting?: boolean
  observedModel?: string
  metrics?: { total?: number; completed?: number; tokens?: number }
  todos?: Step['todo']
  evidence?: ToolEvidence
  fabContext?: boolean
  artifactPaths?: string[]
  childID?: string
  hookCallId?: string
}
interface KnownSession {
  id: string
  partId?: string
  parentID?: string
  agent?: string
}
const states = {
  started: 'started',
  progress: 'running',
  completed: 'succeeded',
  failed: 'failed',
  cancelled: 'cancelled',
} as const
const terminal = (p: Phase) => p === 'completed' || p === 'failed' || p === 'cancelled'

/** State belongs to one registered location and one observer, including across reconnects. */
export class StepNormalizer {
  private readonly sessions = new Map<string, KnownSession>()
  private readonly active = new Map<string, string>()
  private readonly parts = new Map<string, string>()
  private readonly pending = new Map<string, string>()
  private readonly childOwner = new Map<string, { lot?: string; step?: string }>()
  private readonly run = new Map<string, string>()
  private readonly compactions = new Map<string, string>()
  private readonly mutationTargets = new Map<string, string[]>()
  private readonly inputs = new Map<string, ToolEvidence>()
  private readonly returns = new Map<string, { step?: string; lot?: string; child: string; recipient?: string; evidence?: ToolEvidence }>()
  private readonly names = new Map<string, string>()
  private readonly phases = new Map<string, Phase>()
  private readonly seen = new Set<string>()
  private readonly maxSeen = 16384
  private readonly scope: string
  private servers: readonly string[] = []
  private readonly publicText: boolean
  private readonly plugin: boolean
  constructor(servers?: string[], plugin?: boolean)
  constructor(scope: string, servers: readonly string[], publicText?: boolean)
  constructor(
    scopeOrServers: string | string[] = [],
    config: boolean | readonly string[] = false,
    publicText = false,
  ) {
    this.scope = typeof scopeOrServers === 'string' ? scopeOrServers : 'opencode'
    const servers =
      typeof scopeOrServers === 'string' ? (Array.isArray(config) ? config : []) : scopeOrServers
    this.setServers(servers)
    this.publicText = typeof scopeOrServers === 'string' ? publicText : true
    this.plugin = config === true
  }
  setServers(servers: readonly string[]) {
    this.servers = [...servers].sort((a, b) => b.length - a.length)
  }
  seedSession(id: string, agent?: string, parentID?: string, metadata?: unknown) {
    const prior = this.sessions.get(id)
    parentID ??= prior?.parentID
    // Native children inherit a snapshot of the parent's session metadata. A child
    // can start before the parent tool acknowledges it, or outlive the parent's log.
    const history = object(metadata)['agent-office-routing']
    const inherited = parentID && Array.isArray(history) && string(object(history.at(-1)).partId)
    const parentLot = parentID && (this.childOwner.get(parentID)?.lot ?? this.active.get(parentID))
    if (parentLot && !this.childOwner.has(id)) this.childOwner.set(id, { lot: parentLot })
    const partId = prior?.partId ?? (inherited || (parentLot && this.parts.get(parentLot)))
    this.register({ id, agent: agent ?? prior?.agent, parentID, partId })
  }
  register(s: KnownSession) {
    this.sessions.set(s.id, s)
  }
  has(id: string) {
    return this.sessions.has(id)
  }
  root(id: string): string | undefined {
    const seen = new Set<string>()
    let session = this.sessions.get(id)
    while (session?.parentID) {
      if (seen.has(session.id)) return
      seen.add(session.id)
      session = this.sessions.get(session.parentID)
    }
    return session?.id
  }
  toolIdentity(name: string) {
    const qualified = name.replace(/^tools\./, '')
    for (const server of this.servers) {
      const prefix = server.replace(/[^a-zA-Z0-9_-]/g, '_')
      for (const sep of ['.', '_', ':'])
        if (qualified.startsWith(prefix + sep)) return { server, tool: qualified.slice(prefix.length + 1) }
    }
    return { tool: qualified.replace(/^opencode\./, '') }
  }
  apply(value: unknown): TimelineStep[] {
    const e = object(value),
      d = object(e.data),
      session = string(d.sessionID),
      eid = string(e.id),
      type = string(e.type)
    if (!type || !eid || !session || !this.sessions.has(session) || this.seen.has(eid)) return []
    this.seen.add(eid)
    if (this.seen.size > this.maxSeen) this.seen.delete(this.seen.values().next().value!)
    const s = this.sessions.get(session)!,
      root = this.root(session)
    if (!root) return []
    const output: TimelineStep[] = []
    let lot = s.parentID ? this.childOwner.get(session)?.lot : this.active.get(session)
    const basic = {
      scope: this.scope,
      rootSession: root,
      session,
      actor: s.agent,
      nativeEventId: eid,
      time: number(e.created) ?? 0,
    }
    const emit = (
      kind: TimelineStep['kind'],
      phase: Phase,
      stepId: string,
      extra: Partial<TimelineStep> = {},
    ) => {
      const old = this.phases.get(stepId)
      if (old && (terminal(old) || (old === phase && phase !== 'progress'))) return
      this.phases.set(stepId, phase)
      if (this.phases.size > this.maxSeen) this.phases.delete(this.phases.keys().next().value!)
      output.push({
        ...basic,
        lot,
        parentStep: this.childOwner.get(session)?.step,
        kind,
        phase,
        stepId,
        ...extra,
      })
    }
    const msg = string(d.assistantMessageID),
      call = string(d.id),
      inbox = string(d.inboxID)
    const key = JSON.stringify([session, msg, call])
    const item = object(d.item),
      payload = object(item.payload),
      metadata = object(d.metadata)
    if (type === 'session.created') {
      emit('session', 'started', session)
    } else if (type === 'session.agent.selected') {
      s.agent = string(d.agent) ?? s.agent
    } else if (type === 'session.deleted') {
      emit('session', 'cancelled', session)
      this.sessions.delete(session)
      this.active.delete(session)
      this.childOwner.delete(session)
      this.run.delete(session)
      this.compactions.delete(session)
    } else if (type === 'session.inbox.enqueued' && inbox && item.type === 'user' && !s.parentID) {
      lot = root + ':' + inbox
      const part = string(object(payload.metadata)['agent-office-part'])
      if (part) {
        this.parts.set(lot, part)
        if (this.parts.size > this.maxSeen) this.parts.delete(this.parts.keys().next().value!)
      }
      this.pending.set(inbox, lot)
      emit('prompt', 'started', lot, {
        actor: 'user',
        leaderRouting: object(payload.metadata)['agent-office-leader-routing'] === true,
        publicText: this.publicText ? string(payload.text) : undefined,
      })
    } else if (type === 'session.inbox.enqueued' && item.type === 'synthetic') {
      const report = object(payload.metadata),
        child = string(report.childID)
      if (report.source === 'subagent' && child) {
        const owner = this.childOwner.get(child)
        lot = owner?.lot ?? lot
        const partial = string(payload.text)?.startsWith(
          '<subagent sessionID="' + child + '" state="running" ',
        )
        const phase = partial
          ? 'progress'
          : (
              {
                running: 'progress',
                error: 'failed',
                failed: 'failed',
                cancelled: 'cancelled',
                completed: 'completed',
              } as Record<string, Phase>
            )[String(report.state)]
        const recipient = this.sessions.get(child)?.agent ?? string(report.agent)
        if (owner?.step && phase) emit('delegation', phase, owner.step, { recipient })
        if (inbox && phase) {
          this.returns.set(inbox, { step: owner?.step, lot, child, recipient,
            evidence: this.publicText ? { output: evidenceExcerpt(payload.text), observed: basic.time } : undefined })
          if (this.returns.size > this.maxSeen) this.returns.delete(this.returns.keys().next().value!)
        }
      }
    } else if (type === 'session.inbox.delivered' && inbox && this.returns.has(inbox)) {
      const receipt = this.returns.get(inbox)!
      this.returns.delete(inbox)
      lot = receipt.lot
      emit('session', 'completed', session + ':receipt:' + inbox, {
        recipient: receipt.recipient, childID: receipt.child, parentStep: receipt.step, evidence: receipt.evidence,
      })
    } else if (type === 'session.inbox.cancelled' && inbox && this.returns.has(inbox)) {
      this.returns.delete(inbox)
    } else if (type === 'session.inbox.delivered' && inbox && this.pending.has(inbox)) {
      this.active.set(session, this.pending.get(inbox)!)
      this.pending.delete(inbox)
    } else if (type === 'session.inbox.cancelled' && inbox && this.pending.has(inbox)) {
      lot = this.pending.get(inbox)
      this.pending.delete(inbox)
      emit('prompt', 'cancelled', lot!)
    } else if (type.startsWith('session.execution.')) {
      const state = type.slice('session.execution.'.length)
      if (state === 'started') this.run.set(session, eid)
      const id = this.run.get(session) ?? eid
      const phase = (
        { started: 'started', succeeded: 'completed', failed: 'failed', interrupted: 'cancelled' } as Record<
          string,
          Phase
        >
      )[state]
      if (phase) emit('execution', phase, session + ':run:' + id)
      if (phase === 'failed') emit('error', 'failed', eid + ':error')
    } else if (type.startsWith('session.step.')) {
      if (d.agent && typeof d.agent === 'string') s.agent = d.agent
      const tokens = tokenTotal(d.tokens),
        model = modelRef(d.model)
      if (tokens !== undefined) emit('usage', 'completed', session + ':usage:' + msg, { metrics: { tokens } })
      if (model)
        emit('session', 'progress', session + ':model:' + msg, {
          observedModel: model.providerID + '/' + model.id,
          actor: s.agent,
        })
      if (type === 'session.step.failed') emit('error', 'failed', session + ':error:' + msg)
    } else if (type.startsWith('session.text.') && msg && typeof d.ordinal === 'number') {
      const phase = (
        {
          'session.text.started': 'started',
          'session.text.ended': 'completed',
          'session.text.delta': 'progress',
        } as Record<string, Phase>
      )[type]
      if (phase)
        emit('speech', phase, JSON.stringify([session, msg, d.ordinal]), {
          publicText: this.publicText ? string(d.text ?? d.delta) : undefined,
        })
    } else if (type.startsWith('session.compaction.')) {
      if (type.endsWith('.started')) this.compactions.set(session, eid)
      const phase = (
        {
          'session.compaction.started': 'started',
          'session.compaction.ended': 'completed',
          'session.compaction.failed': 'failed',
        } as Record<string, Phase>
      )[type]
      if (phase) emit('compaction', phase, session + ':compact:' + (this.compactions.get(session) ?? eid))
    } else if (type.startsWith('session.tool.') && msg && call) {
      if (type === 'session.tool.input.started' && typeof d.name === 'string') this.names.set(key, d.name)
      const name = this.names.get(key)
      if (!name) return output
      const tool = this.toolIdentity(name),
        args = object(d.input)
      if (this.publicText && type === 'session.tool.called') {
        this.inputs.set(key, { ...captureToolEvidence(tool.tool, tool.server, d.input, undefined), observed: basic.time })
        if (this.inputs.size > this.maxSeen) this.inputs.delete(this.inputs.keys().next().value!)
      }
      if (this.publicText && !tool.server && type === 'session.tool.called') {
        const paths = mutationPaths(tool.tool, args)
        if (paths.length) this.mutationTargets.set(key, paths)
        if (this.mutationTargets.size > this.maxSeen)
          this.mutationTargets.delete(this.mutationTargets.keys().next().value!)
      }
      const delegated = tool.tool === 'subagent'
      const child = string(metadata.sessionID)
      if (delegated && child && metadata.status === 'running') this.childOwner.set(child, { step: key, lot })
      const todo = (input: unknown, id: string) => {
        const list = object(input).todos
        if (Array.isArray(list)) {
          const todos = list
            .map(object)
            .flatMap((t) =>
              typeof t.status === 'string'
                ? [{ status: t.status, content: this.publicText ? string(t.content) : undefined }]
                : [],
            )
          emit('todo', 'completed', id + ':todo', {
            todos,
            metrics: { total: list.length, completed: todos.filter((t) => t.status === 'completed').length },
          })
        }
      }
      if (tool.tool === 'todowrite' && type === 'session.tool.called') todo(args, key)
      const fabContext = tool.tool !== 'execute' && namesFabContext(d.input)
      if (type === 'session.tool.called' && !delegated && (fabContext || this.inputs.has(key)))
        emit('tool', 'progress', key, { ...tool, fabContext: fabContext || undefined, evidence: this.inputs.get(key) })
      if (type === 'session.tool.called' && delegated)
        emit('delegation', 'progress', key, { ...tool, caller: basic.actor, recipient: string(args.agent) })
      const phase: Phase | undefined =
        type === 'session.tool.input.started'
          ? 'started'
          : type === 'session.tool.failed'
            ? 'failed'
            : type === 'session.tool.success'
              ? metadata.error === true
                ? 'failed'
                : delegated && this.childOwner.has(child ?? '')
                  ? 'progress'
                  : 'completed'
              : undefined
      if (tool.tool === 'execute' && Array.isArray(metadata.toolCalls))
        metadata.toolCalls.forEach((v, i) => {
          const row = object(v),
            nestedName = string(row.tool)
          const p = (
            {
              running: 'started',
              completed: 'completed',
              error: 'failed',
              interrupted: 'cancelled',
            } as Record<string, Phase>
          )[String(row.status)]
          if (nestedName && p) {
            const inner = this.toolIdentity(nestedName),
              id = key + ':' + i
            if (terminal(p) && !this.phases.has(id))
              emit('tool', 'started', id, { ...inner, parentStep: key, fabContext: namesFabContext(row.input) || undefined })
            const paths =
              this.publicText && !inner.server && p === 'completed'
                ? mutationPaths(inner.tool, row.input, row.metadata)
                : []
            emit('tool', p, id, {
              ...inner, fabContext: namesFabContext(row.input) || undefined,
              parentStep: key,
              evidence: this.publicText
                ? captureToolEvidence(inner.tool, inner.server, row.input, terminal(p) ? row.output ?? row.content ?? row.error : undefined)
                : undefined,
              artifactPaths: paths.length ? paths : undefined,
            })
            if (inner.tool === 'todowrite') todo(row.input, id)
          }
        })
      if (phase) {
        const paths =
          this.publicText && !tool.server && phase === 'completed'
            ? mutationPaths(tool.tool, {}, metadata)
            : []
        const destinations =
          phase === 'completed' ? (paths.length ? paths : this.mutationTargets.get(key)) : undefined
        const done = type === 'session.tool.success' || type === 'session.tool.failed'
        let evidence: ToolEvidence | undefined
        if (this.publicText && done) {
          const stored = this.inputs.get(key)
          const result = captureToolEvidence(tool.tool, tool.server, undefined, d.content ?? d.output ?? d.error)
          evidence = { ...stored, output: stored?.output ?? result.output,
            resources: [...new Set([...(stored?.resources ?? []), ...(result.resources ?? [])])] }
        }
        emit(delegated ? 'delegation' : 'tool', phase, key, { ...tool, artifactPaths: destinations, evidence })
      }
      if (type === 'session.tool.success' || type === 'session.tool.failed') {
        this.inputs.delete(key)
        this.names.delete(key)
        this.mutationTargets.delete(key)
      }
    } else if (
      type === 'rpc.agent-office-observer.hook' &&
      typeof d.callID === 'string' &&
      typeof d.tool === 'string'
    ) {
      // Supplemental evidence is keyed separately from counted native tool rows.
      // No native parent/ordinal is promised for concurrent Code Mode executions.
      emit('session', 'progress', JSON.stringify([session, d.messageID, d.callID, 'hook']), {
        ...this.toolIdentity(d.tool),
        hookCallId: d.callID,
      })
    }
    return output
  }
  normalize(input: unknown): Step[] {
    const e = object(input),
      d = object(e.data),
      sessionID = string(d.sessionID),
      type = string(e.type)
    if (!sessionID || !type || typeof e.id !== 'string') return []
    if (type.startsWith('rpc.') && !this.plugin) return []
    if (!this.has(sessionID) || type === 'session.created' || type === 'session.step.started')
      this.seedSession(sessionID, string(d.agent), string(d.parentID), d.metadata)
    const projected = this.apply(input)
    const steps: Step[] = []
    for (const item of projected) {
      let kind: Step['kind']
      if (item.hookCallId) kind = 'tool.detail'
      else if (item.kind === 'tool') kind = item.phase === 'progress' ? 'tool.detail' : item.phase === 'started' ? 'tool.start' : 'tool.end'
      else if (item.kind === 'speech') {
        if (item.phase === 'progress') continue
        kind = item.phase === 'completed' ? 'text' : 'session.status'
      } else if (
        item.kind === 'delegation' ||
        item.kind === 'todo' ||
        item.kind === 'error' ||
        item.kind === 'usage'
      )
        kind = item.kind
      else kind = 'session.status'
      const childID = item.childID ??
        string(object(d.metadata).sessionID) ??
        string(object(object(object(d.item).payload).metadata).childID)
      const step: Step = {
        kind,
        id: e.id + '/' + steps.length,
        sessionID,
        created: item.time,
        directory: string(object(e.location).directory),
        agent: item.actor,
        parentSessionID: this.sessions.get(sessionID)?.parentID,
        childAgent: item.recipient ?? (childID ? this.sessions.get(childID)?.agent : undefined),
        childSessionID: childID,
        messageID: string(d.assistantMessageID) ?? string(d.messageID),
        callID: item.hookCallId ?? string(d.id),
        stepId: item.stepId,
        timelineKind: item.kind,
        phase: item.phase,
        parentStep: item.parentStep,
        tool: item.tool,
        server: item.server,
        status: states[item.phase],
        text: item.kind === 'speech' && item.phase === 'started' ? undefined : item.publicText,
        lot: item.lot,
        rootSessionID: item.rootSession,
        inboxID: string(d.inboxID),
      }
      const partId = (item.lot && this.parts.get(item.lot)) || this.sessions.get(sessionID)?.partId
      if (item.leaderRouting) step.leaderRouting = true
      if (item.fabContext) step.fabContext = true
      if (partId) step.partId = partId
      if (item.evidence) step.evidence = item.evidence
      if (item.childID) step.id = 'artifact/receipt/' + step.id
      if (item.artifactPaths?.length) step.artifactPaths = item.artifactPaths
      if (item.todos) step.todo = item.todos
      if (kind === 'usage') step.tokens = d.tokens as Usage
      if (kind === 'tool.detail') {
        step.status = string(d.status) ?? step.status
        step.parentCallID = string(d.parentCallID)
        if (typeof d.resultChars === 'number') step.resultChars = d.resultChars
      }
      if (kind === 'tool.end' && (!item.parentStep || !item.stepId.startsWith(item.parentStep + ':'))) {
        const meta = object(d.metadata),
          error = object(d.error)
        if (error.type === 'aborted') step.status = 'cancelled'
        if (
          item.tool === 'shell' &&
          ((typeof meta.exit === 'number' && meta.exit !== 0) || meta.timeout || meta.signal)
        )
          step.status = 'failed'
      }
      if (
        (kind === 'tool.start' || kind === 'tool.end') &&
        item.parentStep &&
        item.stepId.startsWith(item.parentStep + ':')
      ) {
        step.parentCallID = step.callID
        step.callID = item.stepId
      }
      if (step.status === 'failed' || step.status === 'cancelled') {
        const nested = item.parentStep && item.stepId.startsWith(item.parentStep + ':')
        const rows = object(d.metadata).toolCalls
        const index = nested ? Number(item.stepId.slice(item.parentStep!.length + 1)) : -1
        const row = Array.isArray(rows) && index >= 0 ? object(rows[index]) : d
        const failureContent =
          !nested && object(d.metadata).error === true && Array.isArray(d.content)
            ? d.content.find((part) => object(part).type === 'text')
            : undefined
        const { kind, message } = openCodeFailure(row.error,
          (nested ? string(row.output) : string(d.message)) ?? string(object(failureContent).text))
        step.failure = step.status === 'cancelled' ? 'cancelled' : kind
        if (this.publicText && message) step.errorMessage = evidenceExcerpt(message)?.slice(0, 1000)
      }
      steps.push(step)
    }
    return steps
  }
}
