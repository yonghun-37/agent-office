import assert from 'node:assert/strict'
import test from 'node:test'
import { demoTeamReply } from '../../scripts/demo-team-model.mjs'

const subagent = { function: { name: 'subagent', description: 'Available subagents:\n- cpkg-lead: C.PKG 파트장\n- spkg-lead: S.PKG 파트장' } }

test('the demo team leader calls one permitted part lead and summarizes its asynchronous result', () => {
  const question = { role: 'user', content: 'HBM 적층 불량을 확인해줘' }
  const { calls } = demoTeamReply([question], [subagent])
  assert.deepEqual(calls.map(({ name, args }) => [name, args.agent, args.prompt]), [['subagent', 'spkg-lead', question.content]])
  const messages = [question, { role: 'assistant', tool_calls: [{ function: { name: 'subagent' } }] }]
  assert.deepEqual(demoTeamReply(messages, [subagent]), { content: '' })
  messages.push({ role: 'user', content: '<subagent sessionID="child" state="completed">적층 2건</subagent>' })
  assert.deepEqual(demoTeamReply(messages, [subagent]), { content: '담당 파트의 조사 결과입니다.\n적층 2건' })
})
