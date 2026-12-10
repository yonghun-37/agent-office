import assert from 'node:assert/strict'
import test from 'node:test'
import { StepNormalizer } from '../dist/steps.js'

test('scoped turns dedupe repeat frames and snapshots and keep private arguments out', () => {
  const n = new StepNormalizer('office', ['fab'], false)
  n.register({ id: 'root', agent: 'lead' })
  let i = 0
  const event = (type, data) => ({ type, id: 'evt_' + ++i, created: i, data: { sessionID: 'root', ...data } })
  n.apply(
    event('session.inbox.enqueued', { inboxID: 'u1', item: { type: 'user', payload: { text: 'private' } } }),
  )
  n.apply(event('session.inbox.delivered', { inboxID: 'u1' }))
  const tool = { assistantMessageID: 'm', id: 'call1' }
  const start = event('session.tool.input.started', { ...tool, name: 'execute' })
  assert.equal(n.apply(start)[0].lot, 'root:u1')
  assert.deepEqual(n.apply(start), [])
  const row = { tool: 'fab.inspect', status: 'running', input: { secret: 'hidden' } }
  const snap = () => event('session.tool.progress', { ...tool, metadata: { toolCalls: [row] } })
  const nested = n.apply(snap()).find((s) => s.tool === 'inspect')
  assert.equal(nested.server, 'fab')
  assert(!JSON.stringify(nested).includes('hidden'))
  assert.equal(n.apply(snap()).filter((s) => s.tool === 'inspect').length, 0)
  row.status = 'completed'
  assert.equal(n.apply(snap()).find((s) => s.tool === 'inspect').stepId, nested.stepId)
  row.status = 'running'
  assert.equal(n.apply(snap()).filter((s) => s.tool === 'inspect').length, 0)
  assert.equal(n.apply(event('session.reasoning.ended', { text: 'private' })).length, 0)
})
