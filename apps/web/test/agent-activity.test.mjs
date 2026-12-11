import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const vite = await createServer({ root, server: { middlewareMode: true, ws: false, hmr: false, watch: null } })
after(() => vite.close())
const { deriveAgentActivity } = await vite.ssrLoadModule('/src/agent-activity.ts')

const lead = 'agent/lead', member = 'agent/member'
const office = {
  avatars: { [lead]: { displayName: '리드' }, [member]: { displayName: '멤버' } },
  parts: [{ id: 'part', name: '수율', leadAgent: lead, memberIds: [lead, member] }],
  routing: { defaultPartId: 'part' },
  display: { shareText: true, titles: { stage3: '데이터 조회' } },
  activities: { terminal: { verb: '조회' } },
}
const step = (kind, created, more = {}) => ({
  id: String(created), kind, created, sessionID: 'root', lot: 'first', agent: 'lead', ...more,
})
const question = step('session.status', 10, { agent: 'user', timelineKind: 'prompt', text: '첫 질문' })
const delegate = step('delegation', 20, { stepId: 'd', status: 'started', childAgent: 'member', childSessionID: 'child' })
const child = { agent: 'member', sessionID: 'child', rootSessionID: 'root', parentSessionID: 'root' }
const execute = step('session.status', 30, { ...child, timelineKind: 'execution', status: 'started' })
const tool = { ...child, stepId: 'q', tool: 'clickhouse_query', server: 'plant_clickhouse' }
const started = step('tool.start', 40, tool)
const input = step('tool.detail', 45, { ...tool, evidence: { input: '{"sql":"SELECT 1","other":"extra"}' } })
const ended = step('tool.end', 80, { ...tool, status: 'succeeded' })
const answer = step('text', 90, { ...child, text: '답변 본문', messageID: 'answer' })
const done = step('session.status', 100, { ...child, timelineKind: 'execution', status: 'succeeded' })
const scene = timeline => ({
  timeline,
  assignments: [{ id: 'q', session: 'child', actor: member, activity: 'terminal' }],
})

test('a running call receives input without resetting elapsed time and moves into recent activity on completion', () => {
  const initial = [question, delegate, execute, started, input]
  const current = deriveAgentActivity(scene(initial), office, member)
  assert.equal(current.status, 'tool')
  assert.equal(current.started, 40)
  assert.equal(current.current.label, '데이터 조회')
  assert.equal(current.current.server, 'plant_clickhouse')
  assert.equal(current.current.input, 'SELECT 1')
  assert.equal(current.recent.length, 0)

  const completed = deriveAgentActivity(scene([...initial, ended, answer, done]), office, member)
  assert.equal(completed.status, 'idle')
  assert.equal(completed.current, undefined)
  const query = completed.recent.find(entry => entry.tool === 'clickhouse_query')
  assert.equal(query.duration, 40)
  assert.equal(query.status, 'succeeded')
  assert.equal(query.input, 'SELECT 1')
  assert.deepEqual(query.evidence, { sessionID: 'child', messageID: 'answer' })
})

test('delegation connects both agents to the correct question despite a newer unrelated turn', () => {
  const other = step('session.status', 50, { timelineKind: 'prompt', text: '다음 질문', lot: 'second' })
  const live = scene([question, delegate, execute, started, other])
  const leader = deriveAgentActivity(live, office, lead)
  const worker = deriveAgentActivity(live, office, member)
  assert.equal(leader.status, 'delegation')
  assert.equal(worker.question, '첫 질문')
  assert.deepEqual(leader.delegates, [member])
  assert.deepEqual(worker.delegators, [lead])
})

test('private activity retains timing and tool identity without text or chat and evidence references', () => {
  const privateOffice = { ...office, display: { ...office.display, shareText: false } }
  const live = deriveAgentActivity(scene([question, delegate, execute, started, input]), privateOffice, member)
  assert.equal(live.status, 'tool')
  assert.equal(live.current.input, undefined)
  assert.equal(live.question, undefined)
  assert.deepEqual(live.delegators, [])
  const complete = deriveAgentActivity(scene([question, delegate, execute, started, input, ended, answer, done]), privateOffice, member)
  assert.equal(complete.recent[0].duration, 40)
  assert.equal(complete.recent[0].evidence, undefined)
  assert.equal(complete.recent[0].input, undefined)
  assert.doesNotMatch(JSON.stringify(complete), /SELECT|첫 질문|답변 본문/)
})

test('speech and failures update the status, and overlapping sessions keep their running calls', () => {
  const speaking = step('session.status', 85, { ...child, timelineKind: 'speech', status: 'started' })
  assert.equal(deriveAgentActivity(scene([execute, started, ended, speaking]), office, member).status, 'answer')
  const failed = step('session.status', 85, { ...child, timelineKind: 'execution', status: 'failed' })
  const activity = deriveAgentActivity(scene([execute, started, failed]), office, member)
  assert.equal(activity.status, 'error')
  assert.equal(activity.recent[0].status, 'failed')
  assert.equal(activity.recent[0].duration, 45)
  const secondRun = { ...execute, id: 'another', created: 75, sessionID: 'other', lot: 'another' }
  assert.equal(deriveAgentActivity(scene([execute, started, secondRun, failed]), office, member).status, 'thinking')
})

test('a yielded leader waits for delegates until the run is interrupted', () => {
  const completed = step('session.status', 25, { timelineKind: 'execution', status: 'succeeded' })
  assert.equal(deriveAgentActivity(scene([question, delegate, completed]), office, lead).status, 'delegation')
  const failed = step('session.status', 35, { timelineKind: 'execution', status: 'failed' })
  const interrupted = deriveAgentActivity(scene([question, delegate, completed, failed]), office, lead)
  assert.equal(interrupted.status, 'error')
  assert.equal(interrupted.recent[0].status, 'failed')
})

test('the replay cursor retains step state and timing while omitting inputs', () => {
  const before = deriveAgentActivity(scene([question, delegate, execute, started, input]), office, member, false)
  assert.equal(before.status, 'tool')
  assert.equal(before.current.input, undefined)
  assert.equal(before.recent.length, 0)
  const after = deriveAgentActivity(scene([question, delegate, execute, started, input, ended]), office, member, false)
  assert.equal(after.recent[0].duration, 40)
  assert.equal(after.recent[0].input, undefined)
})
