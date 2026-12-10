import type { Step, ToolEvidence } from '@agent-office/opencode-adapter'
import { pathSource, digest, type LocationNormalizer } from '../artifacts/sources.js'
import type { ArtifactCandidate } from '../artifacts/detect.js'
import type { HistoryStep } from './equipment.js'

export function retainedEvidence(
  step: Step,
  shared: boolean,
  normalizeLocal?: LocationNormalizer,
): ToolEvidence | undefined {
  const evidence = step.evidence
  if (!evidence) return
  const file = evidence.filePath && pathSource(evidence.filePath, step.directory, normalizeLocal)
  const fileName = (file && file.name) || evidence.fileName || evidence.filePath?.split(/[\\/]/).at(-1)
  const resourceCount = evidence.resources?.length || evidence.resourceCount
  return {
    fileName,
    resourceCount,
    ...(shared && {
      input: evidence.input,
      output: evidence.output,
      filePath: file ? file.path : undefined,
      resources: evidence.resources,
    }),
  }
}

function readId(step: Step) {
  return 'read-' + digest(step.id)
}
export function evidenceFiles(steps: readonly Step[]): ArtifactCandidate[] {
  return steps.flatMap((s) => {
    const e = s.evidence
    if (s.kind !== 'tool.end' || s.status !== 'succeeded' || !e?.fileName || !e.filePath) return []
    return [
      {
        id: readId(s),
        name: e.fileName,
        path: e.filePath,
        member: s.agent ?? '',
        created: s.created,
        sessionID: s.sessionID,
        messageID: s.messageID ?? s.id,
      },
    ]
  })
}

export interface AnswerReference {
  sessionID: string
  messageID: string
}
interface EvidenceRow {
  id: string
  name: string
  member: string
  created?: number
  kind: 'tool' | 'delegation'
  place?: string | null
  status?: string
  lot?: string
  input?: string
  output?: string
  file?: { name: string; path?: string; id?: string }
  resources?: string[]
  resourceCount?: number
}

export function assembleEvidence(
  steps: readonly HistoryStep[],
  root: string,
  answer: AnswerReference | undefined,
  shared: boolean,
  localFiles = true,
): EvidenceRow[] {
  let prompt: string | undefined
  const spoken = new Set<string>()
  const stream: { step: HistoryStep; lot?: string; answerBoundary: boolean }[] = []
  for (const s of steps) {
    if ((s.rootSessionID ?? s.sessionID) !== root) continue
    if (s.timelineKind === 'prompt' && !s.parentSessionID && s.phase !== 'cancelled')
      prompt = s.lot ?? root + ':' + (s.inboxID ?? s.messageID ?? s.id)
    // Native messages without a LOT inherit the last observed root question.
    const key = JSON.stringify([s.sessionID, s.messageID ?? s.id])
    if (s.kind === 'text') spoken.add(key)
    const answerBoundary =
      (s.kind === 'text' || (!!s.artifactFinal && !spoken.has(key))) &&
      (answer
        ? s.sessionID === answer.sessionID && (s.messageID ?? s.id) === answer.messageID
        : s.sessionID === root)
    stream.push({ step: s, lot: s.lot ?? prompt, answerBoundary })
  }
  // A child's work belongs in its parent's evidence only once OpenCode delivers
  // that child's report. Walking backwards also handles nested and parallel delegates.
  const contributors = new Map<string | undefined, Set<string>>()
  const rows: EvidenceRow[] = []
  for (let i = stream.length - 1; i >= 0; i--) {
    const { step: s, lot, answerBoundary } = stream[i]
    let included = contributors.get(lot)
    if (answerBoundary && !included) {
      included = new Set([s.sessionID])
      contributors.set(lot, included)
    }
    if (!included?.has(s.sessionID)) continue
    const receipt = s.id.startsWith('artifact/receipt/') && !!s.childSessionID
    if (receipt) included.add(s.childSessionID!)
    else if (s.kind !== 'tool.end' && !(s.kind === 'delegation' && s.tool && s.evidence)) continue
    const e = s.evidence
    const file =
      e?.fileName && s.status === 'succeeded'
        ? {
            name: e.fileName,
            path: shared ? e.filePath : undefined,
            id: shared && localFiles && e.filePath ? readId(s) : undefined,
          }
        : undefined
    rows.push({
      id: shared ? s.id : String(rows.length),
      kind: receipt ? 'delegation' : 'tool',
      name: receipt ? '위임 결과' : [s.server, s.tool].filter(Boolean).join('.') || '도구',
      member: (receipt ? s.childAgent : s.agent) ?? '',
      file,
      resourceCount: e?.resourceCount ?? e?.resources?.length,
      ...(shared && {
        created: s.created,
        status: s.status,
        place: s.equipment,
        lot: s.lot,
        input: e?.input,
        output: e?.output,
        resources: e?.resources,
      }),
    })
  }
  return rows.reverse()
}
