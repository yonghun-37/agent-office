import { eventActorId, type Office } from '@agent-office/world/scene'
import type { Display, Step } from './api'
import { placeLabel } from './place-labels'
import { answerRecordId, stepFailure, stepRecordId, workLabel } from './records'

export const activityStatus = {
  idle: '대기',
  thinking: '생각 중',
  tool: '도구 실행 중',
  delegation: '위임 대기',
  answer: '답변 작성',
  error: '오류',
}

type Status = keyof typeof activityStatus

export function showActivitySceneLine(status: Status, scenePhase: string, motion?: string) {
  if (status === 'error') return false
  if (scenePhase && !['idle', '대기', '대기 중', 'waiting', '준비 중', 'preparing'].includes(scenePhase.trim().toLowerCase())) return true
  return status !== 'idle' || Boolean(motion)
}

export function isOfficeAgent(office: Office, scene: Display, id: string) {
  return id.startsWith('agent/') &&
    (office.routing?.leaderAgent === id || Object.hasOwn(office.avatars, id) || office.parts.some(part => part.memberIds.includes(id)) ||
      scene.assignments.some(job => job.actor === id))
}

export function agentName(office: Office, actor: string) {
  return office.avatars[actor]?.displayName ?? actor.slice(6)
}

function keyInput(input?: string) {
  if (!input) return
  try {
    const args = JSON.parse(input)
    if (args && typeof args === 'object') {
      for (const key of ['sql', 'query', 'search', 'searchTerms', 'search_terms', 'keywords', 'terms', 'table', 'tableName', 'table_name']) {
        const value = args[key]
        if (typeof value === 'string' && value.trim()) return value
        if (Array.isArray(value) && value.length && value.every(item => typeof item === 'string'))
          return value.join(', ')
      }
    }
  } catch {
    // A bounded evidence excerpt can be plain text or cut off mid-JSON.
  }
  return input
}

const nativeLabels = new Map([
  ['execute', '코드 실행'], ['read', '파일 읽기'], ['glob', '파일 찾기'],
  ['grep', '내용 검색'], ['bash', '명령 실행'], ['shell', '명령 실행'],
])
const pending = (step: Step) => step.phase === 'started' || step.phase === 'progress' ||
  step.status === 'started' || step.status === 'running'

export function deriveAgentActivity(scene: Display, office: Office, actor: string, showInputs = true) {
  const shared = office.display.shareText
  type Entry = {
    step: Step
    turn: string
    root: string
    started?: number
    input?: string
    child?: string
    childSession?: string
    caller: string
    open: boolean
    closedBy?: Step
  }
  type Run = { entry: Entry; status: Status; started?: number }
  const prompts = new Map<string, Step>()
  const lastPrompt = new Map<string, string>()
  const runs = new Map<string, Run>()
  const turnStarts = new Map<string, number>()
  const calls = new Map<string, Entry>()
  const history = new Map<string, Entry>()
  const delegation = new Map<string, Entry>()
  const answers: Entry[] = []
  const assignments = new Map(scene.assignments.map(job => [JSON.stringify([job.session, job.id]), job]))
  const steps = [...scene.timeline].sort((a, b) => a.created - b.created)
  const closeWork = (session: string, step: Step) => {
    const failure = stepFailure(step, shared)
    const status = failure ? failure.kind === 'cancelled' ? 'cancelled' : 'failed' : undefined
    for (const [id, call] of calls) {
      if (call.step.sessionID !== session || !call.open) continue
      calls.set(id, {
        ...call, open: false, closedBy: failure ? step : undefined,
        step: { ...call.step, status, created: step.created },
      })
    }
    if (failure) {
      for (const [id, entry] of delegation) {
        if (!entry.open || entry.step.sessionID !== session) continue
        const closed = {
          ...entry, open: false, closedBy: step, step: { ...entry.step, status, created: step.created },
        }
        delegation.set(id, closed)
        if (closed.caller === actor) history.set(stepRecordId(closed.step), closed)
      }
    }
  }

  for (const step of steps) {
    const session = step.sessionID
    const root = step.rootSessionID ?? step.parentSessionID ?? session
    if (step.timelineKind === 'prompt' && !step.parentSessionID && step.phase !== 'cancelled') {
      const turn = step.lot ?? step.id
      prompts.set(turn, step)
      lastPrompt.set(root, turn)
      continue
    }
    const turn = step.lot ?? lastPrompt.get(root) ?? root
    const id = stepRecordId(step)
    const callId = JSON.stringify([session, step.stepId ?? step.callID ?? step.id])
    const job = assignments.get(id)
    const caller = job?.actor ?? eventActorId(office, step.agent) ?? ''
    const entry = { step, root, turn, caller, open: false }
    const failure = stepFailure(step, shared)
    const turnKey = JSON.stringify([session, turn])
    const fail = (attempt: Entry) => {
      runs.set(session, {
        entry: attempt, status: 'error',
        started: turnStarts.get(turnKey) ?? attempt.started,
      })
    }
    if (step.kind === 'delegation') {
      const previous = delegation.get(callId)
      const next = {
        ...entry,
        caller: previous?.caller ?? caller,
        started: previous?.started ?? (pending(step) ? step.created : undefined),
        open: pending(step),
        child: (step.childAgent && eventActorId(office, step.childAgent)) || previous?.child,
        childSession: step.childSessionID ?? previous?.childSession,
      }
      delegation.set(callId, next)
      if (!next.open && next.caller === actor) history.set(id, next)
      if (failure) fail(next)
    } else if (step.kind === 'tool.start' || step.kind === 'tool.end' || step.kind === 'tool.detail') {
      const previous = calls.get(callId)
      const input = (shared && showInputs && step.evidence?.input) || previous?.input
      if (step.kind === 'tool.detail') {
        if (previous && input) calls.set(callId, { ...previous, input })
      } else {
        const call = {
          ...entry,
          caller: job?.actor ?? previous?.caller ?? caller,
          input,
          started: previous?.started ?? (step.kind === 'tool.start' ? step.created : undefined),
          open: step.kind === 'tool.start',
        }
        calls.set(callId, call)
        const run = runs.get(session)
        if (failure) fail(call)
        else if (run?.status === 'answer' || run?.status === 'thinking' && step.kind === 'tool.end' ||
            run?.status === 'error' && (step.kind === 'tool.start' || run.entry.step.kind === 'tool.end'))
          runs.set(session, { entry: call, status: 'thinking', started: step.created })
      }
    } else if (step.timelineKind === 'execution' || (step.timelineKind === 'session' && step.status === 'cancelled')) {
      if (pending(step)) {
        turnStarts.set(turnKey, step.created)
        runs.set(session, { entry, status: 'thinking', started: step.created })
      } else {
        if (failure && step.timelineKind === 'execution') {
          fail(entry)
          if (caller === actor) history.set(id, entry)
        } else runs.set(session, { entry, status: 'idle' })
        closeWork(session, step)
      }
    } else if (step.kind === 'text' || (step.timelineKind === 'speech' && pending(step))) {
      const current = runs.get(session)
      if (step.kind === 'text') {
        answers.push(entry)
        if (caller === actor) history.set(answerRecordId(session, step.messageID ?? step.id), {
          ...entry, started: current?.status === 'answer' ? current.started : undefined,
        })
      }
      if (current && current.status !== 'idle' &&
          (current.status !== 'error' || current.entry.step.kind === 'tool.end' || current.entry.step.kind === 'delegation'))
        runs.set(session, { entry, status: step.kind === 'text' ? 'thinking' : 'answer', started: step.created })
    } else if (step.kind === 'error' || step.timelineKind === 'error') {
      const terminal = runs.get(session)?.entry.step
      if (terminal?.timelineKind === 'execution' && terminal.id.replace(/\/\d+$/, '') === step.id.replace(/\/\d+$/, ''))
        history.delete(stepRecordId(terminal))
      fail(entry)
      closeWork(session, { ...step, status: 'failed' })
      if (caller === actor) history.set(id, entry)
    }
  }

  const newest = (a: Entry, b: Entry) => b.step.created - a.step.created
  const own = [...calls.values()].filter(entry => entry.caller === actor).sort(newest)
  const current = own.find(entry => entry.open && runs.get(entry.step.sessionID)?.status !== 'error' && !own.some(child =>
    child.open && child.step.sessionID === entry.step.sessionID &&
    child.step.parentCallID && child.step.parentCallID === entry.step.callID))
  const delegated = [...delegation.values()]
  const waiting = delegated.filter(entry => entry.open && entry.caller === actor &&
    runs.get(entry.step.sessionID)?.status !== 'error').sort(newest)[0]
  const ownRuns = [...runs.values()].filter(run => run.entry.caller === actor)
    .sort((a, b) => newest(a.entry, b.entry))
  const run = ownRuns.find(run => run.status === 'thinking' || run.status === 'answer') ?? ownRuns[0]
  const latest = [run?.entry, own[0], ...delegated.filter(entry => entry.caller === actor || entry.child === actor)]
    .filter((entry): entry is Entry => !!entry).sort(newest)[0]
  const context = current ?? waiting ?? (run?.status === 'idle' ? undefined : run?.entry) ?? latest
  const relations = shared && context ? delegated.filter(entry => entry.turn === context.turn) : []
  const selectable = (ids: string[]) => [...new Set(ids.filter(id => id && id !== actor))]
  const status: Status = current ? 'tool' : waiting ? 'delegation' : run?.status ?? 'idle'
  const failed = status === 'error' ? run?.entry : undefined
  const attempted = failed && [...own, ...delegated, ...answers]
    .filter(entry => entry.caller === actor && entry.step.sessionID === failed.step.sessionID &&
      entry.turn === failed.turn && entry.step.created <= failed.step.created).sort(newest)[0]
  const isLeader = office.routing?.leaderAgent === actor
  const displayed = current ?? (isLeader && waiting?.child ? waiting : undefined) ?? attempted ?? failed
  const describe = (entry: Entry) => {
    const { step } = entry
    const job = assignments.get(stepRecordId(step))
    const isTool = step.kind.startsWith('tool.')
    const isAnswer = step.kind === 'text'
    const destination = isLeader && step.kind === 'delegation'
      ? office.parts.find(part => entry.child && part.leadAgent === entry.child) : undefined
    const label = destination
      ? destination.name.replace(/\s+파트$/, '') + (entry.open ? ' 파트에 배분 중' : ' 파트에 배분')
      : isTool
      ? workLabel(office, job?.activity) ?? job?.label ?? nativeLabels.get(step.tool ?? '') ?? step.tool ?? '도구 실행'
      : step.kind === 'delegation' ? '작업 위임' : isAnswer ? '답변' : '실행'
    const answer = shared && !entry.open && (isAnswer ? entry : answers.find(candidate =>
      candidate.turn === entry.turn && candidate.step.sessionID === step.sessionID &&
        candidate.step.created >= step.created))
    const evidence = answer ? { sessionID: answer.step.sessionID, messageID: answer.step.messageID ?? answer.step.id } : undefined
    return {
      id: isAnswer ? answerRecordId(step.sessionID, step.messageID ?? step.id) : stepRecordId(step),
      failure: stepFailure(entry.closedBy ?? step, shared),
      place: placeLabel(office, job?.place),
      root: entry.root,
      label,
      server: step.server,
      tool: isTool ? step.tool : undefined,
      input: keyInput(entry.input),
      status: step.status ?? (step.kind === 'error' || step.phase === 'failed' ? 'failed'
        : step.kind === 'tool.end' || isAnswer ? 'succeeded' : undefined),
      time: step.created,
      duration: !entry.open && entry.started !== undefined ? step.created - entry.started : undefined,
      evidence,
      answerRow: evidence && answerRecordId(evidence.sessionID, evidence.messageID),
    }
  }
  const recent = [...own.filter(entry => !entry.open),
    ...[...history.values()].filter(entry => shared || stepFailure(entry.step, shared))]
    .sort(newest).slice(0, 8).map(describe)
  return {
    status,
    root: context?.root,
    started: current ? current.started : waiting ? waiting.started : failed ? run?.started ?? attempted?.started : run?.started,
    ended: failed?.step.created,
    failure: failed && stepFailure(failed.step, shared),
    current: displayed && describe(displayed),
    recent,
    question: shared && context ? prompts.get(context.turn)?.text : undefined,
    delegators: selectable(relations.filter(entry => entry.childSession
      ? entry.childSession === context?.step.sessionID || entry.child === actor && context?.step.parentSessionID === entry.step.sessionID
      : entry.child === actor).map(entry => entry.caller)),
    delegates: selectable(relations.filter(entry => entry.caller === actor).map(entry => entry.child ?? '')),
  }
}

export type AgentActivity = ReturnType<typeof deriveAgentActivity>
