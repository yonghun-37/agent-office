import { failureDetail, failureKind, failureText } from '@agent-office/opencode-adapter/failure'
import type { Step } from '@agent-office/opencode-adapter'
import { reportArtifacts } from '../artifacts/report.js'
import type { Notice } from './delivery.js'
import type { Settings } from './settings.js'

export function answerEnded(step: Step) {
  if (
    step.kind !== 'session.status' ||
    step.parentSessionID ||
    (step.rootSessionID && step.rootSessionID !== step.sessionID) ||
    !step.lot
  )
    return false
  const failed = step.status === 'failed' || step.status === 'cancelled'
  return (
    (step.timelineKind === 'execution' && (step.status === 'succeeded' || failed)) ||
    (step.timelineKind === 'prompt' && failed)
  )
}

export function answerNotice(
  step: Step,
  turn: Step[],
  config: Settings,
  shareText: boolean,
  link: string,
  partName: (id: string) => string,
): Notice | undefined {
  const prompt = turn.find(
    (s) => s.sessionID === step.sessionID && s.timelineKind === 'prompt' && s.status === 'started',
  )
  if (!prompt) return
  const success = step.status === 'succeeded'
  const recorded = turn.find(event => event.id === step.id) ?? step
  const failure = success ? undefined : failureKind(recorded, shareText)
  const partId = prompt.partId ?? step.partId
  const rules = config.rules
  const parts = success ? rules.finishedParts : rules.runErrorParts
  if (!(success ? rules.finished : rules.runError) || (parts.length && (!partId || !parts.includes(partId))))
    return
  const durationMs = Math.max(0, step.created - prompt.created)
  if (success && rules.minimumDuration && durationMs < rules.minutes * 60000) return
  const deliverables = success ? reportArtifacts(turn, -Infinity, Infinity)[0]?.artifacts.length : undefined
  const agent = step.agent === 'user' ? undefined : step.agent
  const question = (shareText && prompt.text?.trim().split(/\r?\n/, 1)[0].slice(0, 120)) || '대화 1건'
  const seconds = Math.floor(durationMs / 1000)
  const time = (seconds >= 60 ? Math.floor(seconds / 60) + '분 ' : '') + (seconds % 60) + '초'
  const details = [
    partId && partName(partId),
    agent,
    time,
    deliverables && '산출물 ' + deliverables + '개',
  ].filter(Boolean)
  return {
    kind: success ? 'finished' : 'run-error',
    title: success ? '답변 완료' : '답변 실패·중단',
    question,
    partId,
    agent,
    durationMs,
    deliverables,
    link,
    created: step.created,
    sessionID: step.sessionID,
    lot: step.lot,
    failure,
    detailId: shareText && failure && failureDetail(recorded) ? recorded.id : undefined,
    body: [question, details.join(' · '), ...(failure ? [failureText(failure)] : []), link].join('\n'),
  }
}
