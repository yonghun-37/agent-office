import type { Message, Step } from '@agent-office/opencode-adapter'
import { answerSources, digest, messageSources, pathSource, type ArtifactSource } from './sources.js'

export interface ArtifactCandidate {
  id: string
  name: string
  member: string
  sessionID: string
  messageID: string
  created: number
  pathKey?: string
  path?: string
  content?: string
  encoding?: 'base64'
}
export interface ArtifactStep extends Step {
  artifactSources?: ArtifactSource[]
  artifactFinal?: boolean
}
interface TurnMessage {
  sessionID: string
  messageID: string
  member: string
  created: number
  lot?: string
  sources: ArtifactSource[]
  text: string
  final: boolean
  answerTime?: number
}

/** Join per-session tool messages to their finished answer within the same root prompt/LOT. */
export function detectArtifacts(
  steps: readonly ArtifactStep[],
  messages: readonly Message[],
  rootSessionID: string,
  directory?: string,
): ArtifactCandidate[] {
  const turns = new Map<string, TurnMessage>()
  const prompts: { time: number; lot: string }[] = []
  const lastSpeech = new Map<string, TurnMessage>()
  function row(sessionID: string, messageID: string, created: number, agent?: string, lot?: string) {
    const key = JSON.stringify([sessionID, messageID])
    let r = turns.get(key)
    if (!r) {
      r = {
        sessionID,
        messageID,
        member: agent ?? 'unknown',
        created,
        lot,
        sources: [],
        text: '',
        final: false,
      }
      turns.set(key, r)
    }
    r.lot ??= lot
    if (agent && agent !== 'unknown') r.member = agent
    return r
  }
  for (const s of steps) {
    if ((s.rootSessionID ?? s.sessionID) !== rootSessionID) continue
    if (s.timelineKind === 'prompt' && !s.parentSessionID && s.phase !== 'cancelled') {
      prompts.push({
        time: s.created,
        lot: s.lot ?? rootSessionID + ':' + (s.inboxID ?? s.messageID ?? s.id),
      })
      lastSpeech.delete(s.sessionID)
    }
    if (s.timelineKind === 'execution') {
      if (s.phase === 'started' || s.status === 'started') lastSpeech.delete(s.sessionID)
      if (s.phase === 'completed' || s.status === 'succeeded') {
        const m = s.messageID && turns.get(JSON.stringify([s.sessionID, s.messageID]))
        const reply = m || lastSpeech.get(s.sessionID)
        if (reply) reply.final = true
      }
    }
    if (!(s.kind === 'text' || s.artifactFinal || s.artifactSources?.length || s.artifactPaths?.length))
      continue
    const r = row(s.sessionID, s.messageID ?? s.id, s.created, s.agent, s.lot)
    if (s.kind === 'text') {
      r.answerTime ??= s.created
      if (s.text) r.text += (r.text ? '\n' : '') + s.text
      lastSpeech.set(s.sessionID, r)
    }
    if (s.artifactFinal) r.final = true
    if (s.artifactSources) r.sources.push(...s.artifactSources)
    for (const path of s.artifactPaths ?? []) {
      const source = pathSource(path, directory ?? s.directory)
      if (source) r.sources.push(source)
    }
  }
  for (const m of messages) {
    const created = m.time?.created
    if (!Number.isFinite(created)) continue
    if (m.type === 'user') prompts.push({ time: created, lot: rootSessionID + ':' + m.id })
    if (m.type !== 'assistant') continue
    const r = row(rootSessionID, m.id, created, m.agent)
    const nativeText = m.content
      ?.filter((p) => p.type === 'text')
      .map((p) => p.text ?? '')
      .join('')
    if (nativeText) r.text = nativeText
    r.final ||= m.finish === 'stop' || m.finishReason === 'stop'
    r.sources.push(...messageSources(m, directory))
  }
  prompts.sort((a, b) => a.time - b.time)
  const chronological = [...turns.values()].sort((a, b) => a.created - b.created)
  const byLot = new Map<string, TurnMessage[]>()
  let promptIndex = -1
  for (const r of chronological) {
    while (promptIndex + 1 < prompts.length && prompts[promptIndex + 1].time <= r.created) promptIndex++
    const lot = r.lot ?? prompts[promptIndex]?.lot ?? rootSessionID
    const group = byLot.get(lot) ?? []
    group.push(r)
    byLot.set(lot, group)
  }
  const found: ArtifactCandidate[] = []
  for (const group of byLot.values()) {
    // Walk backwards to find the next final answer. A delegated writer without
    // its own reply is credited on the following root answer.
    const next = new Map<string, TurnMessage>()
    const owned = new Map<TurnMessage, Map<string, ArtifactCandidate>>()
    for (let i = group.length - 1; i >= 0; i--) {
      const m = group[i]
      if (m.final) next.set(m.sessionID, m)
      const answer = next.get(m.sessionID) ?? next.get(rootSessionID)
      if (!answer) continue
      const sources = m.final
        ? [...m.sources, ...answerSources(m.text)]
        : m.sources.filter((s) => !s.fromAnswer)
      if (!sources.length) continue
      const unique = owned.get(answer) ?? new Map<string, ArtifactCandidate>()
      owned.set(answer, unique)
      for (const source of [...sources].reverse()) {
        if (unique.has(source.key)) continue
        const { key, fromAnswer, ...fields } = source
        unique.set(key, {
          ...fields,
          id: digest(JSON.stringify([answer.sessionID, answer.messageID, key])),
          pathKey: key.startsWith('path:') ? key.slice(5) : undefined,
          sessionID: answer.sessionID,
          messageID: answer.messageID,
          created: answer.answerTime ?? answer.created,
          member: m.member,
        })
      }
    }
    for (const unique of owned.values()) found.push(...[...unique.values()].reverse())
  }
  return found.sort((a, b) => a.created - b.created)
}
