import { publicFailureStep, type PublicStep } from '../failures.js'
import type { Message, Session } from '@agent-office/opencode-adapter'
import type { HistoryStore } from '../history/store.js'
import type { ArtifactStep } from './detect.js'
import { answerSources, digest, messageSources, pathSource } from './sources.js'
import type { ArtifactSource, LocationNormalizer } from './sources.js'

export function retainedSources(
  step: ArtifactStep,
  shared: boolean,
  normalizeLocal?: LocationNormalizer,
): ArtifactSource[] | undefined {
  const sources = [...(step.artifactSources ?? [])]
  for (const raw of step.artifactPaths ?? []) {
    const source = pathSource(raw, step.directory, normalizeLocal)
    if (source) sources.push(source)
  }
  if (!shared && step.kind === 'text' && step.text) sources.push(...answerSources(step.text))
  if (!sources.length) return
  return shared ? sources : sources.map(({ key, name, fromAnswer }) => ({ key, name, fromAnswer }))
}

// An R9 segment may already contain the successful call with no destination.
// Supplement that row without replaying its tool effects or rewriting the old segment.
export function recoveredMutationSources(
  saved: ArtifactStep,
  replayed: ArtifactStep,
  normalizeLocal?: LocationNormalizer,
): ArtifactStep[] {
  if (
    saved.kind !== 'tool.end' ||
    saved.status !== 'succeeded' ||
    replayed.kind !== 'tool.end' ||
    replayed.status !== 'succeeded' ||
    saved.sessionID !== replayed.sessionID ||
    !replayed.artifactPaths?.length
  )
    return []
  const recorded = new Set(saved.artifactSources?.map((source) => source.key))
  const evidence: ArtifactStep[] = []
  for (const raw of replayed.artifactPaths) {
    const source = pathSource(raw, replayed.directory, normalizeLocal)
    if (!source || recorded.has(source.key)) continue
    recorded.add(source.key)
    evidence.push({
      id: saved.messageID
        ? 'artifact/' + saved.sessionID + '/' + saved.messageID + '/' + source.key
        : 'artifact/recovered/' + digest(JSON.stringify([saved.id, source.key])),
      kind: 'session.status',
      timelineKind: 'session',
      sessionID: saved.sessionID,
      rootSessionID: saved.rootSessionID,
      parentSessionID: saved.parentSessionID,
      lot: saved.lot,
      agent: saved.agent,
      created: saved.created,
      messageID: saved.messageID,
      artifactSources: [source],
    })
  }
  return evidence
}

export function publicStep({ artifactSources, artifactPaths, artifactFinal, evidence, ...step }: ArtifactStep): PublicStep {
  return publicFailureStep(step)
}

/** Recover attachment results and answer anchors unavailable in older native logs.
 * Every write goes through the same privacy checkpoint and retention policy as live steps.
 */
export function archiveArtifactMessages(
  history: HistoryStore,
  session: Pick<Session, 'id' | 'parentID' | 'agent' | 'location'>,
  rootSessionID: string,
  messages: readonly Message[],
) {
  const existing = history.session(rootSessionID)
  const local = existing.filter((s) => s.sessionID === session.id)
  const prompts = local.filter((s) => s.timelineKind === 'prompt' && s.phase !== 'cancelled')
  const matched = new Set<string>()
  const speech = new Map(local.filter((s) => s.kind === 'text').map((s) => [s.messageID, s]))
  const confirmed = new Set<string>()
  let previous: string | undefined
  for (const s of local) {
    if (s.kind === 'text') previous = s.messageID
    if (s.timelineKind === 'execution' && s.status === 'started') previous = undefined
    if (s.artifactFinal && s.messageID) confirmed.add(s.messageID)
    if (s.timelineKind === 'execution' && s.status === 'succeeded' && previous) confirmed.add(previous)
  }
  const known = new Map(local.filter((s) => s.messageID && s.lot).map((s) => [s.messageID, s.lot]))
  const nativePrompts = existing.filter((s) => s.timelineKind === 'prompt' && !s.parentSessionID)
  const completedCalls = new Map<string, Set<string>>()
  for (const s of local) {
    if (!s.messageID || !s.artifactSources) continue
    const seen = completedCalls.get(s.messageID) ?? new Set<string>()
    for (const a of s.artifactSources) seen.add(a.key)
    completedCalls.set(s.messageID, seen)
  }
  const sorted = messages
    .filter((m) => Number.isFinite(m.time?.created))
    .sort((a, b) => a.time.created - b.time.created)
  let lot: string | undefined
  let promptIndex = -1
  for (const m of sorted) {
    const created = m.time?.created
    while (promptIndex + 1 < nativePrompts.length && nativePrompts[promptIndex + 1].created <= created) {
      lot = nativePrompts[++promptIndex].lot
    }
    if (m.type === 'user' && session.id === rootSessionID) {
      const exact = prompts.find((s) => s.inboxID === m.id || s.messageID === m.id)
      const match =
        exact ??
        prompts
          .filter((s) => !matched.has(s.id) && !s.id.startsWith('message/') && (s.text === m.text || !s.text))
          .sort((a, b) => Math.abs(a.created - created) - Math.abs(b.created - created))[0]
      if (match) {
        matched.add(match.id)
        lot = match.lot
        continue
      }
      lot = rootSessionID + ':' + m.id
      history.append({
        id: 'message/' + session.id + '/' + m.id,
        sessionID: session.id,
        rootSessionID,
        lot,
        kind: 'session.status',
        timelineKind: 'prompt',
        phase: 'started',
        status: 'started',
        messageID: m.id,
        inboxID: m.id,
        agent: 'user',
        text: m.text,
        created,
      })
      continue
    }
    if (m.type !== 'assistant') continue
    const base: ArtifactStep = {
      id: 'artifact/' + session.id + '/' + m.id,
      sessionID: session.id,
      rootSessionID,
      parentSessionID: session.parentID,
      messageID: m.id,
      agent: m.agent ?? session.agent,
      created,
      lot: known.get(m.id) ?? lot,
      kind: 'session.status',
      timelineKind: 'session',
    }
    const seen = completedCalls.get(m.id)
    const sources = messageSources(m, session.location.directory, history.normalizeLocal)
    for (const source of sources) {
      if (!seen?.has(source.key))
        history.append({
          ...base,
          id: base.id + '/' + source.key,
          artifactSources: [source],
        })
    }
    if (m.finish !== 'stop' && m.finishReason !== 'stop') continue
    const text = m.content
      ?.filter((p) => p.type === 'text')
      .map((p) => p.text ?? '')
      .join('')
    if (!speech.has(m.id) && (text || sources.length)) {
      history.append({
        ...base,
        id: 'message/' + session.id + '/' + m.id,
        kind: 'text',
        timelineKind: 'speech',
        phase: 'completed',
        status: 'succeeded',
        text: text || '파일 첨부',
        artifactFinal: true,
      })
    } else if (speech.has(m.id)) {
      const privateNames =
        !history.canShareArtifacts(created) && text
          ? answerSources(text)
              .filter((s) => !seen?.has(s.key))
              .map(({ key, name, fromAnswer }) => ({ key, name, fromAnswer }))
          : []
      if (confirmed.has(m.id) && !privateNames.length) continue
      // Completion is independent of an attachment's availability and may arrive on a later refresh.
      history.append({
        ...base,
        id: base.id + '/final',
        artifactFinal: true,
        created: speech.get(m.id)!.created,
        artifactSources: privateNames.length ? privateNames : undefined,
      })
    }
  }
}
