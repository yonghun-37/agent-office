import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyFailure, failureKind, failureMessage, openCodeFailure } from '../dist/failure.js'
import { StepNormalizer } from '../dist/index.js'

test('OpenCode causes map to fixed Korean copy and a next step', () => {
  for (const [message, expected] of [
    ['Agent not found: "cpkg-lead"', 'agent'],
    ['Invalid API key (401 Unauthorized)', 'auth'],
    ['insufficient_quota', 'quota'],
    ['fetch failed: ECONNREFUSED', 'network'],
    ['The request timed out', 'network'],
    ['MCP server catalog is unavailable', 'mcp'],
    ['No tool named "write" is currently available', 'mcp'],
    ['permission.rejected', 'permission'],
    ['Cancelled by user', 'cancelled'],
    ['An unexpected upstream response', 'unknown'],
    ['ProviderAuthError', 'auth'],
    ['ETIMEDOUT', 'network'],
  ]) {
    const kind = classifyFailure(message)
    assert.equal(kind, expected, message)
    assert.match(failureMessage(kind).cause, /[가-힣]/)
    assert.match(failureMessage(kind).next, /[가-힣]/)
  }
  assert.equal(openCodeFailure({ name: 'APIError', data: { statusCode: 429 } }).kind, 'quota')
})

test('private errors expose a broad category and cancellation has a stable cause', () => {
  const step = { kind: 'error', errorMessage: 'Agent not found: "private-agent"' }
  assert.equal(failureKind(step, false), 'environment')
  assert.equal(failureKind({ ...step, failure: 'agent' }, false), 'environment')
  assert.equal(failureMessage('environment').cause, '실행 환경 오류')
  assert.equal(failureKind({ status: 'cancelled' }, false), 'cancelled')
})

test('execution and companion error carry the same reason from a native terminal event', () => {
  const normalizer = new StepNormalizer()
  normalizer.seedSession('s', 'lead')
  const message = 'Agent not found: "lead"'
  const steps = normalizer.normalize({
    type: 'session.execution.failed', id: 'terminal', created: 50,
    data: { sessionID: 's', error: { data: { message } } },
  })
  assert.deepEqual(steps.map(step => [step.timelineKind, step.failure, step.errorMessage]), [
    ['execution', 'agent', message],
    ['error', 'agent', message],
  ])
})
