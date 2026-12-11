import assert from 'node:assert/strict'
import test from 'node:test'
import { teamQuestion } from '../src/team-question.ts'

const prompt = { id: 'event', lot: 'root:turn', kind: 'session.status', sessionID: 'root', timelineKind: 'prompt', status: 'started', created: 11, partId: 'spkg' }
const done = { ...prompt, id: 'done', timelineKind: 'execution', status: 'succeeded', created: 30 }
const office = { parts: [{ id: 'spkg' }, { id: 'cpkg' }], routing: { defaultPartId: 'cpkg', rules: [] } }

test('live and replay use the same native turn without modifying any record', () => {
  const events = [prompt, { ...done, sessionID: 'sub', parentSessionID: 'root' }]
  const before = structuredClone(events)
  const expected = { id: prompt.lot, partId: 'spkg', startedAt: 11 }
  assert.deepEqual(teamQuestion(events, office), expected)
  assert.deepEqual(teamQuestion([...events, done], office), { ...expected, finishedAt: 30 })
  assert.deepEqual(teamQuestion(events, office), expected)
  assert.deepEqual(events, before)
})

test('an overlapping session finishing does not end another open question', () => {
  const other = { ...prompt, id: 'second', lot: 'other:turn', sessionID: 'other', created: 15 }
  const cancelled = { ...other, status: 'cancelled', created: 20 }
  assert.equal(teamQuestion([prompt, other, cancelled], office).id, prompt.lot)
  assert.equal(teamQuestion([other, cancelled], office).finishedAt, 20)
  assert.equal(teamQuestion([], office), undefined)
})

test('a leader yielding to native delegates is active until the final root run ends', () => {
  const start = { ...prompt, id: 'call', kind: 'delegation', timelineKind: 'delegation', stepId: 'task' }
  const launched = [prompt, start, done]
  assert.equal(teamQuestion(launched, office).finishedAt, undefined)
  const collected = [...launched, { ...start, id: 'report', status: 'succeeded', created: 40 }]
  assert.equal(teamQuestion(collected, office).finishedAt, undefined)
  const end = teamQuestion([...collected, { ...done, id: 'final', created: 50 }], office)
  assert.equal(end.finishedAt, 50)
  assert.deepEqual(end.workIds, ['task'])
})

test('a leader-routed turn waits for the assigned part, then starts that part at handoff', () => {
  const awaiting = { ...prompt, partId: undefined, leaderRouting: true }
  assert.equal(teamQuestion([awaiting], office).partId, '')
  const child = { ...awaiting, id: 'child', sessionID: 'sub', parentSessionID: 'root', rootSessionID: 'root',
    timelineKind: 'session', partId: 'spkg', created: 20 }
  assert.deepEqual(teamQuestion([awaiting, child], office), { id: prompt.lot, partId: 'spkg', startedAt: 20 })
})
