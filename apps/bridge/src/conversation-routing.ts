import { OpenCodeError, type OpenCodeClient, type Session, type Step } from '@agent-office/opencode-adapter'
import { failureText } from '@agent-office/opencode-adapter/failure'
import { sameDirectory } from '@agent-office/opencode-adapter/files'
import type { Office } from '@agent-office/world'
import { routeQuestion, routingMode, type RoutingDecision } from '@agent-office/world/routing'
import { HttpError, isObject } from './transport.js'

const key = 'agent-office-routing'
const originalAgent = 'agent-office-original-agent'
const leaderAdmission = 'agent-office-leader'
type Entry = RoutingDecision & { created: number; childSessionId?: string }
export const newConversationMetadata = { 'agent-office': true, [key]: [] }

export function routingHistory(session: Session): Entry[] {
  const raw = session.metadata?.[key]
  if (!Array.isArray(raw)) return []
  return raw.flatMap((value) => {
    if (
      !isObject(value) ||
      typeof value.partId !== 'string' ||
      typeof value.created !== 'number' ||
      !['rule', 'default', 'llm', 'leader', 'override'].includes(String(value.source))
    )
      return []
    return [
      {
        partId: value.partId,
        created: value.created,
        source: value.source as RoutingDecision['source'],
        ...(typeof value.ruleId === 'string' && { ruleId: value.ruleId }),
        ...(typeof value.pattern === 'string' && { pattern: value.pattern }),
        ...(typeof value.childSessionId === 'string' && { childSessionId: value.childSessionId }),
      },
    ]
  })
}

export class ConversationRouting {
  private readonly pending = new Map<string, Promise<unknown>>()
  private readonly childParts = new Map<string, string | null>()
  constructor(
    private readonly client: OpenCodeClient,
    private readonly office: () => Office,
    private readonly missingAgent?: (id: string) => Promise<boolean>,
  ) {}

  // Native metadata, agent selection and admission must agree for concurrent browser tabs.
  async exclusive<T>(id: string, run: (session: Session) => Promise<T>) {
    const previous = this.pending.get(id)
    const task = Promise.resolve(previous)
      .catch(() => {})
      .then(async () => run(await this.client.session(id)))
    this.pending.set(id, task)
    try {
      return await task
    } finally {
      if (this.pending.get(id) === task) this.pending.delete(id)
    }
  }
  private select(session: Session, previous: Entry | undefined, text: string, override?: string) {
    const office = this.office()
    let decision: RoutingDecision
    if (override !== undefined) {
      if (!office.parts.some((part) => part.id === override))
        throw new HttpError(422, '담당 파트를 확인하세요.')
      if (previous?.partId === override && previous.source === 'override') return previous
      decision = { partId: override, source: 'override' }
    } else {
      if (!office.parts.length) return
      if (previous) {
        if (previous.source === 'leader' && this.leader()) return
        if (office.parts.some((part) => part.id === previous.partId)) return previous
        throw new HttpError(409, '기존 담당 파트가 삭제되었습니다. 담당 파트를 다시 선택하세요.')
      }
      // Sessions already underway before part routing was introduced keep their native assignment.
      if (!Array.isArray(session.metadata?.[key])) return
      const route = routeQuestion(office, text)
      if (!route) return
      decision = route
    }
    return { ...decision, created: Date.now() }
  }
  private leader() {
    const office = this.office()
    if (routingMode(office) !== 'rules-only') return office.routing.leaderAgent?.slice('agent/'.length)
  }
  private original(session: Session) {
    const saved = session.metadata?.[originalAgent]
    return typeof saved === 'string' ? saved : session.agent
  }
  override(id: string, partId: string) {
    return this.exclusive(id, async (session) => {
      const history = routingHistory(session),
        previous = history.at(-1)
      const entry = this.select(session, previous, '', partId)
      if (entry && entry !== previous) {
        await this.client.updateMetadata(id, {
          [key]: [...history, entry],
          [originalAgent]: this.original(session),
          [leaderAdmission]: undefined,
        })
      }
      return entry
    })
  }

  async recordChild(child: Session) {
    const admitted = child.metadata?.[leaderAdmission]
    if (!child.parentID || child.fork || !child.agent || !isObject(admitted) || typeof admitted.agent !== 'string') return
    return this.exclusive(child.parentID, async (session) => {
      if (session.parentID || session.fork || session.metadata?.['agent-office'] !== true ||
        session.projectID !== child.projectID || !sameDirectory(session.location.directory, child.location.directory)) return
      const history = routingHistory(session)
      const recorded = history.find(entry => entry.childSessionId === child.id)
      if (recorded) return recorded.partId
      // The native child inherits admission metadata at creation. A delayed event may
      // arrive after a manual assignment, which must remain the latest decision.
      const previous = history.at(-1)
      if (previous?.source === 'override' && child.time.created >= previous.created) return
      const part = this.office().parts.find(part => part.leadAgent === 'agent/' + child.agent)
      if (!part) return
      const entry: Entry = { partId: part.id, source: 'leader', created: child.time.created, childSessionId: child.id }
      await this.client.updateMetadata(session.id, { [key]: [...history, entry].sort((a, b) => a.created - b.created) })
      return part.id
    })
  }

  private rememberChild(id: string, partId: string | undefined) {
    this.childParts.set(id, partId ?? null)
    if (this.childParts.size > 4096) this.childParts.delete(this.childParts.keys().next().value!)
  }

  async recoverChildren(root: Session, sessions: readonly Session[]) {
    const direct = sessions.filter(child => child.parentID === root.id && child.metadata?.[leaderAdmission])
      .sort((a, b) => a.time.created - b.time.created)
    for (const child of direct) {
      try { this.rememberChild(child.id, await this.recordChild(child)) } catch {
        // The live stream can retry after a failed metadata write.
      }
    }
  }

  childPart(id: string, parent?: string) {
    return this.childParts.get(id) ?? (parent ? this.childParts.get(parent) ?? undefined : undefined)
  }

  attributeStep(step: Step): Step {
    const partId = this.childPart(step.sessionID, step.parentSessionID)
    if (!partId) {
      const delegated = step.kind === 'delegation' && step.childSessionID && this.childPart(step.childSessionID)
      return delegated ? { ...step, partId: delegated } : step
    }
    if (!this.childParts.has(step.sessionID)) this.rememberChild(step.sessionID, partId)
    return { ...step, partId }
  }

  async observeStep(step: Step) {
    const root = step.rootSessionID
    const directChild = root && step.parentSessionID === root ? step.sessionID
      : root && step.sessionID === root && step.kind === 'delegation' ? step.childSessionID : undefined
    if (directChild && this.office().routing.leaderAgent && !this.childParts.has(directChild)) {
      try {
        const child = await this.client.session(directChild)
        if (child.agent && child.parentID === root)
          this.rememberChild(child.id, await this.recordChild(child))
      } catch {
        // Publish the native activity even when metadata is temporarily unavailable.
        // The next child event can retry the write.
      }
    }
    return this.attributeStep(step)
  }

  private async checkAgent(agent?: string) {
    if (agent && await this.missingAgent?.(agent))
      throw new HttpError(409, failureText('agent'))
  }
  prompt(id: string, text: string, override?: string) {
    return this.exclusive(id, async (session) => {
      const history = routingHistory(session),
        previous = history.at(-1)
      const routing = this.select(session, previous, text, override)
      const leader = !routing && Array.isArray(session.metadata?.[key]) ? this.leader() : undefined
      const part = this.office().parts.find((part) => part.id === routing?.partId)
      const agent = leader ?? (routing ? part?.leadAgent?.slice('agent/'.length) ?? this.original(session) : session.agent)
      await this.checkAgent(agent)
      const switched = agent && agent !== session.agent
      if (switched) await this.client.switchAgent(id, agent)
      const admitted = session.metadata?.[leaderAdmission]
      const changes = {
        ...(routing && routing !== previous && { [key]: [...history, routing] }),
        ...(leader && (!isObject(admitted) || admitted.agent !== leader) && {
          [leaderAdmission]: { agent: leader, created: Date.now() },
        }),
        ...(routing && admitted !== undefined && { [leaderAdmission]: undefined }),
        ...((routing || leader) && !session.metadata?.[originalAgent] && {
          [originalAgent]: session.agent,
        }),
      }
      const changed = Object.keys(changes).length > 0
      let submitting = false
      try {
        // Native child sessions inherit the current metadata as soon as the admitted turn runs.
        if (changed) await this.client.updateMetadata(id, changes)
        submitting = true
        const result = await this.client.prompt(id, text, routing?.partId, leader ? true : undefined)
        return routing ? { ...result, routing } : result
      } catch (error) {
        // A dropped connection can follow durable admission. Only undo the proposal when
        // submission never started or OpenCode explicitly rejected the request.
        if (!submitting || (error instanceof OpenCodeError && (error.status < 500 || error.status === 501))) {
          const restored = await Promise.allSettled([
            changed &&
              this.client.updateMetadata(id, {
                [key]: session.metadata?.[key],
                [originalAgent]: session.metadata?.[originalAgent],
                [leaderAdmission]: admitted,
              }),
            switched && session.agent && this.client.switchAgent(id, session.agent),
          ])
          if (restored.some((result) => result.status === 'rejected'))
            throw new HttpError(502, '질문이 접수되지 않았고 이전 담당 설정 복구에 실패했습니다.')
        }
        throw error
      }
    })
  }
}
