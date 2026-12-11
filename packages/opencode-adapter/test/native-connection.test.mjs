import assert from 'node:assert/strict'
import test from 'node:test'
import { OpenCodeClient } from '../dist/native-client.js'
const url = 'https://example.invalid/mount/'
const event = (id, seq, type, data) => ({
  id,
  type,
  data: { sessionID: 's', ...data },
  created: seq,
  durable: { seq },
  location: { directory: '/p' },
})
const sse = (...events) =>
  new Response(events.map((e) => 'data: ' + JSON.stringify(e) + '\r\n\r\n').join(''), {
    headers: { 'content-type': 'text/event-stream' },
  })
const json = (body) => Response.json(body)
const session = {
  id: 's',
  location: { directory: '/p' },
  agent: 'lead',
  projectID: 'p',
  time: { created: 1, updated: 1 },
}
test('reconnects once, repairs the durable gap and deduplicates overlapping live frames', async () => {
  let opened = 0,
    replayed = 0
  const start = event('one', 1, 'session.tool.input.started', {
    assistantMessageID: 'm',
    id: 'c',
    name: 'read',
  })
  const end = event('two', 2, 'session.tool.success', { assistantMessageID: 'm', id: 'c' })
  const final = event('three', 3, 'session.text.ended', { assistantMessageID: 'm', ordinal: 0, text: 'done' })
  const paths = {
    '/api/event': { get: {} },
    '/api/session': { get: {} },
    '/api/experimental/session/{sessionID}/log': { get: {} },
  }
  const fetcher = async (value, init) => {
    assert.equal(init.headers.get('Authorization'), 'Basic ' + Buffer.from('user:pass').toString('base64'))
    assert.equal(init.redirect, 'error')
    const req = new URL(value)
    switch (req.pathname) {
      case '/mount/openapi.json':
        return json({ openapi: '3.1.0', paths })
      case '/mount/api/info':
        return json({ version: '2.3.2' })
      case '/mount/api/session':
        return json({ data: [session], cursor: {} })
      case '/mount/api/event':
        return ++opened === 1 ? sse(start) : sse(end, final)
      case '/mount/api/experimental/session/s/log':
        assert.equal(req.searchParams.get('after'), '1')
        replayed++
        return sse(end)
      default:
        throw new Error('Unexpected ' + req.pathname)
    }
  }
  const client = new OpenCodeClient({
    url,
    directory: '/p',
    username: 'user',
    password: 'pass',
    fetch: fetcher,
  })
  const stop = new AbortController(),
    seen = []
  for await (const step of client.steps(stop.signal)) {
    seen.push(step.kind)
    if (step.kind === 'text') {
      stop.abort()
      break
    }
  }
  assert.deepEqual(seen, ['tool.start', 'tool.end', 'text'])
  assert.equal(opened, 2)
  assert.equal(replayed, 1)
})

test('probes when OpenAPI is hidden, rejecting HTML shells and unadvertised commands', async () => {
  const fetcher = async (input, init) => {
    assert.equal(init.method, 'GET')
    const path = new URL(input).pathname.slice('/mount'.length)
    if (path === '/api/event') return sse({ type: 'server.connected', data: {}, id: 'hello' })
    if (path === '/api/info') return json({ version: '2.3.2' })
    if (path === '/api/agent') return json({ data: [{ id: 'build' }], location: { directory: '/p' } })
    return new Response('<html/>', { headers: { 'Content-Type': 'text/html' } })
  }
  const client = new OpenCodeClient({ url, fetch: fetcher })
  const caps = await client.detect()
  assert.equal(caps.agents, true)
  assert.equal(caps.config, false)
  assert.equal(caps.eventPath, '/api/event')
  assert.equal(caps.source, 'probe')
  assert.deepEqual(await client.agents(), [{ id: 'build' }])
  await assert.rejects(client.create(), (e) => e.status === 501)
})

test('attaching mid-run primes live tool names from the active session log', async () => {
  const start = event('name', 1, 'session.tool.input.started', {
    assistantMessageID: 'm',
    id: 'c',
    name: 'read',
  })
  const end = event('end', 2, 'session.tool.success', { assistantMessageID: 'm', id: 'c' })
  const paths = {
    '/api/event': { get: {} },
    '/api/session': { get: {} },
    '/api/session/active': { get: {} },
    '/api/experimental/session/{sessionID}/log': { get: {} },
  }
  const fetcher = async (input) => {
    switch (new URL(input).pathname) {
      case '/mount/openapi.json':
        return json({ openapi: '3.1.0', paths })
      case '/mount/api/info':
        return json({ version: '2.3.2' })
      case '/mount/api/session':
        return json({ data: [session], cursor: {} })
      case '/mount/api/session/active':
        return json({ data: { s: { type: 'running' } } })
      case '/mount/api/experimental/session/s/log':
        return sse(start)
      case '/mount/api/event':
        return sse(end)
      default:
        throw new Error('unexpected route')
    }
  }
  const client = new OpenCodeClient({ url, fetch: fetcher, directory: '/p' })
  const signal = AbortSignal.timeout(1200)
  const got = []
  for await (const s of client.steps(signal)) {
    got.push([s.kind, s.tool])
    if (s.kind === 'tool.end') break
  }
  assert.deepEqual(got, [
    ['tool.start', 'read'],
    ['tool.end', 'read'],
  ])
})

test('directory-less config updates refresh MCP names for nested execute calls', async () => {
  let mcpReads = 0
  const nestedStart = event('nested', 3, 'session.tool.progress', {
    assistantMessageID: 'm',
    id: 'wrapper',
    metadata: { toolCalls: [
      { tool: 'plant.clickhouse_query', input: { query: 'select 1' }, status: 'running' },
    ] },
  })
  const live = sse(
    { id: 'connected', type: 'server.connected', data: {} },
    { id: 'shutdown', type: 'location.shutdown', data: {}, location: { directory: '/p' } },
    { id: 'foreign', type: 'server.instance.disposed', data: { directory: '/foreign' } },
    event('wrapper', 1, 'session.tool.input.started', { assistantMessageID: 'm', id: 'wrapper', name: 'execute' }),
    { id: 'config', type: 'config.updated', data: {}, created: 2 },
    nestedStart,
    event('speech', 4, 'session.text.ended', { assistantMessageID: 'm', ordinal: 0, text: 'done' }),
  )
  const paths = {
    '/api/event': { get: {} },
    '/api/mcp': { get: {} },
    '/api/session': { get: {} },
  }
  const fetcher = async (input) => {
    switch (new URL(input).pathname) {
      case '/mount/openapi.json':
        return json({ openapi: '3.1.0', paths })
      case '/mount/api/info':
        return json({ version: '2.3.2' })
      case '/mount/api/session':
        return json({ data: [session], cursor: {} })
      case '/mount/api/mcp':
        mcpReads++
        return json({ data: mcpReads === 1 ? [] : [{ name: 'plant', status: { status: 'connected' } }] })
      case '/mount/api/event':
        return live
      default:
        throw new Error('Unexpected fixture path ' + new URL(input).pathname)
    }
  }
  const client = new OpenCodeClient({ url, fetch: fetcher })
  const notifications = []
  const stop = new AbortController()
  const steps = []
  for await (const step of client.steps(stop.signal, undefined, undefined, (...args) => notifications.push(args))) {
    steps.push(step)
    if (step.kind === 'text') {
      stop.abort()
      break
    }
  }
  assert.equal(mcpReads, 2)
  assert.deepEqual(notifications, [
    [undefined, 'server.connected'],
    ['/p', 'location.shutdown'],
    ['/foreign', 'server.instance.disposed'],
    [undefined, 'config.updated'],
  ])
  assert.ok(steps.some((step) => step.tool === 'clickhouse_query' && step.server === 'plant'))
})

test('bridge shutdown cancels a silent open event reader', async () => {
  const stop = new AbortController()
  let cancelled = false
  const fetcher = async (input) => {
    switch (new URL(input).pathname) {
      case '/mount/openapi.json':
        return json({ openapi: '3.1.0', paths: { '/api/event': { get: {} } } })
      case '/mount/api/info':
        return json({ version: '2.3.2' })
      case '/mount/api/event':
        return new Response(
          new ReadableStream({
            cancel() {
              cancelled = true
            },
          }),
          {
            headers: { 'content-type': 'text/event-stream' },
          },
        )
      default:
        throw new Error('unexpected route')
    }
  }
  const client = new OpenCodeClient({ url, fetch: fetcher })
  const stream = client.steps(stop.signal, () => setImmediate(() => stop.abort()))
  assert.equal((await stream.next()).done, true)
  assert.equal(cancelled, true)
})

test('uses native agent switching and retains the per-prompt part on the durable inbox event', async () => {
  const calls = []
  const client = new OpenCodeClient({url, directory: '/p', fetch: async (value, init) => {
    const path = new URL(value).pathname.slice('/mount'.length)
    if (path === '/openapi.json') return json({openapi: '3.1.0', paths: {
      '/api/session/{sessionID}/agent': {post: {}}, '/api/session/{sessionID}/prompt': {post: {}}, '/api/session/{sessionID}/generate': {post:{}},
    }})
    if (path === '/api/info') return json({version:'2.3.2'})
    calls.push([path, JSON.parse(init.body)])
    return path.endsWith('/agent') ? new Response(null, { status: 204 }) :
      path.endsWith('/prompt') ? json({ data: {id:'message',sessionID:'s'} }) : json({data:{text:'spkg'}})
  }})
  await client.switchAgent('s','spkg-lead')
  await client.prompt('s','질문','spkg')
  assert.equal(await client.generateText('s', '분류'), 'spkg')
  assert.deepEqual(calls, [
    ['/api/session/s/agent', {agent:'spkg-lead'}],
    ['/api/session/s/prompt', {text:'질문',metadata:{'agent-office-part':'spkg'}}],
    ['/api/session/s/generate', {prompt:'분류'}],
  ])
  const { StepNormalizer } = await import('../dist/index.js')
  const normalizer = new StepNormalizer()
  const send = (id, type, data) => normalizer.normalize(event(id, 1, type, data))
  assert.equal(send('q','session.inbox.enqueued',{inboxID:'i',item:{type:'user',payload:calls[1][1]}})[0].partId,'spkg')
  send('d','session.inbox.delivered',{inboxID:'i'})
  assert.equal(send('tool','session.tool.input.started',{id:'t',assistantMessageID:'m',name:'query'})[0].partId,'spkg')
})

test('an independent upstream can expose its installed tool registry with detailed event capture off', async () => {
  const tool = { server: 'plant', tool: 'inspect', description: 'Inspect equipment' }
  const client = new OpenCodeClient({
    url, directory: '/p',
    fetch: async (input) => {
      const path = new URL(input).pathname
      if (path === '/mount/openapi.json')
        return json({ openapi: '3.1.0', paths: { '/api/rpc/{rpcID}/{method}': { post: {} } } })
      if (path === '/mount/api/info') return json({ version: '2.3.2' })
      if (path === '/mount/api/rpc/agent-office-observer/list') return json({ output: { tools: [tool] } })
      throw new Error('Unexpected fixture path ' + path)
    },
  })
  assert.deepEqual((await client.inventory()).tools, [tool])
  assert.equal((await client.detect()).plugin, false)
})
