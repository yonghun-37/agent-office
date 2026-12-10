import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { StepNormalizer } from '../dist/index.js'

test('replays native v2 fixture with exact MCP identity and child ownership', async () => {
  const input = await readFile(new URL('./fixtures/v2.3.2-timeline.jsonl', import.meta.url), 'utf8')
  const normalizer = new StepNormalizer(['plant', 'plant_catalog', 'plant_docs'])
  const events = input.trim().split('\n').map(JSON.parse)
  const steps = events.flatMap((event) => [...normalizer.normalize(event), ...normalizer.normalize(event)])
  assert.equal(
    steps.filter(
      (step) =>
        step.kind === 'tool.start' && step.server === 'plant_catalog' && step.tool === 'catalog_search',
    ).length,
    1,
  )
  assert.equal(steps.find((step) => step.tool === 'read').parentSessionID, 'ses_0001')
  assert.ok(steps.some((step) => step.kind === 'delegation' && step.childSessionID === 'ses_0020'))
  assert.ok(steps.some((step) => step.kind === 'todo' && step.todo[0].status === 'completed'))
})

test('cumulative Code Mode metadata emits each transition once even without progress', () => {
  const normalizer = new StepNormalizer(['catalog'])
  let seq = 0
  function event(type, data) {
    return normalizer.normalize({
      type,
      id: 'evt_' + ++seq,
      created: seq,
      location: { directory: '/p' },
      data: { sessionID: 's', assistantMessageID: 'm', id: 'c', ...data },
    })
  }
  event('session.tool.input.started', { name: 'execute' })
  const rows = [{ tool: 'catalog.search', status: 'running' }]
  assert.equal(event('session.tool.progress', { metadata: { toolCalls: rows } })[0].kind, 'tool.start')
  assert.equal(event('session.tool.progress', { metadata: { toolCalls: rows } }).length, 0)
  const done = event('session.tool.success', {
    metadata: {
      toolCalls: [
        { ...rows[0], status: 'completed' },
        { ...rows[0], status: 'interrupted' },
      ],
    },
  })
  assert.deepEqual(
    done.map((s) => [s.kind, s.tool, s.status]),
    [
      ['tool.end', 'search', 'succeeded'],
      ['tool.start', 'search', 'started'],
      ['tool.end', 'search', 'cancelled'],
      ['tool.end', 'execute', 'succeeded'],
    ],
  )
})

test('a delegated session preserves its inherited part before the parent reports or after reconnect', () => {
  const normalizer = new StepNormalizer()
  normalizer.seedSession('root', 'lead')
  normalizer.seedSession('child', 'specialist', 'root', {
    'agent-office-routing': [{ partId: 'spkg', source: 'rule', created: 1 }],
  })
  const steps = normalizer.normalize({
    type: 'session.tool.input.started', id: 'child-work', created: 2,
    data: { sessionID: 'child', assistantMessageID: 'm', id: 'call', name: 'query' },
  })
  assert.equal(steps[0].partId, 'spkg')
})
