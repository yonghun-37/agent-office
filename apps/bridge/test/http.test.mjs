import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter, on } from 'node:events'
import { createServer } from 'node:http'
import { openBridge } from '../dist/http.js'
import { addSpace } from '@agent-office/world/decor'
import { createDefaultOffice } from '@agent-office/world'
import { listen } from '../../../scripts/test-network.mjs'

async function setup(t, remote = false, password = 'test-password', prepare = () => {}) {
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
    config: async () => [
      { type: 'document', path: '/outside/opencode.json', info: { agents: { global: {} } } },
      { type: 'document', path: join(root, 'opencode.json'), info: { model: 'remote/test', agents: { qa: {} } } },
    ],
    agents: async () => [{ id: 'build' }, { id: 'worker', mode: 'subagent' }],
    models: async () => [{ providerID: 'p', id: 'model' }],
    mcp: async () => [{ name: 'catalog', status: { status: 'connected' } }],
    inventory: async () => ({
      tools: [{ server: 'catalog', tool: 'search', description: 'Search catalog' }],
    }),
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
      while (args.length && args.at(-1) === undefined) args.pop()
      calls.push(args)
      return { id: 'inbox' }
    },
    abort: async () => ({ interrupted: true }),
    activeSessionIDs: async () => undefined,
    compact: async () => ({ id: 'compact' }),
    rename: async (...args) => {
      calls.push(args)
    },
    delete: async (...args) => {
      calls.push(args)
    },
  }
  if (!remote) {
    mkdirSync(join(root, '.opencode/agents'), { recursive: true })
    writeFileSync(join(root, '.opencode/agents/worker.md'), 'Review.')
  }
  prepare(root)
  mkdirSync(join(root, 'static'))
  writeFileSync(join(root, 'static/index.html'), 'future web')
  const bridge = await openBridge(
    {
      url: remote ? 'https://remote.invalid' : 'http://127.0.0.1',
      project: root,
      adminPassword: password,
      staticDir: join(root, 'static'),
    },
    stub,
  )
  const base = await listen(bridge.server)
  t.after(async () => bridge.close())
  const request = (path, { admin = false, value, headers, ...opts } = {}) =>
    fetch(base + path, {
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
test('conversation links serve the application shell only at the supported paths', async (t) => {
  const { request } = await setup(t)
  for (const path of ['/c/ses_office', '/p/second/c/ses_office']) {
    const response = await request(path)
    assert.equal(response.status, 200)
    assert.equal(await response.text(), 'future web')
    assert.equal((await request(path, { method: 'HEAD' })).status, 200)
  }
  assert.equal((await request('/c/%')).status, 400)
  for (const path of ['/c/', '/c/id/extra', '/c/a%2Fb', '/c/illegal%3Fid', '/missing.js'])
    assert.equal((await request(path)).status, 404)
})


test('the stats endpoint returns only report rows', async (t) => {
  const { request } = await setup(t)
  assert.deepEqual(await (await request('/api/stats')).json(), { rows: [] })
})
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
  assert.equal((await request('/api/conversations/ses_office')).status, 403)
  assert.equal((await request('/api/conversations/ses_office', { admin: true })).status, 200)
  value.display.shareText = true
  headers['if-match'] = (await request('/api/office')).headers.get('etag')
  assert.equal((await save()).status, 200)
  assert.equal((await (await request('/api/conversations/ses_office')).json()).title, '대화 1건')
  assert.equal((await (await request('/api/conversations')).json()).data[0].title, '대화 1건')
  assert.equal((await request('/api/conversations/missing')).status, 404)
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
  assert.doesNotMatch(
    await (await request('/api/native/config')).text(),
    /secret-value|query-secret|arg-secret/,
  )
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
test('external settings show the remote view and reject all writes', async (t) => {
  const { request } = await setup(t, true)
  const config = await request('/api/native/config')
  assert.equal((await config.json()).config.model, 'remote/test')
  assert.deepEqual(await (await request('/api/native/agents')).json(), { files: [], configured: ['qa'], ids: ['qa', 'worker'] })
  assert.equal((await (await request('/api/settings/access', { admin: true })).json()).writable, false)
  for (const path of ['/api/native/config', '/api/office']) {
    assert.equal((await request(path, { method: 'PUT', admin: true, value: {} })).status, 403)
  }
})

test('agent sources include nested Markdown and agents declared across project config files', async (t) => {
  const { root, request } = await setup(t)
  mkdirSync(join(root, '.opencode/agent/team'), { recursive: true })
  writeFileSync(join(root, '.opencode/agent/team/reviewer.md'), 'Review.')
  writeFileSync(join(root, 'opencode.jsonc'), '{"agents":{"qa":{},"title":{"model":"p/m"}}}')
  writeFileSync(join(root, '.opencode/opencode.json'), '{"agents":{"qa":{},"helper":{}}}')
  writeFileSync(join(root, '.opencode/agent/build.md'), 'Overridden built-in.')
  writeFileSync(join(root, '.opencode/agent/dormant.md'), '---\ndisabled: true\n---\n')
  const source = await (await request('/api/native/agents')).json()
  assert.deepEqual(source.ids, ['helper', 'qa', 'team/reviewer', 'worker'])
  assert.ok(source.files.includes('.opencode/agent/team/reviewer.md'))
  assert.deepEqual(source.configured.sort(), ['helper', 'qa', 'title'])
})

test('opening a saved local office clears stale residents and watches native file changes without a request', async t => {
  const { root, request } = await setup(t, false, 'test-password', root => {
    const office = createDefaultOffice(['agent/worker', 'agent/new-owner'])
    office.avatars['agent/worker'] = { displayName: 'Former worker' }
    mkdirSync(join(root, '.agent-office'), { recursive: true })
    writeFileSync(join(root, '.agent-office/office.json'), JSON.stringify(office))
    // The upstream registry still advertises worker even on the first local load.
    rmSync(join(root, '.opencode/agents/worker.md'))
    writeFileSync(join(root, '.opencode/agents/new-owner.md'), 'Current resident.')
  })
  const saved = () => JSON.parse(readFileSync(join(root, '.agent-office/office.json'), 'utf8'))
  const members = office => office.parts.flatMap(p => p.memberIds).sort()
  const desks = office => Object.values(office.world.items).flatMap(item => item.deskOwner ?? []).sort()
  assert.deepEqual(members(saved()), ['agent/new-owner'])
  assert.deepEqual(desks(saved()), ['agent/new-owner'])
  assert.equal(saved().avatars['agent/worker'], undefined)
  assert.deepEqual((await (await request('/api/native/agents')).json()).ids, ['new-owner'])
  const originalLook = saved()
  writeFileSync(join(root, '.opencode/agents/new-owner.md'), '---\nmode: [\n---\n')
  await request('/api/office')
  assert.deepEqual(saved(), originalLook, 'an incomplete save must not permanently remove its resident')
  const expected = ['agent/nested/assistant']
  mkdirSync(join(root, '.opencode/agents/nested'))
  writeFileSync(join(root, '.opencode/agents/nested/assistant.md'), 'Replacement resident.')
  rmSync(join(root, '.opencode/agents/new-owner.md'))
  const deadline = Date.now() + 8000
  while (members(saved()).join() !== expected.join() && Date.now() < deadline)
    await new Promise(resolve => setTimeout(resolve, 80))
  assert.deepEqual(members(saved()), expected)
  assert.deepEqual(desks(saved()), expected)
  assert.deepEqual(members(await (await request('/api/office')).json()), expected)
})

test('agent file, appearance, and desk change together in the chosen part', async (t) => {
  const { root, request } = await setup(t)
  const office = await request('/api/office')
  const second = addSpace(await office.json(), 'work', '')
  const part = second.office.parts.find(p => p.areaId === second.id)
  const saved = await request('/api/office', {
    method: 'PUT', value: second.office, admin: true, headers: { 'if-match': office.headers.get('etag') },
  })
  assert.equal(saved.status, 200)
  const agent = '/api/native/agents/new-member'
  const put = value => request(agent, {
    method: 'PUT', value, admin: true, headers: { 'if-match': '"missing"' },
  })
  const file = join(root, '.opencode/agents/new-member.md')
  const draft = { partId: part.id, avatar: { displayName: '검토원' }, text: 'Review.' }
  assert.equal((await put({ ...draft, officeEtag: office.headers.get('etag') })).status, 412)
  assert.equal((await put({ ...draft, avatar: { gowning: 'invalid' } })).status, 422)
  assert.throws(() => readFileSync(file), { code: 'ENOENT' })
  const created = await put({ ...draft, officeEtag: saved.headers.get('etag') })
  assert.equal(created.status, 200)
  const current = await (await request('/api/office')).json()
  const key = 'agent/new-member'
  const deskId = Object.keys(current.world.items).find(id => current.world.items[id].deskOwner === key)
  assert.equal(current.world.items[deskId].room, part.areaId)
  assert.deepEqual(current.parts.find(p => p.id === part.id).memberIds, [key])
  assert.deepEqual(current.avatars[key], draft.avatar)
  assert.equal(readFileSync(file, 'utf8'), draft.text)
  const destination = current.parts[0]
  const head = Object.keys(current.world.items).find(id => current.world.items[id].deskOwner === destination.leadAgent)
  const moved = await request(agent, {
    method: 'PUT', admin: true, headers: { 'if-match': created.headers.get('etag') },
    value: { partId: destination.id, edits: [] },
  })
  assert.equal(moved.status, 200)
  const movedOffice = await request('/api/office')
  const promoted = await movedOffice.json()
  assert.equal(promoted.world.items[deskId], undefined)
  const team = promoted.parts.find(p => p.id === destination.id)
  assert.ok(team.memberIds.includes(key))
  team.leadAgent = key
  const promotion = await request('/api/office', { method: 'PUT', value: promoted, admin: true,
    headers: { 'if-match': movedOffice.headers.get('etag') } })
  assert.equal(promotion.status, 200)
  assert.equal((await promotion.json()).world.items[head].deskOwner, key)
  const removed = await request(agent, { method: 'DELETE', admin: true, headers: { 'if-match': moved.headers.get('etag') } })
  assert.equal(removed.status, 200)
  const after = await (await request('/api/office')).json()
  assert.deepEqual(Object.values(after.world.items).flatMap(item => item.deskOwner ?? []), ['agent/worker'])
  assert.equal(after.avatars[key], undefined)
  assert.deepEqual(after.parts.find(p => p.id === part.id).memberIds, [])
})

test('unset administrator password permits public settings with an explicit read-only capability', async (t) => {
  const { request } = await setup(t, false, '')
  assert.deepEqual(await (await request('/api/settings/access')).json(), {
    local: true,
    passwordConfigured: false,
    authenticated: false,
    writable: false,
  })
  assert.equal((await request('/api/login', { method: 'POST', admin: true })).status, 401)
  assert.equal((await request('/api/native/config')).status, 200)
  assert.equal((await request('/api/office', { method: 'PUT', value: {} })).status, 401)
})

test('agent field edits preserve comments and user metadata through update and conditional delete', async (t) => {
  const { request, root } = await setup(t)
  mkdirSync(join(root, '.opencode/agents'), { recursive: true })
  writeFileSync(
    join(root, '.opencode/agents/a.md'),
    '---\n# kept\nmode: subagent # keep mode\nextra: custom\nrequest:\n  temperature: 0.1 # keep temperature\n---\nOriginal',
  )
  const route = '/api/native/agents/a'
  const first = await request(route)
  assert.equal((await first.json()).prompt, 'Original')
  const headers = { 'if-match': first.headers.get('etag') }
  const save = await request(route, {
    method: 'PUT',
    admin: true,
    headers,
    value: { edits: [{ path: ['request', 'temperature'], value: 0.3 }], prompt: 'Next' },
  })
  assert.equal(save.status, 200)
  const file = readFileSync(join(root, '.opencode/agents/a.md'), 'utf8')
  for (const str of ['# kept', 'extra: custom', '# keep mode', '# keep temperature', '0.3', 'Next'])
    assert.ok(file.includes(str))
  assert.equal((await request(route, { method: 'DELETE', admin: true, headers })).status, 412)
  assert.equal(
    (
      await request(route, {
        method: 'DELETE',
        admin: true,
        headers: { 'if-match': save.headers.get('etag') },
      })
    ).status,
    200,
  )
  assert.equal((await (await request(route)).json()).text, null)
})

test('write-only provider key is stored as an opencode file reference and retained on stale edits', async (t) => {
  const { root, request } = await setup(t)
  const route = '/api/native/config'
  const first = await request(route)
  const headers = { 'if-match': first.headers.get('etag') }
  const update = (value) => request(route, { method: 'PUT', admin: true, headers, value })
  const result = await update({
    edits: [{ path: ['providers', 'demo', 'name'], value: 'Demo' }],
    secret: { provider: 'demo', value: 'first-fixture-value' },
  })
  assert.equal(result.status, 200)
  assert.doesNotMatch(await result.text(), /first-fixture-value/)
  const path = join(root, 'opencode.json')
  const native = JSON.parse(readFileSync(path, 'utf8'))
  const ref = native.providers.demo.settings.apiKey
  assert.match(ref, /^\{file:/)
  const file = join(root, ref.slice(6, -1))
  assert.equal(readFileSync(join(root, '.agent-office/secrets/.gitignore'), 'utf8'), '*\n')
  assert.equal(readFileSync(file, 'utf8'), 'first-fixture-value')
  assert.equal((await update({ edits: [], secret: { provider: 'demo', value: 'stale-value' } })).status, 412)
  assert.equal(readFileSync(file, 'utf8'), 'first-fixture-value')
  assert.doesNotMatch(await (await request(route)).text(), /first-fixture-value/)
})

test('provider probes bind the stored credential to its origin and config source', async (t) => {
  const { request, root } = await setup(t)
  const requests = []
  const server = createServer((req, res) => {
    requests.push([req.url, req.headers.authorization])
    if (req.url === '/redirect/models') {
      res.writeHead(302, { location: '/unexpected' })
      return res.end()
    }
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ data: [{ id: 'fixture' }, { id: 'fixture' }] }))
  })
  const address = await listen(server)
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })
  const config = 'opencode.jsonc',
    file = join(root, config),
    route = '/api/native/config?file=' + config
  writeFileSync(
    file,
    JSON.stringify({
      providers: {
        fixture: { settings: { baseURL: address + '/v1', apiKey: '{env:R3_PROBE_FIXTURE_KEY}' } },
      },
    }),
  )
  process.env.R3_PROBE_FIXTURE_KEY = 'probe-test-only'
  t.after(() => {
    delete process.env.R3_PROBE_FIXTURE_KEY
  })
  const probe = (params, admin = true) =>
    request('/api/native/provider-test', {
      method: 'POST',
      admin,
      value: { id: 'fixture', baseURL: address + '/v1', file: config, ...params },
    })
  assert.equal((await probe({}, false)).status, 401)
  const good = await probe({})
  assert.deepEqual(await good.json(), { models: ['fixture'] })
  assert.equal(requests.at(-1)[1], 'Bearer probe-test-only')
  assert.equal((await probe({ baseURL: address + '/other', env: 'R3_PROBE_FIXTURE_KEY' })).status, 422)
  assert.equal((await probe({ env: 'AGENT_OFFICE_ADMIN_PASSWORD' })).status, 422)
  assert.equal((await probe({ apiKey: '{file:../anything}' })).status, 422)
  assert.equal((await probe({ file: '../out-of-scope' })).status, 400)
  assert.equal((await probe({ baseURL: address + '/other' })).status, 200)
  assert.equal(requests.at(-1)[1], undefined)
  assert.equal((await probe({ baseURL: address + '/redirect', apiKey: 'explicit-fixture' })).status, 422)
  assert.ok(!requests.some(([url]) => url === '/unexpected'))
  const original = await request(route)
  const badRef = await request(route, {
    method: 'PUT',
    admin: true,
    headers: { 'if-match': original.headers.get('etag') },
    value: {
      edits: [{ path: ['providers', 'another', 'settings', 'apiKey'], value: '{file:../outside-project}' }],
    },
  })
  assert.equal(badRef.status, 422)
  const move = await request(route, {
    method: 'PUT',
    admin: true,
    headers: { 'if-match': original.headers.get('etag') },
    value: { edits: [{ path: ['providers', 'fixture', 'settings', 'baseURL'], value: address + '/moved' }] },
  })
  assert.equal(move.status, 422)
  assert.match(readFileSync(file, 'utf8'), /v1/)
})

test('read-only agent views expose form values without raw YAML comments or extension data', async (t) => {
  const { request, root } = await setup(t)
  mkdirSync(join(root, '.opencode/agents'), { recursive: true })
  writeFileSync(
    join(root, '.opencode/agents/a.md'),
    '---\n# private comment\nmode: subagent\ncustom: private metadata\n---\nReview.',
  )
  const r = await request('/api/native/agents/a')
  const value = await r.json()
  assert.equal(value.metadata.mode, 'subagent')
  assert.equal(value.text, null)
  assert.doesNotMatch(JSON.stringify(value), /private metadata|private comment/)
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
  assert.ok(active.timeline.some((s) => s.id === 'start'))
  assert.equal(active.assignments.length, 1)
  assert.equal(active.assignments[0].status, 'running')
  feed.apply({ ...call, id: 'finish', kind: 'tool.end', status: 'succeeded' })
  assert.equal(feed.snapshot().scene.assignments[0].status, 'succeeded')
})

test('a native v1 layout upgrades through GET and persists with its original etag and comments on save', async (t) => {
  const { root, request } = await setup(t)
  const legacy = JSON.parse(readFileSync(new URL('../../../packages/world/data/catalog-office.json', import.meta.url)))
  legacy.schemaVersion = 1
  legacy.world.rooms.work.kind = 'office'
  legacy.world.rooms.meeting.label = '사용자 회의실'
  legacy.activities.terminal.main = 'instrument-terminal'
  for (const room of Object.values(legacy.world.rooms)) delete room.tags
  const state = join(root, '.agent-office')
  mkdirSync(state, { recursive: true })
  const path = join(state, 'office.json')
  const original = '// 현장 사용자 설정\n' + JSON.stringify(legacy, null, 2)
  writeFileSync(path, original)
  const r = await request('/api/office')
  assert.equal(r.status, 200)
  const value = await r.json()
  assert.equal(value.schemaVersion, 4)
  assert.equal(value.world.rooms.meeting.label, '사용자 회의실')
  assert.equal(value.activities.terminal.main, 'type:queryTool')
  assert.equal(readFileSync(path, 'utf8'), original)
  value.world.rooms.meeting.label = '검토실'
  const put = () =>
    request('/api/office', {
      method: 'PUT',
      admin: true,
      headers: { 'if-match': r.headers.get('etag') },
      value,
    })
  assert.equal((await put()).status, 200)
  assert.equal((await put()).status, 412)
  const text = readFileSync(path, 'utf8')
  assert.match(text, /현장 사용자 설정/)
  assert.match(text, /"schemaVersion": 4/)
  assert.match(text, /"main": "type:queryTool"/)
})


test('opening an existing v4 floor repairs showers once and backs up its original bytes', async (t) => {
  const { root, request } = await setup(t)
  const office = await (await request('/api/office')).json()
  for (const [id, item] of Object.entries(office.world.items)) if (item.gateFor) delete office.world.items[id]
  const original = '// 현장 도면\n' + JSON.stringify(office)
  const state = join(root, '.agent-office')
  mkdirSync(state, { recursive: true })
  writeFileSync(join(state, 'office.json'), original)
  const response = await request('/api/office')
  assert.equal(response.status, 200)
  const repaired = await response.json()
  const shower = Object.keys(office.world.items).find(id => office.world.items[id].capabilities.includes('gown'))
  assert.equal(Object.values(repaired.world.items).filter(item => item.gateFor === shower).length, 2)
  const backupDir = join(state, 'backups')
  const copies = () => readdirSync(backupDir).filter(name => name.endsWith('-office.json.bak'))
  assert.equal(copies().length, 1)
  assert.equal(readFileSync(join(backupDir, copies()[0]), 'utf8'), original)
  assert.match(readFileSync(join(state, 'office.json'), 'utf8'), /현장 도면/)
  assert.equal((await request('/api/office')).headers.get('etag'), response.headers.get('etag'))
  assert.equal(copies().length, 1)
})

test('confirmed team save installs a native primary with four scoped delegates, preserving occupied parts', async t => {
  const { root, request } = await setup(t)
  const current = await request('/api/office')
  const expected = current.headers.get('etag')
  const office = await current.json()
  const route = '/api/projects/default/native/part-teams'
  const save = (partIds, etag = expected, confirmed = true, admin = true) => request(route, {
    method: 'POST', value: { office, partIds, confirmed }, admin, headers: { 'if-match': etag },
  })
  assert.equal((await save(['spkg'], expected, true, false)).status, 401)
  assert.equal((await save(['spkg'], expected, false)).status, 422)
  assert.equal((await save(['cpkg'])).status, 409)
  assert.equal((await save(['spkg'], '"stale"')).status, 412)
  assert.deepEqual((await (await request('/api/native/agents')).json()).ids, ['worker'])

  const result = await save(['spkg'])
  assert.equal(result.status, 200, await result.clone().text())
  const next = await result.json()
  assert.deepEqual(next.parts[0], office.parts[0])
  const part = next.parts.find(p => p.id === 'spkg')
  assert.equal(part.leadAgent, 'agent/spkg-lead')
  assert.equal(part.memberIds.length, 5)
  const appearances = new Set()
  for (const key of part.memberIds) {
    const id = key.slice(6)
    const { metadata, prompt } = await (await request('/api/native/agents/' + id, { admin: true })).json()
    assert.match(prompt, /HBM/)
    assert.equal(metadata.mode, key === part.leadAgent ? 'primary' : 'subagent')
    assert.ok(metadata.permissions.some(r => r.action === '*' && r.resource === '*' && r.effect === 'deny'))
    // Only the lead may write HTML reports, and only under reports/.
    const writes = metadata.permissions.filter(r => ['edit', 'shell'].includes(r.action) && r.effect === 'allow')
    assert.deepEqual(writes, key === part.leadAgent ? [{ action: 'edit', resource: 'reports/*.html', effect: 'allow' }] : [])
    const delegates = metadata.permissions.filter(r => r.action === 'subagent' && r.effect === 'allow')
    assert.deepEqual(delegates.map(r => r.resource), key === part.leadAgent ? part.memberIds.slice(1).map(id => id.slice(6)) : [])
    assert.equal(Object.values(next.world.items).filter(item => item.room === part.areaId && item.deskOwner === key).length, 1)
    const { colors, parts } = next.avatars[key]
    assert.ok(colors.hair && parts.hair)
    appearances.add(JSON.stringify([colors, parts]))
  }
  assert.equal(appearances.size, 5)
  assert.equal((await save(['spkg'])).status, 412)
  assert.equal((await save(['spkg'], result.headers.get('etag'))).status, 409)
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.agent-office/office.json'), 'utf8')), next)
})

test('native team names reserved by disabled config or singular-directory Markdown abort the complete save', async t => {
  const { root, request } = await setup(t)
  const reserved = join(root, '.opencode/agent')
  mkdirSync(reserved, { recursive: true })
  writeFileSync(join(reserved, 'spkg-quality.md'), '---\ndisabled: true\n---\nmanual\n')
  const current = await request('/api/office')
  const office = await current.json()
  const save = () => request('/api/native/part-teams', { method: 'POST', admin: true,
    value: { office, partIds: ['spkg'], confirmed: true }, headers: { 'if-match': current.headers.get('etag') } })
  assert.equal((await save()).status, 409)
  assert.equal(readFileSync(join(reserved, 'spkg-quality.md'), 'utf8'), '---\ndisabled: true\n---\nmanual\n')
  rmSync(join(reserved, 'spkg-quality.md'))
  writeFileSync(join(root, 'opencode.json'), JSON.stringify({ agents: { 'spkg-data': { disabled: true } } }))
  assert.equal((await save()).status, 409)
  assert.deepEqual((await (await request('/api/native/agents')).json()).ids, ['worker'])
  assert.equal((await request('/api/office')).headers.get('etag'), current.headers.get('etag'))
})
