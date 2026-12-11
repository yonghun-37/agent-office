import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { OpenCodeError } from '@agent-office/opencode-adapter'
import { openProject } from '../dist/projects/runtime.js'

test('project compares runtime agents on open, declaration changes and config updates', async t => {
  const root = mkdtempSync(join(tmpdir(), 'agent-office-registry-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, '.opencode/agents'), { recursive: true })
  writeFileSync(join(root, '.opencode/agents/cpkg-lead.md'), 'Lead.')
  writeFileSync(join(root, 'opencode.json'), JSON.stringify({
    agents: { helper: {}, disabled: { disabled: true } },
  }))

  const url = 'http://127.0.0.1:9320'
  const directory = root
  const location = { directory, project: { id: 'test' } }
  let loaded = [{ id: 'helper' }, { id: 'cpkg-lead', disabled: true }, { id: 'build' }]
  let listener
  const prompts = []
  const switches = []
  const session = { id: 'conversation', agent: 'build', projectID: 'test', location,
    metadata: { 'agent-office': true, 'agent-office-routing': [] } }
  const client = {
    agents: async () => loaded,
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
  assert.equal((await status()).missing, 1)
  assert.doesNotMatch(JSON.stringify(await status()), /cpkg-lead/)
  await assert.rejects(request('settings/agent-registry'), /Administrator access/)
  assert.deepEqual(await names(), ['cpkg-lead'])
  await assert.rejects(request('conversations/conversation/prompt', { admin: true, data: { text: 'C.PKG' } }),
    error => error.status === 409 && /실행 환경.*재시작/.test(error.message))
  assert.equal(prompts.length, 0)
  assert.deepEqual(switches, [])

  writeFileSync(join(root, '.opencode/agents/new-member.md'), 'Help.')
  await t.waitFor(async () => assert.deepEqual(await names(), ['cpkg-lead', 'new-member']))
  loaded = [...loaded.filter(agent => agent.id !== 'cpkg-lead'), { id: 'cpkg-lead' }, { id: 'new-member' }]
  listener.toolsChanged('config.updated')
  await t.waitFor(async () => assert.deepEqual(await names(), []))
  assert.equal((await status()).missing, 0)
  await request('conversations/conversation/prompt', { admin: true, data: { text: 'C.PKG' } })
  assert.equal(prompts.length, 1)
  client.prompt = async () => { throw new OpenCodeError(429, 'POST') }
  await assert.rejects(request('conversations/conversation/prompt', { admin: true, data: { text: 'C.PKG' } }),
    error => error.status === 429 && /모델 사용 한도 초과/.test(error.message))

  const raw = 'Agent not found: "private-worker"'
  listener.apply({ id: 'error', kind: 'error', status: 'failed', sessionID: session.id,
    agent: 'cpkg-lead', created: Date.now(), errorMessage: raw })
  const detail = 'failure-detail?session=conversation&id=error'
  assert.doesNotMatch(JSON.stringify(await request('snapshot')), /private-worker/)
  await assert.rejects(request(detail), /Administrator access/)
  assert.deepEqual(await request(detail, { admin: true }), { message: raw })
  assert.equal((await request('reports?session=conversation')).failures[0].failure, 'agent')

  const officePath = join(root, '.agent-office/office.json')
  const office = await request('office')
  office.display.shareText = false
  writeFileSync(officePath, JSON.stringify(office))
  assert.deepEqual(await request(detail, { admin: true }), {})
  const [failure] = (await request('reports?session=conversation')).failures
  assert.equal(failure.failure, 'environment')
  assert.equal(failure.detailId, undefined)
})
