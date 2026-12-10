import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { rulesForLevel } from '@agent-office/opencode-adapter/permissions'
import { openBridge } from '../dist/http.js'
import { PermissionConfirmations } from '../dist/permission-confirmation.js'

const full = [{ action: '*', resource: '*', effect: 'allow' }]
const safe = [{ action: '*', resource: '*', effect: 'ask' }]
const password = 'fixture-admin'
const missing = '"missing"'

test('confirmation grants expire after one minute and can be consumed once', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 10000 })
  const grants = new PermissionConfirmations()
  const target = 'opencode.json'
  const grant = grants.issue(target, missing)
  assert.throws(() => grants.consume(grant, target, '"changed"'), { status: 403 })
  grants.consume(grant, target, missing)
  assert.throws(() => grants.consume(grant, target, missing), { status: 403 })
  const expired = grants.issue(target, missing)
  t.mock.timers.tick(60000)
  assert.throws(() => grants.consume(expired, target, missing), { status: 403 })
})

test('native writes require fresh password confirmation for full project and agent permissions', async (t) => {
  const project = await mkdtemp(join(tmpdir(), 'permission-confirmation-'))
  t.after(() => rm(project, { recursive: true, force: true }))
  const target = 'opencode.jsonc'
  const configFile = join(project, target)
  const original = '{\n // retained\n "permissions": ' + JSON.stringify(safe) + '\n}\n'
  await writeFile(configFile, original)
  const bridge = await openBridge(
    { url: 'http://127.0.0.1', project, adminPassword: password },
    {
      location: async () => ({ directory: project, project: { id: 'fixture' } }),
      detect: async () => ({ plugin: true }),
      inventory: async () => ({
        tools: [{ server: 'catalog', tool: 'opaque', annotations: { destructiveHint: true } }],
      }),
    },
  )
  bridge.server.listen(9068, '127.0.0.1')
  await once(bridge.server, 'listening')
  t.after(() => bridge.close())
  const request = (route, method, data, etag, login = true) =>
    fetch('http://127.0.0.1:9068/api/native/' + route, {
      method,
      headers: {
        connection: 'close',
        'content-type': 'application/json',
        ...(login && { authorization: 'Bearer ' + password }),
        ...(etag && { 'if-match': etag }),
      },
      body: JSON.stringify(data),
    })
  const revision = async (route) => (await request(route, 'GET')).headers.get('etag')
  const confirm = (target, etag, entry = password, login = true) =>
    request('permission-confirm', 'POST', { target, etag, password: entry }, undefined, login)
  const token = async (target, etag) => {
    const res = await confirm(target, etag)
    assert.equal(res.status, 200, await res.clone().text())
    return (await res.json()).token
  }
  const config = 'config?file=' + target
  const agent = 'agents/team/reviewer?folder=agent'
  const agentTarget = '.opencode/agent/team/reviewer.md'
  const etag = await revision(config)
  const projectEdits = [{ path: ['permissions', 0, 'effect'], value: 'allow' }]
  assert.equal((await confirm(target, etag, password, false)).status, 401)
  assert.equal((await confirm(target, etag, 'incorrect')).status, 403)
  assert.equal((await confirm('.agent-office/office.json', missing)).status, 400)
  assert.equal((await confirm(target, missing)).status, 412)
  assert.equal((await request(config, 'PUT', { edits: projectEdits }, etag)).status, 403)
  assert.equal(await readFile(configFile, 'utf8'), original)
  const projectToken = await token(target, etag)
  const raw = '\uFEFF---\npermissions: ' + JSON.stringify([...safe, ...full]) + '\n---\nReview.'
  assert.equal(
    (await request(agent, 'PUT', { text: raw, confirmationToken: projectToken }, missing)).status,
    403,
  )
  const granted = await request(config, 'PUT', { edits: projectEdits, confirmationToken: projectToken }, etag)
  assert.equal(granted.status, 200)
  const revision2 = granted.headers.get('etag')
  const edited = await request(config, 'PUT', { edits: [{ path: ['model'], value: 'local/new' }] }, revision2)
  assert.equal(edited.status, 200)
  assert.match(await readFile(configFile, 'utf8'), /\/\/ retained/)
  const embedded = [{ path: ['agents'], value: { embedded: { permissions: full } } }]
  assert.equal((await request(config, 'PUT', { edits: embedded }, edited.headers.get('etag'))).status, 403)
  // Restore the exact original bytes, including ETag. A used grant must still be dead.
  await writeFile(configFile, original)
  assert.equal(
    (await request(config, 'PUT', { edits: embedded, confirmationToken: projectToken }, etag)).status,
    403,
  )
  assert.equal(
    (await request(config, 'PUT', { edits: embedded, confirmationToken: await token(target, etag) }, etag))
      .status,
    200,
  )
  assert.equal((await request(agent, 'PUT', { text: raw }, missing)).status, 403)
  const structured = [{ path: ['permissions'], value: full }]
  assert.equal((await request(agent, 'PUT', { edits: structured }, missing)).status, 403)
  const otherPath = await token('.opencode/agents/team/reviewer.md', missing)
  assert.equal(
    (await request(agent, 'PUT', { text: raw, confirmationToken: otherPath }, missing)).status,
    403,
  )
  const saved = await request(
    agent,
    'PUT',
    { text: raw, confirmationToken: await token(agentTarget, missing) },
    missing,
  )
  assert.equal(saved.status, 200)
  assert.equal((await request(agent, 'PUT', { prompt: 'Updated.' }, saved.headers.get('etag'))).status, 200)
  assert.equal(await readFile(join(project, agentTarget), 'utf8'), raw.replace('Review.', 'Updated.'))
  for (const level of ['read', 'work']) {
    const edits = [{ path: ['permissions'], value: rulesForLevel(level) }]
    assert.equal((await request(agent, 'PUT', { edits }, await revision(agent))).status, 200, level)
  }
  const workRevision = await revision(agent)
  const work = rulesForLevel('work')
  const softened = work.filter((rule) => rule.resource !== 'rm *')
  assert.ok(softened.length < work.length)
  const weakened = '---\npermissions: ' + JSON.stringify(softened) + '\n---\nReview.'
  assert.equal((await request(agent, 'PUT', { text: weakened }, workRevision)).status, 403)
  for (const permissions of [
    [...full, { action: 'webfetch', resource: '*', effect: 'ask' }],
    [{ action: 'catalog_delete_records', resource: '*', effect: 'allow' }],
    [{ action: 'catalog_opaque', resource: '*', effect: 'allow' }],
  ]) {
    const edits = [{ path: ['permissions'], value: permissions }]
    assert.equal((await request(config, 'PUT', { edits }, await revision(config))).status, 403)
  }
})
