import test from 'node:test'
import assert from 'node:assert/strict'
import { records } from '../src/records.ts'

const office = {
  display: { titles: {}, shareText: true },
  avatars: { 'agent/lead': { displayName: '리더' }, 'agent/worker': { displayName: '구조 분석' } },
  activities: {},
  world: { items: {} },
}
const step = (id, kind, agent, text, extra = {}) => ({
  id: String(id),
  created: id,
  sessionID: 'root',
  kind,
  agent,
  text,
  ...extra,
})
const child = { parentSessionID: 'root', rootSessionID: 'root', sessionID: 'child' }
const timeline = [
  step(1, 'session.status', 'user', '질문 A', { timelineKind: 'prompt' }),
  step(2, 'delegation', 'lead', '', { childAgent: 'worker' }),
  step(3, 'session.status', 'user', '내부 지시', { timelineKind: 'prompt', ...child }),
  ...[4, 5, 6].map((n) => step(n, 'tool.start', 'worker', '', { tool: '검색', stepId: String(n), ...child })),
  step(7, 'text', 'worker', '**분석 결과**', { ...child }),
  step(8, 'text', 'lead', '결론 A', { messageID: 'answer' }),
  step(9, 'session.status', 'user', '질문 A', { timelineKind: 'prompt' }),
  step(10, 'error', 'lead', '상세 오류'),
]
const messages = [
  { id: 'q1', type: 'user', text: '질문 A', created: 1 },
  { id: 'answer', type: 'assistant', agent: 'lead', text: '결론 A', created: 8 },
  { id: 'q2', type: 'user', text: '질문 A', created: 9 },
]
const scene = { timeline, assignments: [] }

test('chat preserves repeated root questions, individual speakers, handoffs and repeated tool calls', () => {
  const rows = records(scene, office, 'root', messages)
  assert.deepEqual(
    rows.map((r) => r.kind),
    ['question', 'delegation', 'work', 'reply', 'reply', 'question', 'error'],
  )
  assert.equal(rows[1].what, '리더 → 구조 분석에게 요청')
  assert.deepEqual(
    rows[2].calls.map((c) => c.tool),
    ['검색', '검색', '검색'],
  )
  assert.deepEqual(
    rows.slice(3, 5).map((r) => [r.who, r.what]),
    [
      ['구조 분석', '**분석 결과**'],
      ['리더', '결론 A'],
    ],
  )
  assert.deepEqual(
    records({ ...scene, timeline: [] }, office, 'root', messages).map((r) => r.kind),
    ['question', 'reply', 'question'],
  )
})

test('private records contain only activity labels, even with unredacted native messages and timeline', () => {
  const rows = records(
    scene,
    { ...office, display: { ...office.display, shareText: false } },
    'root',
    messages,
  )
  assert.doesNotMatch(JSON.stringify(rows), /질문 A|분석 결과|결론 A|내부 지시|상세 오류/)
  assert.ok(rows.some((r) => r.kind === 'work'))
  assert.ok(rows.every((r) => !['reply', 'question'].includes(r.kind)))
})

test('seeking a replay reveals only the question and calls reached by the cursor', () => {
  const at = (n) => records({ ...scene, timeline: timeline.slice(0, n) }, office, 'root', [])
  assert.deepEqual(at(0), [])
  assert.deepEqual(
    at(1).map((r) => r.kind),
    ['question'],
  )
  assert.deepEqual(
    at(6).map((r) => r.kind),
    ['question', 'delegation', 'work'],
  )
  assert.equal(at(6)[2].what, '작업 중 · 도구 3건')
  assert.equal(at(7).at(-1).who, '구조 분석')
})
