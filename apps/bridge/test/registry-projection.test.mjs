import assert from 'node:assert/strict'
import test from 'node:test'
import { OpenCodeClient } from '@agent-office/opencode-adapter'
import { createDefaultOffice } from '@agent-office/world'
import { Feed } from '../dist/feed.js'

test('live registry descriptions select the configured place, including a newly registered tool', async () => {
  const office = createDefaultOffice(['agent/owner', 'agent/researcher'])
  office.parts[0].leadAgent = 'agent/researcher'
  office.rules = [{ match: 'keyword:wafer metrology', activity: 'catalog' }]
  const feed = new Feed(office)
  const start = (id, tool) => ({
    id,
    type: 'session.tool.input.started',
    created: 1,
    location: { directory: '/fixture' },
    data: { sessionID: 's', assistantMessageID: 'm', id, name: 'catalog_' + tool },
  })
  const frames = [
    start('a', 'scan'),
    {
      id: 'changed',
      type: 'mcp.tools.changed',
      location: { directory: '/fixture' },
      data: { server: 'catalog' },
    },
    start('b', 'inspect'),
  ]
  let reads = 0
  const client = new OpenCodeClient({
    url: 'http://fixture.invalid',
    directory: '/fixture',
    plugin: true,
    fetch: async (url) => {
      const path = new URL(url).pathname
      if (path === '/openapi.json')
        return Response.json({
          openapi: '3.1.0',
          paths: { '/api/event': { get: {} }, '/api/mcp': { get: {} } },
        })
      if (path === '/api/info') return Response.json({ version: '2.3.2' })
      if (path === '/api/mcp')
        return Response.json({ data: [{ name: 'catalog', status: { status: 'connected' } }] })
      if (path === '/api/rpc/agent-office-observer/list') {
        const tools = (++reads === 1 ? ['scan'] : ['scan', 'inspect']).map((tool) => ({
          tool,
          server: 'catalog',
          description: 'Wafer metrology readings',
        }))
        return Response.json({ output: { tools } })
      }
      if (path === '/api/event')
        return new Response(frames.map((f) => 'data: ' + JSON.stringify(f) + '\n\n').join(''), {
          headers: { 'content-type': 'text/event-stream' },
        })
      throw Error('Unexpected fixture path')
    },
  })
  const stop = new AbortController()
  for await (const step of client.steps(stop.signal)) {
    feed.apply(step)
    if (step.callID === 'b') {
      stop.abort()
      break
    }
  }
  const assignments = feed.snapshot().scene.assignments
  assert.equal(assignments.length, 2)
  assert.deepEqual(assignments.map(a => a.actor), ['agent/researcher', 'agent/researcher'])
  assert.deepEqual(
    assignments.map((x) => x.place),
    ['resource-catalog', 'resource-catalog'],
  )
  assert.equal(reads, 2)
})

test('a running query promotes on the live clock and a delayed short completion uses its recorded time', t => {
  const office = createDefaultOffice(['agent/owner'])
  const feed = new Feed(office)
  t.after(() => feed.close())
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  const start = { id: 'start', stepId: 'q', sessionID: 's', kind: 'tool.start', created: 1000,
    agent: 'owner', server: 'plant_clickhouse', tool: 'clickhouse_query' }
  feed.apply(start)
  const job = () => feed.snapshot().scene.assignments[0]
  assert.equal(office.world.items[job().place].deskOwner, 'agent/owner')
  t.mock.timers.tick(20000)
  assert.equal(office.world.items[job().place].type, 'queryTool')
  feed.apply({ ...start, id: 'end', created: 5000, kind: 'tool.end' })
  assert.equal(office.world.items[job().place].deskOwner, 'agent/owner')
  assert.equal(job().status, 'succeeded')
})

test('live activity publishes only the input excerpt and clears it across privacy changes', t => {
  const office = createDefaultOffice(['agent/owner'])
  const feed = new Feed(office)
  t.after(() => feed.close())
  const detail = { id: 'input', stepId: 'query', kind: 'tool.detail', sessionID: 's', created: 1,
    tool: 'clickhouse_query', evidence: { input: 'SELECT 1', output: 'private result', filePath: '/private/path' } }
  feed.apply(detail)
  assert.deepEqual(feed.snapshot().scene.timeline[0].evidence, { input: 'SELECT 1' })
  office.display.shareText = false
  feed.update(office)
  feed.apply({ ...detail, id: 'private', evidence: { input: 'SELECT 2' } })
  office.display.shareText = true
  feed.update(office)
  assert.deepEqual(feed.snapshot().scene.timeline.map(step => step.tool), ['clickhouse_query', 'clickhouse_query'])
  assert.ok(feed.snapshot().scene.timeline.every(step => step.evidence === undefined))
})

test('feed publishes a friendly code and masks it on a privacy transition', t => {
  const office = createDefaultOffice(['agent/owner'])
  const feed = new Feed(office)
  t.after(() => feed.close())
  const error = { id: 'failure', kind: 'error', sessionID: 's', created: 1,
    agent: 'owner', errorMessage: 'Agent not found: "private-agent"', text: 'legacy diagnostic' }
  feed.apply(error)
  assert.equal(feed.snapshot().scene.timeline[0].failure, 'agent')
  assert.doesNotMatch(JSON.stringify(feed.snapshot()), /private-agent|legacy diagnostic/)
  office.display.shareText = false
  feed.update(office)
  assert.equal(feed.snapshot().scene.timeline[0].failure, 'environment')
  office.display.shareText = true
  feed.update(office)
  assert.equal(feed.snapshot().scene.timeline[0].failure, 'environment')
})
