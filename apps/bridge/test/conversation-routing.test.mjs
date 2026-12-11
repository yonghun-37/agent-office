import test from 'node:test'
import { OpenCodeError } from '@agent-office/opencode-adapter'
import assert from 'node:assert/strict'
import { ConversationRouting, routingHistory, newConversationMetadata } from '../dist/conversation-routing.js'

function fixture() {
  const office = {
    parts: [
      { id: 'c', name: 'C.PKG', description: '일반 패키지' },
      { id: 's', name: 'S.PKG', description: '고대역폭 메모리 검사', leadAgent: 'agent/hbm-lead' },
    ],
    lines: [],
    routing: {
      defaultPartId: 'c',
      llmFallback: false,
      rules: [{ id: 'hbm', kind: 'keyword', pattern: 'HBM', partId: 's' }],
    },
  }
  const scope = { location: { directory: '/project' }, projectID: 'project' }
  const children = new Map()
  let session = { ...scope, id: 'session', agent: 'native-default', metadata: structuredClone(newConversationMetadata) }
  const child = (id, agent, parentID = session.id) => {
    const created = { ...scope, id, agent, parentID, metadata: structuredClone(session.metadata),
      time: { created: Date.now() } }
    children.set(id, created)
    return created
  }
  const calls = []
  const client = {
    session: async (id) => structuredClone(children.get(id) ?? session),
    updateMetadata: async (_, fields) => {
      session.metadata = JSON.parse(JSON.stringify({ ...session.metadata, ...fields }))
    },
    switchAgent: async (_, agent) => {
      calls.push(['switch', agent])
      session.agent = agent
    },
    prompt: async (_, text, partId) => {
      calls.push(['prompt', text, partId, session.agent])
      return { id: 'message', sessionID: session.id }
    },
  }
  const open = () => new ConversationRouting(client, () => office)
  return { office, calls, client, open, child }
}
test('a new conversation routes once, persists across reconnect, switches only on override and restores the original native agent', async () => {
  const { client, calls, open } = fixture()
  const route = open(),
    question = '오늘 HBM OO 제품 불량 현황 요약해줘'
  const [first, next] = await Promise.all([
    route.prompt('session', question),
    route.prompt('session', '최신 검사 보고서'),
  ])
  assert.equal(first.routing.partId, 's')
  assert.equal(next.routing.ruleId, 'hbm')
  assert.deepEqual(calls, [
    ['switch', 'hbm-lead'],
    ['prompt', question, 's', 'hbm-lead'],
    ['prompt', '최신 검사 보고서', 's', 'hbm-lead'],
  ])
  const reopened = open()
  assert.equal((await reopened.override('session', 'c')).source, 'override')
  assert.equal((await reopened.prompt('session', question)).routing.partId, 'c')
  assert.deepEqual(calls.slice(-2), [
    ['switch', 'native-default'],
    ['prompt', question, 'c', 'native-default'],
  ])
  assert.deepEqual(
    routingHistory(await client.session()).map((d) => d.partId),
    ['s', 'c'],
  )
  await assert.rejects(reopened.prompt('session', 'x', 'missing'), (e) => e.status === 422)
})
test('modes select the team leader, a rule hit, or the default part', async () => {
  for (const [mode, question, agent, source] of [
    ['leader', 'HBM', 'team-lead', undefined],
    ['rules-first', 'HBM', 'hbm-lead', 'rule'],
    ['rules-first', '요약해줘', 'team-lead', undefined],
    ['rules-only', '요약해줘', 'native-default', 'default'],
    ['rules-only', 'HBM', 'hbm-lead', 'rule'],
  ]) {
    const { office, calls, open } = fixture()
    office.routing.leaderAgent = 'agent/team-lead'
    office.routing.mode = mode
    const result = await open().prompt('session', question)
    assert.equal(calls.at(-1)[3], agent)
    assert.equal(result.routing?.source, source)
  }
  const { office, open } = fixture()
  office.routing.llmFallback = true
  assert.equal((await open().prompt('session', '요약해줘')).routing.source, 'default')
})

test('native direct child leads record the delegation once, with the team leader staying on the root', async () => {
  const { office, calls, client, child, open } = fixture()
  office.parts[0].leadAgent = 'agent/cpkg-lead'
  office.routing.leaderAgent = 'agent/team-lead'
  office.routing.mode = 'leader'
  const route = open()
  await route.prompt('session', 'HBM')
  assert.deepEqual(routingHistory(await client.session()), [])
  assert.equal(await route.recordChild(child('wrong', 'researcher')), undefined)
  const hbm = child('hbm', 'hbm-lead')
  assert.equal(await route.recordChild(hbm), 's')
  assert.equal(await route.recordChild(hbm), 's')
  const nested = child('nested', 'cpkg-lead', 'hbm')
  assert.equal(await route.recordChild(nested), undefined)
  const regular = child('regular', 'cpkg-lead')
  assert.equal(await route.recordChild(regular), 'c')
  const history = routingHistory(await client.session())
  assert.deepEqual(history.map(({ partId, source }) => ({ partId, source })), [
    { partId: 's', source: 'leader' }, { partId: 'c', source: 'leader' },
  ])
  const reopened = open()
  assert.equal(await reopened.recordChild(hbm), 's')
  assert.deepEqual(routingHistory(await client.session()), history)
  await reopened.prompt('session', '더 알려줘')
  assert.deepEqual(calls.at(-1), ['prompt', '더 알려줘', undefined, 'team-lead'])
  await reopened.override('session', 'c')
  assert.equal(await reopened.recordChild(child('late', 'hbm-lead')), undefined)
  assert.equal((await reopened.prompt('session', '계속')).routing.source, 'override')
  assert.deepEqual(calls.at(-1), ['prompt', '계속', 'c', 'cpkg-lead'])
})

test('the live observer attributes a part lead and nested tools to the delegated part', async () => {
  const { office, child, client, open } = fixture()
  office.routing.leaderAgent = 'agent/team-lead'
  const route = open()
  await route.prompt('session', 'HBM')
  const hbm = child('hbm', 'hbm-lead')
  const step = { id: 'creation', kind: 'session.status', sessionID: hbm.id,
    rootSessionID: 'session', parentSessionID: 'session', created: hbm.time.created }
  assert.equal((await route.observeStep(step)).partId, 's')
  const worker = { ...step, id: 'tool', kind: 'tool.start', sessionID: 'worker', parentSessionID: hbm.id }
  assert.equal((await route.observeStep(worker)).partId, 's')
  const reopened = open()
  await reopened.recoverChildren(await client.session(), [hbm])
  assert.equal(reopened.attributeStep(worker).partId, 's')
  assert.equal(routingHistory(await client.session()).length, 1)
})

test('only an admitted leader run can record assignments, and legacy LLM records stay readable', async () => {
  const { office, client, child, open } = fixture()
  office.routing.leaderAgent = 'agent/team-lead'
  office.routing.mode = 'leader'
  const route = open()
  const earlier = child('external', 'hbm-lead')
  earlier.time.created--
  assert.equal(await route.recordChild(earlier), undefined)
  const prompt = client.prompt
  client.prompt = async () => { throw new OpenCodeError(409, 'prompt') }
  await assert.rejects(route.prompt('session', '일반 질문'))
  assert.equal(await route.recordChild(child('rejected', 'hbm-lead')), undefined)
  client.prompt = prompt
  await route.prompt('session', 'HBM')
  assert.equal(await route.recordChild(earlier), undefined)
  assert.equal(await route.recordChild({ ...child('wrong-project', 'hbm-lead'), projectID: 'other' }), undefined)
  await client.updateMetadata('session', { 'agent-office-routing': [{ created: 1, partId: 's', source: 'llm' }] })
  assert.equal(routingHistory(await client.session())[0].source, 'llm')
})

test('removing a sticky part requires an explicit replacement', async () => {
  const { office, open } = fixture()
  const route = open()
  await route.prompt('session', 'HBM')
  office.parts = office.parts.filter((part) => part.id !== 's')
  await assert.rejects(route.prompt('session', '일반 질문'), (e) => e.status === 409)
  assert.equal((await route.prompt('session', '일반 질문', 'c')).routing.source, 'override')
})

test('a rejected first native switch or prompt leaves a retry free to route another question', async () => {
  for (const operation of ['switchAgent', 'prompt']) {
    const { client, open } = fixture()
    const original = client[operation]
    const start = await client.session()
    client[operation] = async () => {
      throw new OpenCodeError(operation === 'prompt' ? 409 : 404, operation)
    }
    const route = open()
    await assert.rejects(route.prompt('session', 'HBM'), (e) => e instanceof OpenCodeError)
    assert.deepEqual(await client.session(), start)
    client[operation] = original
    const retry = await route.prompt('session', '일반 현황')
    assert.equal(retry.routing.partId, 'c')
    assert.equal(retry.routing.source, 'default')
  }
})
test('an explicit switch on a rejected follow-up preserves the last admitted route and agent', async () => {
  const { client, open } = fixture()
  const route = open()
  await route.prompt('session', 'HBM')
  const before = await client.session()
  const prompt = client.prompt
  client.prompt = async () => {
    throw new OpenCodeError(409, 'prompt')
  }
  await assert.rejects(route.prompt('session', '새 질문', 'c'), (e) => e.status === 409)
  assert.deepEqual(await client.session(), before)
  client.prompt = prompt
  assert.equal((await route.prompt('session', '다른 질문')).routing.partId, 's')
})
test('an office without parts uses normal native prompts, including after removal of the old part', async () => {
  const { office, client, open } = fixture()
  const route = open()
  await route.prompt('session', 'HBM')
  const before = routingHistory(await client.session())
  office.parts = []
  office.routing.defaultPartId = ''
  assert.equal((await route.prompt('session', '다른 질문')).routing, undefined)
  assert.deepEqual(routingHistory(await client.session()), before)
  await assert.rejects(route.prompt('session', '질문', 'nonexistent'), (e) => e.status === 422)
})
