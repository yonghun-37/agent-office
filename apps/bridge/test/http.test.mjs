import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter, on, once } from 'node:events'
import { openBridge } from '../dist/http.js'

const port = 8968
async function setup(t, remote = false) {
  const root = mkdtempSync(join(tmpdir(), 'bridge-r1-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const location = { directory: root, project: { id: 'work' } }
  const session = {
    id: 'ses_office',
    location,
    projectID: 'work',
    time: { created: 1, updated: 2 },
    title: 'record',
    metadata: { 'agent-office': true },
  }
  const decoys = [
    { ...session, id: 'foreign', location: { directory: '/other' } },
    { ...session, id: 'branch', fork: { sessionID: session.id } },
    { ...session, id: 'child', parentID: session.id },
    { ...session, id: 'tui', metadata: {} },
  ]
  const bus = new EventEmitter()
  const calls = []
  let subscribers = 0
  const stub = {
    location: async () => location,
    detect: async () => ({ eventPath: '/api/event' }),
    async *steps(signal) {
      subscribers++
      for await (const [step] of on(bus, 'step', { signal })) yield step
    },
    sessions: async () => ({ data: [session, ...decoys], cursor: {} }),
    session: async (id) => [session, ...decoys].find((s) => s.id === id) ?? session,
    messages: async () => ({
      data: [
        {
          id: 'm',
          type: 'assistant',
          content: [
            { type: 'reasoning', text: 'HIDDEN' },
            { type: 'text', text: 'OK' },
          ],
        },
      ],
      cursor: {},
    }),
    create: async (input) => ({ ...session, ...input }),
    prompt: async (...args) => {
      calls.push(args)
      return { id: 'inbox' }
    },
    abort: async () => ({ interrupted: true }),
    compact: async () => ({ id: 'compact' }),
    rename: async (...args) => {
      calls.push(args)
    },
    delete: async (...args) => {
      calls.push(args)
    },
  }
  mkdirSync(join(root, 'static'))
  writeFileSync(join(root, 'static/index.html'), 'future web')
  const bridge = await openBridge(
    {
      url: remote ? 'https://remote.invalid' : 'http://127.0.0.1:8967',
      project: root,
      adminPassword: 'test-password',
      staticDir: join(root, 'static'),
    },
    stub,
  )
  bridge.server.listen(port, '127.0.0.1')
  await once(bridge.server, 'listening')
  t.after(async () => bridge.close())
  const request = (path, { admin = false, value, headers, ...opts } = {}) =>
    fetch('http://127.0.0.1:' + port + path, {
      ...opts,
      headers: {
        connection: 'close',
        ...(admin && { authorization: 'Bearer test-password' }),
        ...(value && { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(value && { body: JSON.stringify(value) }),
    })
  return { root, request, calls, push: (step) => bus.emit('step', step), subscribers: () => subscribers }
}
test('ownership, public projection, conditional privacy toggle and native commands', async (t) => {
  const { request, calls } = await setup(t)
  const list = await (await request('/api/conversations')).json()
  assert.deepEqual(
    list.data.map((s) => s.id),
    ['ses_office'],
  )
  assert.doesNotMatch(await (await request('/api/conversations/ses_office')).text(), /HIDDEN/)
  for (const id of ['foreign', 'branch', 'child', 'tui']) {
    assert.equal((await request('/api/conversations/' + id, { method: 'DELETE', admin: true })).status, 404)
  }
  assert.equal(
    (await request('/api/conversations', { method: 'POST', admin: true, value: { title: 'new' } })).status,
    201,
  )
  for (const op of ['prompt', 'abort', 'compact'])
    assert.ok(
      (
        await request('/api/conversations/ses_office/' + op, {
          method: 'POST',
          admin: true,
          value: { text: 'hello' },
        })
      ).ok,
    )
  assert.ok(
    (
      await request('/api/conversations/ses_office', {
        method: 'PATCH',
        admin: true,
        value: { title: 'edited' },
      })
    ).ok,
  )
  assert.equal(
    (await request('/api/conversations/ses_office', { method: 'DELETE', admin: true })).status,
    204,
  )
  assert.deepEqual(calls, [['ses_office', 'hello'], ['ses_office', 'edited'], ['ses_office']])
  const r = await request('/api/office'),
    value = await r.json(),
    headers = { 'if-match': r.headers.get('etag') }
  value.display.shareText = false
  const save = () => request('/api/office', { method: 'PUT', value, headers, admin: true })
  assert.equal((await save()).status, 200)
  assert.equal((await save()).status, 412)
  assert.equal((await request('/api/conversations')).status, 403)
  assert.equal((await request('/api/conversations/ses_office', { admin: true })).status, 200)
})
test('one upstream subscription and sequenced downstream resume across privacy changes', async (t) => {
  const { request, subscribers } = await setup(t)
  const streams = []
  try {
    for (let i = 0; i < 2; i++) {
      const controller = new AbortController()
      const response = await request('/api/stream', { signal: controller.signal })
      const reader = response.body.getReader()
      const frame = new TextDecoder().decode((await reader.read()).value)
      assert.match(frame, /event: snapshot/)
      streams.push({ controller, reader, seq: frame.match(/id: (\d+)/)[1] })
    }
    assert.equal(subscribers(), 1)
    const r = await request('/api/office'),
      value = await r.json()
    value.display.shareText = false
    assert.ok(
      (
        await request('/api/office', {
          method: 'PUT',
          value,
          headers: { 'if-match': r.headers.get('etag') },
          admin: true,
        })
      ).ok,
    )
    const retry = new AbortController()
    try {
      const replay = await request('/api/stream', {
        headers: { 'last-event-id': streams[0].seq },
        signal: retry.signal,
      })
      const event = new TextDecoder().decode((await replay.body.getReader().read()).value)
      assert.match(event, /event: snapshot/)
      assert.ok(Number(event.match(/id: (\d+)/)[1]) > Number(streams[0].seq))
    } finally {
      retry.abort()
    }
  } finally {
    for (const s of streams) s.controller.abort()
  }
})
test('admin native config partial edits preserve comments and hide credentials; remote file access denied', async (t) => {
  const { root, request } = await setup(t)
  writeFileSync(
    join(root, 'opencode.jsonc'),
    '{\n  // kept\n  "model":"a",\n  "providers":{"p":{"settings":{"apiKey":"secret-value","baseURL":"https://test.invalid/v1?access_token=query-secret"}}},\n  "mcp":{"servers":{"p":{"command":["node","script.mjs","--token","arg-secret"]}}}\n}\n',
  )
  assert.equal((await request('/api/native/config')).status, 401)
  const r = await request('/api/native/config', { admin: true })
  assert.doesNotMatch(await r.text(), /secret-value|query-secret|arg-secret/)
  const save = await request('/api/native/config', {
    method: 'PUT',
    admin: true,
    headers: { 'if-match': r.headers.get('etag') },
    value: { edits: [{ path: ['model'], value: 'b' }] },
  })
  assert.equal(save.status, 200)
  assert.match(readFileSync(join(root, 'opencode.jsonc'), 'utf8'), /\/\/ kept/)
  const agent = '/api/native/agents/reviewer',
    doc = await request(agent, { admin: true })
  assert.equal(
    (
      await request(agent, {
        method: 'PUT',
        admin: true,
        headers: { 'if-match': doc.headers.get('etag') },
        value: { text: 'Review work.' },
      })
    ).status,
    200,
  )
  assert.equal((await (await request(agent, { admin: true })).json()).text, 'Review work.')
  assert.equal(await (await request('/')).text(), 'future web')
})
test('remote observation respects local office privacy while native project files stay locked', async (t) => {
  const { request } = await setup(t, true)
  assert.equal((await request('/api/native/config', { admin: true })).status, 403)
  assert.equal((await request('/api/snapshot')).status, 200)
  const before = await request('/api/office'),
    office = await before.json()
  office.display.shareText = false
  assert.ok(
    (
      await request('/api/office', {
        method: 'PUT',
        admin: true,
        headers: { 'if-match': before.headers.get('etag') },
        value: office,
      })
    ).ok,
  )
  assert.equal((await request('/api/conversations')).status, 403)
})

test('private chat cannot be replayed or resurrected when the office reopens', async () => {
  const { Feed } = await import('../dist/feed.js')
  const { createDefaultOffice } = await import('@agent-office/world')
  const office = createDefaultOffice(),
    feed = new Feed(office)
  const step = { id: '1', sessionID: 's', agent: 'a', kind: 'text', created: 1, text: 'before privacy' }
  feed.apply(step)
  assert.match(JSON.stringify(feed.snapshot()), /before privacy/)
  office.display.shareText = false
  feed.update(office)
  feed.apply({ ...step, id: '2', text: 'inside private session' })
  assert.equal(feed.snapshot().scene.chat.length, 0)
  office.display.shareText = true
  feed.update(office)
  assert.doesNotMatch(JSON.stringify(feed.snapshot()), /before privacy|inside private session/)
})

test('project-scoped Steps reach live clients and replay from the exact cursor', async (t) => {
  const { root, request, push } = await setup(t)
  const controller = new AbortController()
  try {
    const stream = await request('/api/stream', { signal: controller.signal }),
      reader = stream.body.getReader()
    const frame = async () => new TextDecoder().decode((await reader.read()).value)
    const start = (await frame()).match(/^id: (\d+)/)[1]
    const step = {
      id: 'test-step',
      sessionID: 's',
      created: 10,
      kind: 'text',
      text: 'visible assistant text',
    }
    push({ ...step, directory: '/outside', id: 'outside', text: 'unrelated content' })
    push({ ...step, directory: root })
    const delta = await frame()
    assert.match(delta, /event: delta/)
    assert.match(delta, /visible assistant text/)
    assert.doesNotMatch(delta, /unrelated content/)
    assert.ok(!delta.includes(root))
    const snapshot = await (await request('/api/snapshot')).json()
    assert.equal(snapshot.scene.timeline.length, 1)
    assert.equal(snapshot.scene.timeline[0].id, 'test-step')
    assert.equal(Number(start) + 1, snapshot.sequence)
    const replay = await request('/api/stream?since=' + start, { signal: controller.signal })
    assert.equal(new TextDecoder().decode((await replay.body.getReader().read()).value), delta)
  } finally {
    controller.abort()
  }
})

test('an active tool keeps its assignment when timeline retention rolls over', async () => {
  const { Feed } = await import('../dist/feed.js')
  const { createDefaultOffice } = await import('@agent-office/world')
  const feed = new Feed(createDefaultOffice())
  const call = {
    id: 'start',
    kind: 'tool.start',
    created: 0,
    sessionID: 's',
    agent: 'reviewer',
    tool: 'catalog_search',
    server: 'plant_catalog',
    callID: 'call',
  }
  feed.apply(call)
  // Use status-only events: these still advance the live ring/sequence.
  for (let i = 0; i < 1024; i++)
    feed.apply({ id: 'idle' + i, kind: 'session.status', sessionID: 'other', created: i + 1 })
  const active = feed.snapshot().scene
  assert.ok(!active.timeline.some((s) => s.id === 'start'))
  assert.equal(active.assignments.length, 1)
  assert.equal(active.assignments[0].status, 'running')
  feed.apply({ ...call, id: 'finish', kind: 'tool.end', status: 'succeeded' })
  assert.equal(feed.snapshot().scene.assignments[0].status, 'succeeded')
})
