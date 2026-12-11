import assert from 'node:assert/strict'
import test from 'node:test'
import { OpenCodeError } from '@agent-office/opencode-adapter'
import { createDefaultOffice } from '@agent-office/world'
import { conversationRoute } from '../dist/conversation-routes.js'
import { ConversationRouting } from '../dist/conversation-routing.js'
import { Feed } from '../dist/feed.js'

function fixture() {
  const location = { directory: process.cwd(), project: { id: 'work' } }
  const root = { id: 'root', location, projectID: 'work', metadata: { 'agent-office': true } }
  const child = (id, parentID, extra) => ({ ...root, id, parentID, ...extra })
  const calls = []
  const client = {
    activeSessionIDs: async () => undefined,
    session: async id => id === root.id ? root : child(id, root.id),
    sessions: async ({ parentID, cursor }) => {
      if (parentID === 'root' && !cursor) return {
        data: [child('active-child', 'root'), child('unrelated', 'different'), child('fork', 'root', { fork: {} }),
          child('foreign', 'root', { projectID: 'other' })],
        cursor: { next: 'older' },
      }
      if (parentID === 'root') return { data: [child('idle-child', 'root')], cursor: {} }
      if (parentID === 'active-child') return { data: [child('grandchild', parentID)], cursor: {} }
      return { data: [], cursor: {} }
    },
    abort: async id => {
      calls.push('abort ' + id)
      return { interrupted: id === 'active-child' || id === 'grandchild' }
    },
    delete: async id => { calls.push('delete ' + id) },
  }
  const routing = new ConversationRouting(client, () => {})
  async function request(id, method, suffix = '', admin = true) {
    const res = { writeHead(status) { this.status = status }, end(body) { this.result = body && JSON.parse(body) } }
    await conversationRoute({ method }, res, new URL('http://fixture/api/conversations/' + id + suffix),
      client, location, admin, () => true, routing, () => {}, () => true, id => calls.push('hide ' + id))
    return res
  }
  return { calls, client, request }
}

test('interrupt stops scoped children and grandchildren even when the root is already idle', async () => {
  const { calls, request } = fixture()
  await assert.rejects(request('root', 'POST', '/abort', false), { status: 401 })
  await assert.rejects(request('active-child', 'POST', '/abort'), { status: 404 })
  assert.deepEqual(calls, [])
  const response = await request('root', 'POST', '/abort')
  assert.deepEqual(response.result, { interrupted: true })
  assert.equal(calls[0], 'abort root')
  assert.deepEqual(calls.slice(1).sort(), ['abort active-child', 'abort grandchild', 'abort idle-child'])
})

test('delete interrupts the conversation tree before deleting and hiding its history', async () => {
  const { calls, request } = fixture()
  assert.equal((await request('root', 'DELETE')).status, 204)
  assert.deepEqual(calls.slice(-2), ['delete root', 'hide root'])
  assert.ok(calls.slice(0, -2).includes('abort grandchild'))
})

test('a lost native delete response still hides history when the verified root is gone', async () => {
  const { calls, client, request } = fixture()
  client.activeSessionIDs = async () => new Set()
  client.delete = async () => {
    client.session = async () => { throw new OpenCodeError(404, 'GET') }
    throw new TypeError('lost response')
  }
  assert.equal((await request('root', 'DELETE')).status, 204)
  assert.deepEqual(calls, ['hide root'])
})

test('a child cancellation can wake its parent and must settle before stop returns', async () => {
  const { calls, client, request } = fixture()
  const active = [['active-child'], ['active-child'], ['root'], []]
  client.activeSessionIDs = async () => new Set(active.shift())
  const response = await request('root', 'POST', '/abort')
  assert.deepEqual(response.result, { interrupted: true })
  assert.deepEqual(calls, ['abort active-child', 'abort active-child', 'abort root'])
})

test('a child interruption failure leaves the conversation available for retry', async () => {
  const { calls, client, request } = fixture()
  const abort = client.abort
  client.abort = id => id === 'active-child' ? Promise.reject(new Error('upstream offline')) : abort(id)
  await assert.rejects(request('root', 'DELETE'), /upstream offline/)
  assert.ok(calls.includes('abort idle-child'))
  assert.ok(calls.every(call => call.startsWith('abort ')))
})

test('a delegated execution stays visible after the rolling timeline drops its start', t => {
  const feed = new Feed(createDefaultOffice())
  t.after(() => feed.close())
  const run = {
    id: 'child-start', kind: 'session.status', timelineKind: 'execution', status: 'started',
    sessionID: 'child', rootSessionID: 'root', created: 1,
  }
  feed.apply(run)
  for (let i = 0; i < 1024; i++) feed.apply({
    id: 'unrelated-' + i, kind: 'session.status', timelineKind: 'session',
    sessionID: 'unrelated', created: i + 2,
  })
  assert.ok(feed.snapshot().scene.timeline.some(step => step.id === run.id))
  feed.apply({ ...run, id: 'child-stop', status: 'cancelled', created: 1026 })
  assert.ok(!feed.snapshot().scene.timeline.some(step => step.id === run.id))
  assert.ok(feed.snapshot().scene.timeline.some(step => step.id === 'child-stop'))
})
