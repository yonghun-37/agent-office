import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { ProjectFiles, parseConfig } from '@agent-office/opencode-adapter/files'
import { capabilityRoute } from '../dist/capability-routes.js'
import { runtime } from '../dist/settings-routes.js'

test('registry toggles native policies, preserves other settings, and retains known tools when disabled', async t => {
  const files = new ProjectFiles(await mkdtemp(join(tmpdir(), 'capability-registry-')))
  t.after(() => rm(files.root, { recursive: true, force: true }))
  const file = 'opencode.jsonc'
  const text = '// Keep my comment\n{ "mcp": { "servers": { "db": { "type": "remote", "url": "https://example.invalid/mcp" } } } }'
  const { etag } = files.write(file, '"missing"', text)
  const changes = [{ kind: 'mcp', id: 'db', enabled: false }, { kind: 'tool', id: 'read', enabled: false }]
  const url = new URL('http://bridge.invalid/api/native/capabilities')
  async function update(changes, revision) {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ changes }))]), {
      method: 'PUT', headers: { 'if-match': revision, 'content-type': 'application/json' },
    })
    let result
    await capabilityRoute(req, { writeHead: (status, headers) => { result = { status, headers } }, end() {} }, url, files)
    return result
  }
  const saved = await update(changes, etag)
  assert.equal(saved.status, 200)
  const persisted = files.read(file)
  assert.ok(persisted.text.startsWith('// Keep my comment'))
  assert.deepEqual(parseConfig(persisted.text).policies, [
    { action: 'mcp.use', resource: 'db', effect: 'deny' },
    { action: 'tool.use', resource: 'read:*', effect: 'deny' },
  ])
  await assert.rejects(update(changes, etag), { status: 412 })
  await assert.rejects(update([{ kind: 'mcp', id: '*', enabled: true }], persisted.etag), { status: 422 })
  const upstream = {
    mcp: async () => [{ name: 'db', status: { status: 'connected' } }],
    agents: async () => [{ id: 'worker', permissions: [{ action: 'db_lookup', resource: '*', effect: 'allow' }] }],
    models: async () => [],
    config: async () => [{ type: 'document', path: join(files.root, file), info: parseConfig(text) }],
    inventory: async () => ({ tools: [] }),
  }
  const catalog = await runtime(upstream, [], files.root, files.root, files)
  const [db] = catalog.mcp
  assert.equal(db.name, 'db')
  assert.equal(db.status, 'disabled')
  assert.equal(db.disabled, true)
  assert.equal(db.type, 'remote')
  assert.equal(db.origin.path, join(files.root, file))
  assert.ok(catalog.tools.some(tool => tool.tool === 'lookup' && tool.source === 'registered'))
  const incomplete = join(files.root, file)
  await writeFile(incomplete, '{ "policies": [')
  upstream.config = async () => [{
    type: 'document', path: incomplete, info: parseConfig(persisted.text),
  }]
  assert.equal((await runtime(upstream, [], files.root, files.root, files)).mcp[0].status, 'disabled')
  await writeFile(incomplete, persisted.text)
  upstream.config = async () => [{ type: 'document', path: incomplete, info: parseConfig(text) }]
  await update(changes.map(change => ({ ...change, enabled: true })), persisted.etag)
  assert.equal((await runtime(upstream, [], files.root, files.root, files)).mcp[0].status, 'connected')
})

test('connected HTTP servers have a tool catalogue before a tool call without the inventory plugin', async t => {
  const files = new ProjectFiles(await mkdtemp(join(tmpdir(), 'capability-remote-mcp-')))
  t.after(() => rm(files.root, { recursive: true, force: true }))
  const url = 'https://mcp.example.test/mcp'
  const config = { mcp: { servers: { lab: { type: 'remote', url, oauth: false } } } }
  files.write('opencode.json', '"missing"', JSON.stringify(config))
  const methods = []
  t.mock.method(globalThis, 'fetch', async (endpoint, options) => {
    assert.equal(endpoint.href, url)
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.get('authorization'), null)
    if (options.method === 'DELETE') {
      methods.push('DELETE')
      return new Response(null, { status: 204 })
    }
    const { id, method, params } = JSON.parse(options.body)
    methods.push(method)
    if (method === 'initialize') {
      return Response.json({ id, result: { protocolVersion: '2025-06-18' } }, {
        headers: { 'mcp-session-id': 'fixture-session' },
      })
    }
    assert.equal(options.headers.get('mcp-session-id'), 'fixture-session')
    assert.equal(options.headers.get('mcp-protocol-version'), '2025-06-18')
    if (method === 'notifications/initialized') return new Response(null, { status: 202 })
    assert.equal(method, 'tools/list')
    const result = params?.cursor
      ? { tools: [{ name: 'delete_lot', annotations: { destructiveHint: true } }] }
      : { tools: [{ name: 'lookup_lot', description: 'Read lot records' }], nextCursor: 'page-2' }
    return new Response('data: ' + JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    })
  })
  const client = {
    mcp: async () => [{ name: 'lab', status: { status: 'connected' } }],
    agents: async () => [],
    models: async () => [],
    config: async () => [{ type: 'document', path: join(files.root, 'opencode.json'), info: config }],
    inventory: async () => ({ tools: [] }),
  }
  const projected = await runtime(client, [], files.root, files.root, files)
  assert.deepEqual(projected.tools.map(({ tool, source }) => [tool, source]), [['lookup_lot', 'live'], ['delete_lot', 'live']])
  assert.equal(projected.tools[1].annotations.destructiveHint, true)
  assert.deepEqual(methods, ['initialize', 'notifications/initialized', 'tools/list', 'tools/list', 'DELETE'])
  await runtime(client, [], files.root, files.root, files)
  assert.equal(methods.length, 5)
})
