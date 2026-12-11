import { OpenCodeError, type OpenCodeClient, type Session } from '@agent-office/opencode-adapter'
import { failureText } from '@agent-office/opencode-adapter/failure'
import { matchQuestion, type Office, type RoutingDecision } from '@agent-office/world'
import { HttpError, isObject } from './transport.js'

const key = 'agent-office-routing'
const originalAgent = 'agent-office-original-agent'
type Entry = RoutingDecision & { created: number }
export const newConversationMetadata = { 'agent-office': true, [key]: [] }

export function routingHistory(session: Session): Entry[] {
  const raw = session.metadata?.[key]
  if (!Array.isArray(raw)) return []
  return raw.flatMap((value) => {
    if (
      !isObject(value) ||
      typeof value.partId !== 'string' ||
      typeof value.created !== 'number' ||
      !['rule', 'default', 'llm', 'override'].includes(String(value.source))
    )
      return []
    return [
      {
        partId: value.partId,
        created: value.created,
        source: value.source as RoutingDecision['source'],
        ...(typeof value.ruleId === 'string' && { ruleId: value.ruleId }),
        ...(typeof value.pattern === 'string' && { pattern: value.pattern }),
      },
    ]
  })
}

export class ConversationRouting {
  private readonly pending = new Map<string, Promise<unknown>>()
  constructor(
    private readonly client: OpenCodeClient,
    private readonly office: () => Office,
    private readonly missingAgent?: (id: string) => Promise<boolean>,
  ) {}

  // Native metadata, agent selection and admission must agree for concurrent browser tabs.
  private async exclusive<T>(id: string, run: (session: Session) => Promise<T>) {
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
  private async select(session: Session, previous: Entry | undefined, text: string, override?: string) {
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
        if (office.parts.some((part) => part.id === previous.partId)) return previous
        throw new HttpError(409, '기존 담당 파트가 삭제되었습니다. 담당 파트를 다시 선택하세요.')
      }
      // Sessions already underway before part routing was introduced keep their native assignment.
      if (!Array.isArray(session.metadata?.[key])) return
      decision = matchQuestion(office, text)
      if (decision.source === 'default' && office.routing.llmFallback && office.parts.length > 1) {
        const parts = office.parts.map(({ id, name, description }) => ({ id, name, description }))
        const prompt =
          '질문을 담당할 파트를 하나 고르세요. 가능한 파트의 id만 답하세요.\n' +
          JSON.stringify({ parts, question: text })
        const answer = await this.client.generateText(session.id, prompt).catch(() => '')
        if (office.parts.some((part) => part.id === answer?.trim()))
          decision = { partId: answer.trim(), source: 'llm' }
      }
    }
    return { ...decision, created: Date.now() }
  }
  private save(session: Session, history: Entry[], entry: Entry) {
    return this.client.updateMetadata(session.id, {
      [key]: [...history, entry],
      ...(!history.length && session.agent && { [originalAgent]: session.agent }),
    })
  }
  override(id: string, partId: string) {
    return this.exclusive(id, async (session) => {
      const history = routingHistory(session),
        previous = history.at(-1)
      const entry = await this.select(session, previous, '', partId)
      if (entry && entry !== previous) await this.save(session, history, entry)
      return entry
    })
  }
  private async checkAgent(agent?: string) {
    if (agent && await this.missingAgent?.(agent))
      throw new HttpError(409, failureText('agent'))
  }
  prompt(id: string, text: string, override?: string) {
    return this.exclusive(id, async (session) => {
      const history = routingHistory(session),
        previous = history.at(-1)
      const routing = await this.select(session, previous, text, override)
      if (!routing) {
        await this.checkAgent(session.agent)
        return this.client.prompt(id, text)
      }
      const part = this.office().parts.find((part) => part.id === routing.partId)
      const original = session.metadata?.[originalAgent]
      const lead = part?.leadAgent?.startsWith('agent/')
        ? part.leadAgent.slice(6)
        : typeof original === 'string'
          ? original
          : session.agent
      await this.checkAgent(lead)
      const switched = lead && lead !== session.agent
      if (switched) await this.client.switchAgent(id, lead)
      const changed = routing !== previous
      let submitting = false
      try {
        // Native child sessions inherit the current metadata as soon as the admitted turn runs.
        if (changed) await this.save(session, history, routing)
        submitting = true
        const result = await this.client.prompt(id, text, routing.partId)
        return { ...result, routing }
      } catch (error) {
        // A dropped connection can follow durable admission. Only undo the proposal when
        // submission never started or OpenCode explicitly rejected the request.
        if (!submitting || (error instanceof OpenCodeError && (error.status < 500 || error.status === 501))) {
          const restored = await Promise.allSettled([
            changed &&
              this.client.updateMetadata(id, {
                [key]: session.metadata?.[key],
                [originalAgent]: session.metadata?.[originalAgent],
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
