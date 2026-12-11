import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { OpenCodeError } from '@agent-office/opencode-adapter'
import { openProject } from '../dist/projects/runtime.js'

async function setup(t, readAgents) {
  const root = mkdtempSync(join(tmpdir(), 'agent-office-registry-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, '.opencode/agents'), { recursive: true })
  writeFileSync(join(root, '.opencode/agents/cpkg-lead.md'), 'Lead.')
  writeFileSync(join(root, 'opencode.json'), JSON.stringify({
    agents: { helper: {}, disabled: { disabled: true } },
  }))
  writeFileSync(join(root, 'opencode.jsonc'), `{
    // OpenCode's singular config key
    "agent": { "Case-Sensitive": {}, "inactive": { "disable": true } }
  }`)

  const url = 'http://127.0.0.1:9380'
  const directory = root
  const location = { directory, project: { id: 'test' } }
  let listener
  const prompts = []
  const switches = []
  const session = { id: 'conversation', agent: 'build', projectID: 'test', location,
    metadata: { 'agent-office': true, 'agent-office-routing': [] } }
  const client = {
    agents: async () => readAgents(),
    detect: async () => ({ eventPath: '/fixture' }),
    location: async () => location,
    session: async () => session,
    switchAgent: async (_id, agent) => { switches.push(agent) },
    updateMetadata: async () => {},
    prompt: async (...args) => { prompts.push(args); return { id: 'admitted' } },
  }
  const project = await openProject({ id: 'default', url }, { url, project: root }, root, {
    has: () => false,
    add: (_url, _dir, _source, value) => { listener = value; return async () => {} },
  }, 'test-password', client)
  t.after(() => project.close())

  const request = async (path, { admin = false, data } = {}) => {
    const req = Object.assign(Readable.from(data ? [Buffer.from(JSON.stringify(data))] : []),
      { headers: { 'content-type': 'application/json' }, method: data ? 'POST' : 'GET' })
    let reply
    const res = { writeHead: () => {}, end: body => { reply = JSON.parse(body) } }
    await project.route(req, res, new URL('/api/' + path, url), admin, () => {
      if (!admin) throw new Error('Administrator access required')
    })
    return reply
  }
  const status = async () => (await request('snapshot')).scene.agentRegistry
  const names = async () => (await request('settings/agent-registry', { admin: true })).missing
  return { client, listener, root, session, request, status, names, prompts, switches }
}

const loadedTeam = [{ id: 'build' }, { id: 'helper' }, { id: 'cpkg-lead' }, { id: 'Case-Sensitive' }]

test('a built-ins-only observation during reload never publishes a warning', async t => {
  let reads = 0
  const { status } = await setup(t, () => ++reads === 1 ? loadedTeam.slice(0, 1) : loadedTeam)
  assert.equal((await status()).missing, 0)
  await t.waitFor(() => assert.equal(reads, 2), { timeout: 3000 })
  assert.equal((await status()).revision, 0)
})

test('confirmed drift blocks routing and clears automatically when the agents load', async t => {
  let loaded = [{ id: 'helper' }, { id: 'cpkg-lead', disabled: true }, { id: 'case-sensitive' }, { id: 'build' }]
  const { client, request, status, names, prompts, switches } = await setup(t, () => loaded)
  assert.equal((await status()).missing, 0)
  assert.deepEqual(await names(), [])
  await t.waitFor(async () => assert.equal((await status()).missing, 2), { timeout: 3000 })
  assert.doesNotMatch(JSON.stringify(await status()), /cpkg-lead/)
  await assert.rejects(request('settings/agent-registry'), /Administrator access/)
  assert.deepEqual(await names(), ['Case-Sensitive', 'cpkg-lead'])
  await assert.rejects(request('conversations/conversation/prompt', { admin: true, data: { text: 'C.PKG' } }),
    error => error.status === 409 && /실행 환경.*재시작/.test(error.message))
  assert.equal(prompts.length, 0)
  assert.deepEqual(switches, [])

  loaded = loadedTeam
  await t.waitFor(async () => assert.equal((await status()).missing, 0), { timeout: 3500 })
  assert.deepEqual(await names(), [])
  await request('conversations/conversation/prompt', { admin: true, data: { text: 'C.PKG' } })
  assert.equal(prompts.length, 1)
  client.prompt = async () => { throw new OpenCodeError(429, 'POST') }
  await assert.rejects(request('conversations/conversation/prompt', { admin: true, data: { text: 'C.PKG' } }),
    error => error.status === 429 && /모델 사용 한도 초과/.test(error.message))
})

test('reports and stats expose raw failure details only to admins while sharing text', async t => {
  const { listener, root, session, request } = await setup(t, () => loadedTeam)
  const raw = 'Agent not found: "private-worker"'
  listener.apply({ id: 'error', kind: 'error', status: 'failed', sessionID: session.id,
    agent: 'cpkg-lead', created: Date.now(), errorMessage: raw })
  const detail = 'failure-detail?session=conversation&id=error'
  assert.doesNotMatch(JSON.stringify(await request('snapshot')), /private-worker/)
  await assert.rejects(request(detail), /Administrator access/)
  assert.deepEqual(await request(detail, { admin: true }), { message: raw })
  assert.equal((await request('reports?session=conversation')).failures[0].failure, 'agent')

  const failed = { kind: 'tool.end', status: 'failed', sessionID: session.id, created: Date.now() }
  listener.apply({ ...failed, id: 'nested', tool: 'clickhouse_query', parentCallID: 'parent', parentStep: 'parent' })
  listener.apply({ ...failed, id: 'wrapper', tool: 'execute', stepId: 'parent', errorMessage: 'no such table' })
  const stats = async () => (await request('stats?tool=clickhouse_query')).rows[0].lastFailure
  const row = await stats()
  assert.equal(row.failure, 'unknown')
  assert.equal(row.message, undefined)
  const statsDetail = 'failure-detail?' + new URLSearchParams({ session: row.session, id: row.detailId })
  await assert.rejects(request(statsDetail), /Administrator access/)
  assert.deepEqual(await request(statsDetail, { admin: true }), { message: 'no such table' })

  const officePath = join(root, '.agent-office/office.json')
  const office = await request('office')
  office.display.shareText = false
  writeFileSync(officePath, JSON.stringify(office))
  assert.deepEqual(await request(detail, { admin: true }), {})
  const [failure] = (await request('reports?session=conversation')).failures
  assert.equal(failure.failure, 'environment')
  assert.equal(failure.detailId, undefined)
  assert.equal((await stats()).detailId, undefined)
  assert.deepEqual(await request(statsDetail, { admin: true }), {})
})

test('settings and lifecycle events check the native registry again', async t => {
  let loaded = loadedTeam
  const { listener, status, names, root } = await setup(t, () => loaded)
  for (const recheck of [
    names,
    () => listener.connected(),
    () => listener.runtimeChanged('location.shutdown'),
    () => listener.runtimeChanged('config.updated'),
  ]) {
    loaded = loadedTeam.filter(agent => agent.id !== 'helper')
    await recheck()
    assert.equal((await status()).missing, 0)
    await t.waitFor(async () => assert.equal((await status()).missing, 1), { timeout: 3000 })
    loaded = loadedTeam
    await recheck()
    await t.waitFor(async () => assert.equal((await status()).missing, 0), { timeout: 500 })
  }

  const newAgent = join(root, '.opencode/agents/new-member.md')
  writeFileSync(newAgent, 'Help.')
  await t.waitFor(async () => assert.equal((await status()).missing, 1), { timeout: 3500 })
  rmSync(newAgent)
  await t.waitFor(async () => assert.equal((await status()).missing, 0), { timeout: 1000 })
})
