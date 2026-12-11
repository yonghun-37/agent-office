import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'
import { OpenCodeError } from '@agent-office/opencode-adapter'
import { ProjectFiles } from '@agent-office/opencode-adapter/files'
import { rulesForLevel } from '@agent-office/opencode-adapter/permissions'
import { agentMarkdown } from '../dist/agent-markdown.js'
import { installDefaultTeamIfEmpty } from '../dist/projects/default-team.js'
import { openProject } from '../dist/projects/runtime.js'
import { Subscriptions } from '../dist/projects/subscriptions.js'
import { runtime } from '../dist/settings-routes.js'

test('runtime prefers live descriptions, keeps historical tools and handles a missing inventory', async () => {
  const observed = [
    { server: 'factory', tool: 'read_lot', description: 'Old description' },
    { server: 'archive', tool: 'lookup', description: 'Historical tool' },
  ]
  const live = { server: 'factory', tool: 'read_lot', description: 'Read a lot' }
  const client = {
    mcp: async () => Object.entries({ factory: 'connected', empty: 'connected', failed: 'failed', secured: 'needs_auth' })
      .map(([name, status]) => ({ name, status: { status } })),
    agents: async () => [],
    models: async () => [],
    config: async () => [],
    inventory: async () => ({ tools: [live, live] }),
  }
  const state = await runtime(client, observed, '/project')
  assert.equal(state.registry, true)
  assert.deepEqual(state.tools, [{ ...live, source: 'live' }, { ...observed[1], source: 'history' }])
  assert.deepEqual(state.mcp, [
    { name: 'factory', status: 'connected' }, { name: 'empty', status: 'connected' },
    { name: 'failed', status: 'failed' }, { name: 'secured', status: 'needs_auth' },
    { name: 'archive', status: 'unknown' },
  ])
  client.inventory = async () => { throw new OpenCodeError(404, 'inventory') }
  const fallback = await runtime(client, observed, '/project')
  assert.equal(fallback.registry, false)
  assert.deepEqual(fallback.tools, observed.map(tool => ({ ...tool, source: 'history' })))
})

test('project open, native inventory events and MCP connection fill default-team permissions', async t => {
  const files = new ProjectFiles(mkdtempSync(join(tmpdir(), 'office-runtime-tools-')))
  const directory = files.root
  const location = { directory, project: { id: 'tools', directory, canonical: directory } }
  files.write('opencode.json', '"missing"', JSON.stringify({
    mcp: { servers: { catalog: { type: 'remote', url: 'https://catalog.invalid/mcp' } } },
  }))
  installDefaultTeamIfEmpty(directory)
  const path = '.opencode/agents/cpkg-lead.md'
  const original = files.read(path)
  const originalAgent = agentMarkdown(original.text)
  const prompt = originalAgent.prompt + '\n두 번째 지침  \n'
  const note = "model : 'company/model'   # keep this formatting\r\n"
  const text = original.text.replace('---\n', '---\n' + note).replace(originalAgent.prompt, prompt)
  files.write(path, original.etag, text)
  for (const other of ['.opencode/agent/legacy.md', '.opencode/agents/nested/worker.md'])
    files.write(other, '"missing"', text)

  const entry = tool => ({ server: 'catalog', tool, description: 'Look up a lot' })
  let tools = [entry('lookup_at_open')]
  const events = Promise.withResolvers()
  const options = { url: 'http://127.0.0.1', directory, project: directory,
    fetch: async (url, init) => {
      switch (url.pathname) {
        case '/openapi.json':
          return Response.json({ openapi: '3.1.0', paths: {
            '/api/location': { get: {} }, '/api/event': { get: {} }, '/api/mcp': { get: {} },
            '/api/rpc/{rpcID}/{method}': { post: {} },
          } })
        case '/api/info': return Response.json({ version: '2.3.2' })
        case '/api/location': return Response.json(location)
        case '/api/mcp': return Response.json({ data: [{ name: 'catalog', status: { status: 'connected' } }] })
        case '/api/event':
          return new Response(new ReadableStream({ start: events.resolve }), {
            headers: { 'content-type': 'text/event-stream' },
          })
        case '/api/rpc/agent-office-observer/list':
          assert.equal(url.searchParams.get('location[directory]'), directory)
          return Response.json({ output: { tools } })
        case '/api/experimental/mcp/catalog/connect':
          assert.equal(init.method, 'POST')
          tools = [entry('lookup_at_connect')]
          return new Response(null, { status: 204 })
        default: throw Error('Unexpected fixture path ' + url.pathname)
      }
    },
  }
  let office
  t.after(async () => {
    await office?.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const read = () => agentMarkdown(files.read(path).text)
  const hasRule = tool => read().metadata.permissions.some(rule => rule.action === 'catalog_' + tool)
  assert.equal(hasRule('lookup_at_open'), false)
  office = await openProject({ id: 'default', url: options.url }, options, directory, new Subscriptions(), 'admin')
  const stream = await events.promise
  const send = frame => stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(frame) + '\n\n'))
  assert.ok(hasRule('lookup_at_open'))
  tools = [entry('lookup_foreign')]
  send({ type: 'mcp.tools.changed', location: { directory: join(directory, 'elsewhere') } })
  await sleep(250)
  assert.equal(hasRule('lookup_foreign'), false)

  for (const [type, tool] of [['mcp.tools.changed', 'lookup_from_event'], ['config.updated', 'lookup_from_config']]) {
    tools = [entry(tool)]
    send({ type, location })
    for (let i = 0; i < 100 && !hasRule(tool); i++) await sleep(20)
    assert.ok(hasRule(tool), type)
  }

  send({
    type: 'session.tool.input.started', id: 'observed', created: Date.now(), location,
    data: { sessionID: 'session', assistantMessageID: 'message', id: 'call', name: 'catalog_lookup_observed' },
  })
  // Let the event stream project the historical tool before calling the connection test.
  await sleep(0)
  const request = Object.assign(Readable.from([Buffer.from('{"id":"catalog","file":"opencode.json"}')]), {
    method: 'POST', headers: { 'content-type': 'application/json' },
  })
  const response = {
    writeHead: status => assert.equal(status, 200),
    end: body => assert.ok(JSON.parse(body).tools.some(tool => tool.tool === 'lookup_observed' && tool.source === 'history')),
  }
  await office.route(request, response, new URL('/api/native/mcp-test', options.url), true, () => {})

  const updated = read()
  assert.equal(updated.prompt, prompt)
  assert.ok(files.read(path).text.includes(note))
  const { permissions, ...metadata } = updated.metadata
  assert.deepEqual(metadata, { ...Object.fromEntries(Object.entries(originalAgent.metadata)
    .filter(([key]) => key !== 'permissions')), model: 'company/model' })
  assert.deepEqual(permissions.filter(r => r.action.startsWith('catalog_')), [
    { action: 'catalog_lookup_at_connect', resource: '*', effect: 'allow' },
    { action: 'catalog_lookup_at_open', resource: '*', effect: 'allow' },
    { action: 'catalog_lookup_from_config', resource: '*', effect: 'allow' },
    { action: 'catalog_lookup_from_event', resource: '*', effect: 'allow' },
  ])
  for (const other of ['.opencode/agent/legacy.md', '.opencode/agents/nested/worker.md'])
    assert.equal(files.read(other).text, text)

  // The inventory is already live when an operator saves a read preset.
  const beforeSave = read()
  const readPreset = beforeSave.updatePermissions(rulesForLevel('read'))
  assert.ok(readPreset)
  files.write(path, files.read(path).etag, readPreset)
  assert.equal(hasRule('late_save'), false)
  tools = [entry('late_save')]
  for (let i = 0; i < 100 && !hasRule('late_save'); i++) await sleep(20)
  assert.ok(hasRule('late_save'))
  assert.equal(read().metadata.permissions[0].action, '*')
  // Allow the watch event from syncToolPermissions' own write to run. Its second
  // pass sees the rule and returns null, so the file remains stable.
  await sleep(250)
  const syncedText = files.read(path).text
  await sleep(250)
  assert.equal(files.read(path).text, syncedText)
})
