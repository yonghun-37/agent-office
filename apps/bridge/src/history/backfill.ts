import { sameDirectory } from '@agent-office/opencode-adapter/files'
import {
  OpenCodeError,
  StepNormalizer,
  type Location,
  type Message,
  type OpenCodeClient,
  type Session,
  type Step,
} from '@agent-office/opencode-adapter'
import { archiveArtifactMessages } from '../artifacts/archive.js'
import { routingHistory } from '../conversation-routing.js'
import { isObject } from '../transport.js'
import { setImmediate as yieldToIO } from 'node:timers/promises'
import { reconstructPlaces } from './equipment.js'
import type { HistoryStore } from './store.js'

async function pages<T>(
  load: (cursor?: string) => Promise<{ data: T[]; cursor: { next?: string } }>,
  signal: AbortSignal,
) {
  const records: T[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    if (signal.aborted) break
    const page = await load(cursor)
    records.push(...page.data)
    cursor = page.cursor.next
    if (cursor && seen.has(cursor)) throw new Error('Repeated upstream page')
    if (cursor) seen.add(cursor)
  } while (cursor)
  return records
}
function fallback(
  history: HistoryStore,
  session: Session,
  root: string,
  messages: Message[],
  normalizer: StepNormalizer,
) {
  const existing = history.session(root).filter((s) => s.sessionID === session.id)
  // Durable native steps win when the server still has messages but no longer has a log.
  const prompts = new Set(existing.filter((s) => s.timelineKind === 'prompt').map((s) => s.inboxID))
  const texts = new Set(existing.filter((s) => s.kind === 'text').map((s) => s.messageID))
  const tools = new Set(
    existing.filter((s) => s.kind === 'tool.end').map((s) => JSON.stringify([s.messageID, s.callID])),
  )
  let lot: string | undefined
  let partId: string | undefined
  if (session.parentID)
    partId = routingHistory(session).at(-1)?.partId ?? history.session(root)
      .filter(s => s.timelineKind === 'prompt' && s.created <= session.time.created).at(-1)?.partId
  for (const m of messages.sort((a, b) => a.time.created - b.time.created)) {
    const created = m.time?.created
    if (!Number.isFinite(created)) continue
    if (m.type === 'user' && session.id === root) {
      const metadata = isObject(m.metadata) ? m.metadata : undefined
      const part = metadata?.['agent-office-part']
      partId = typeof part === 'string' ? part : undefined
    }
    const base: Step = {
      id: 'message/' + session.id + '/' + m.id,
      kind: 'session.status',
      sessionID: session.id,
      rootSessionID: root,
      partId,
      parentSessionID: session.parentID,
      agent: m.agent ?? session.agent,
      created,
      lot,
      messageID: m.id,
    }
    if (m.type === 'user' && session.id === root) {
      lot = root + ':' + m.id
      if (!prompts.has(m.id))
        history.append({
          ...base,
          lot,
          timelineKind: 'prompt',
          phase: 'started',
          status: 'started',
          agent: 'user',
          inboxID: m.id,
          text: m.text,
        })
    }
    if (m.type !== 'assistant') continue
    const text = m.content
      ?.filter((p) => p.type === 'text' && typeof p.text === 'string')
      .map((p) => p.text)
      .join('')
    if (text && !texts.has(m.id))
      history.append({
        ...base,
        lot,
        kind: 'text',
        phase: 'completed',
        status: 'succeeded',
        timelineKind: 'speech',
        text,
      })
    for (const part of m.content ?? []) {
      if (
        part.type !== 'tool' ||
        typeof part.name !== 'string' ||
        typeof part.id !== 'string' ||
        !isObject(part.state) ||
        tools.has(JSON.stringify([m.id, part.id]))
      )
        continue
      const status = (
        { completed: 'succeeded', error: 'failed', interrupted: 'cancelled' } as Record<string, string>
      )[String(part.state.status)]
      if (!status) continue
      history.append({
        ...base,
        id: base.id + '/tool/' + part.id,
        lot,
        kind: 'tool.end',
        timelineKind: 'tool',
        ...normalizer.toolIdentity(part.name),
        callID: part.id,
        status,
        errorMessage: typeof part.state.error === 'string' ? part.state.error : undefined,
      })
    }
    // A partial assistant message can contain prose while a run is still active.
    if (m.finish === 'stop' || m.finishReason === 'stop')
      history.append({
        ...base,
        id: base.id + '/finished',
        lot,
        timelineKind: 'execution',
        phase: 'completed',
        status: 'succeeded',
      })
  }
}

export async function backfillHistory(
  history: HistoryStore,
  client: OpenCodeClient,
  location: Location,
  signal: AbortSignal,
  beforeBatch?: () => void,
) {
  const caps = await client.detect()
  if (!caps.sessions || signal.aborted) return
  const sessions = (
    await pages((cursor) => client.sessions({ directory: location.directory, cursor }), signal)
  ).filter((s) => sameDirectory(s.location.directory, location.directory) && s.projectID === location.project.id)
  const byID = new Map(sessions.map((s) => [s.id, s]))
  const groups = new Map<string, Session[]>()
  const servers = caps.mcp ? (await client.mcp()).map((s) => s.name) : []
  for (const session of sessions) {
    if (session.time.updated < history.cutoff()) continue
    let root = session
    const visited = new Set<string>()
    while (root.parentID && byID.has(root.parentID) && !visited.has(root.id)) {
      visited.add(root.id)
      root = byID.get(root.parentID)!
    }
    if (root.parentID) continue
    if (!groups.has(root.id)) groups.set(root.id, [])
    groups.get(root.id)!.push(session)
  }
  for (const [root, sessions] of groups) {
    if (signal.aborted) return
    const normalizer = new StepNormalizer(servers)
    const events: Record<string, unknown>[] = []
    const messages: { session: Session; log: boolean }[] = []
    // Related sessions have separate logs. Interleave native timestamps so a delegated
    // child is associated with the parent LOT at the same point as in the live stream.
    normalizer.seedSession(root, byID.get(root)?.agent)
    for (const s of sessions) {
      normalizer.seedSession(s.id, s.agent, s.parentID, s.metadata)
      let received = false
      if (caps.sessionLog) {
        try {
          for await (const e of client.sessionEvents(s.id, signal)) {
            if (signal.aborted) return
            if (!isObject(e) || !isObject(e.data) || e.data.sessionID !== s.id) continue
            if (isObject(e.location) && e.location.directory && !sameDirectory(e.location.directory, location.directory))
              continue
            events.push(e)
            received = true
          }
        } catch (error) {
          if (signal.aborted) return
          if (!(error instanceof OpenCodeError && [404, 405, 501].includes(error.status))) throw error
        }
      }
      if (caps.messages) messages.push({ session: s, log: received })
    }
    events.sort((a, b) => Number(a.created) - Number(b.created))
    const place = reconstructPlaces(history.office())
    for (let i = 0; i < events.length; i++) {
      if (i % 128 === 0) {
        await yieldToIO()
        if (signal.aborted) return
        beforeBatch?.()
      }
      for (const step of normalizer.normalize(events[i])) history.append(step, place(step))
    }
    for (const { session: s, log } of messages) {
      try {
        const data = await pages((cursor) => client.messages(s.id, { cursor }), signal)
        if (signal.aborted) return
        beforeBatch?.()
        if (!log) fallback(history, s, root, data, normalizer)
        archiveArtifactMessages(history, s, root, data)
      } catch (error) {
        if (signal.aborted) return
        if (!(error instanceof OpenCodeError && [404, 405, 501].includes(error.status))) throw error
      }
    }
  }
}
