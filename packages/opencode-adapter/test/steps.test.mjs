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

test('evidence pairs actual called arguments with the matching terminal result, with bounded redacted values', () => {
  const n = new StepNormalizer(['catalog'])
  let seq = 0
  const event = (type, data) => n.normalize({id: String(++seq), created: seq, type,
    data: {sessionID: 'root', assistantMessageID: 'm', id: 'call', ...data}})
  event('session.tool.input.started', {name:'catalog_search'})
  const [running] = event('session.tool.called', {input: {query:'wafer', apiKey:'do-not-store', nested:{password:'do-not-store'}}})
  assert.equal(running.kind, 'tool.detail')
  assert.match(running.evidence.input, /wafer/)
  assert.doesNotMatch(running.evidence.input, /do-not-store/)
  const [end] = event('session.tool.success', {content:[
    {type:'text', text:'Authorization: Bearer do-not-store\nresult: wafer ' + 'x'.repeat(6000)},
    {type:'resource', resource:{uri:'mcp://catalog/wafer'}},
  ]})
  assert.equal(end.server, 'catalog')
  assert.match(end.evidence?.input ?? '', /wafer/)
  assert.match(end.evidence.output, /result: wafer/)
  assert.deepEqual(end.evidence.resources, ['mcp://catalog/wafer'])
  assert.ok(end.evidence.output.length <= 2048)
  assert.doesNotMatch(JSON.stringify(end.evidence), /do-not-store/)
})

test('native inbox delivery, not enqueue or the child completion, exposes the returned member result', async () => {
  const input = await readFile(new URL('./fixtures/v2.3.2-timeline.jsonl', import.meta.url), 'utf8')
  const n = new StepNormalizer(['plant_catalog','plant_docs'])
  const steps = input.trim().split('\n').map(JSON.parse).flatMap(event => n.normalize(event))
  const receipts = steps.filter(s => s.id.startsWith('artifact/receipt/'))
  assert.equal(receipts.length, 1)
  assert.match(receipts[0].id, /evt_0043/)
  assert.equal(receipts[0].childSessionID, 'ses_0020')
  assert.equal(receipts[0].childAgent, 'office-researcher')
  assert.equal(receipts[0].evidence.output, 'redacted')
})

test('binary attachments retain their type and suppress base64 payloads in excerpts', async () => {
  const { captureToolEvidence } = await import('../dist/index.js')
  const content = [{type:'image', mimeType:'image/png', data:'iVBORw0KGgo' + 'A'.repeat(1024*1024)}]
  const e = captureToolEvidence('read', undefined, {path:'plot.png'}, content)
  assert.match(e.output,/image\/png/)
  assert.doesNotMatch(e.output,/iVBOR/)
  assert.equal(e.filePath,'plot.png')
})

test('direct and Code Mode calls retain only the fab-context signal with sharing off', () => {
  const n = new StepNormalizer('project', ['plant'], false)
  let seq = 0
  const send = (type, data) => n.normalize({ id: String(++seq), created: seq, type,
    data: { sessionID: 'root', assistantMessageID: 'm', id: 'call', ...data } })
  send('session.tool.input.started', { name: 'plant.query' })
  const [direct] = send('session.tool.called', { input: { sql: "SELECT * FROM lots WHERE lot_id='private-lot'" } })
  assert.equal(direct.kind, 'tool.detail')
  assert.equal(direct.fabContext, true)
  assert.doesNotMatch(JSON.stringify(direct), /private-lot/)
  send('session.tool.input.started', { id: 'wrapper', name: 'execute' })
  const inner = send('session.tool.progress', { id: 'wrapper', metadata: { toolCalls: [
    { tool: 'plant.query', input: { equipmentId: 'private-id' }, status: 'running' },
  ] } })[0]
  assert.equal(inner.fabContext, true)
  assert.doesNotMatch(JSON.stringify(inner), /private-id/)
})

test('a native agent switch takes effect before the next execution and its delegation', () => {
  const normalizer = new StepNormalizer()
  normalizer.seedSession('root', 'cpkg-lead')
  const event = (type, id, data = {}) => normalizer.normalize({ type, id, created: Number(id),
    data: { sessionID: 'root', ...data } })
  event('session.agent.selected', '1', { agent: 'team-lead' })
  event('session.inbox.enqueued', '2', { inboxID: 'request',
    item: { type: 'user', payload: { metadata: { 'agent-office-leader-routing': true } } } })
  event('session.inbox.delivered', '3', { inboxID: 'request' })
  assert.equal(event('session.execution.started', '4')[0].agent, 'team-lead')
  const [child] = normalizer.normalize({
    type: 'session.created', id: '5', created: 5,
    data: { sessionID: 'child', parentID: 'root', agent: 'spkg-lead' },
  })
  assert.equal(child.lot, 'root:request')
  assert.equal(child.agent, 'spkg-lead')
})
