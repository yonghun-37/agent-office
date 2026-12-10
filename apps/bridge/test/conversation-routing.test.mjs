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
  let session = { id: 'session', agent: 'native-default', metadata: structuredClone(newConversationMetadata) }
  const calls = []
  const client = {
    session: async () => structuredClone(session),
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
    generateText: async (_, prompt) => {
      calls.push(['classify', prompt])
      return 's'
    },
  }
  const open = () => new ConversationRouting(client, () => office)
  return { office, calls, client, open }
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
test('the opt-in default-model classifier sees descriptions and accepts only configured part IDs', async () => {
  for (const [enabled, answer, source] of [
    [false, 's', 'default'],
    [true, 's', 'llm'],
    [true, 'unknown', 'default'],
  ]) {
    const { office, client, open } = fixture()
    let classified = 0
    client.generateText = async (_, prompt) => {
      assert.match(prompt, /고대역폭 메모리 검사/)
      classified++
      return answer
    }
    office.routing.llmFallback = enabled
    const result = await open().prompt('session', '요약해줘')
    assert.equal(result.routing.source, source)
    assert.equal(classified, Number(enabled))
  }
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
