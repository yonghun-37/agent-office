import test from 'node:test'
import assert from 'node:assert/strict'
import { artifactRoute, privateArtifactTokens } from '../dist/artifacts/routes.js'
import { aggregate } from '../dist/reports/aggregate.js'
import { markdownReport } from '../dist/reports/markdown.js'
import { localDate } from '../dist/history/dates.js'

const mask = privateArtifactTokens()
const created = Date.now()
const sessionID = 'session-1'
const answer = {
  id: 'speech',
  kind: 'text',
  timelineKind: 'speech',
  status: 'succeeded',
  sessionID,
  agent: 'writer',
  messageID: 'answer-1',
  created,
  text: [
    '완성한 예시입니다.',
    '```python',
    'def summarize(values):',
    '    total = sum(values)',
    '    count = len(values)',
    '    return total / count if count else 0',
    '```',
  ].join('\n'),
}
const steps = [
  answer,
  {
    ...answer,
    id: 'end',
    kind: 'session.status',
    text: undefined,
    timelineKind: 'execution',
    phase: 'completed',
    status: 'succeeded',
    created: created + 1,
  },
]
async function route(path, method = 'GET', shared = true, admin = false, overrides = {}) {
  const req = { method, headers: { host: 'localhost' }, socket: { remoteAddress: '127.0.0.1' } }
  const result = {}
  const res = {
    writeHead(status, headers) {
      Object.assign(result, { status, headers })
    },
    end(body) {
      result.body = body
    },
  }
  await artifactRoute(req, res, new URL('http://localhost/api/artifacts/' + sessionID + path), {
    mask,
    steps: (id) => (id === sessionID ? steps : []),
    directory: '/workspace',
    visible: () => shared,
    admin,
    ...overrides,
  })
  return result
}

test('HTML preview is sandboxed and obeys current and historical sharing rules', async () => {
  const html = '<!doctype html><title>수율 리포트</title>'
  const records = [{ ...answer, artifactFinal: true, text: '',
    artifactSources: [{ key: 'fixture', name: 'yield.html', content: html }] }]
  const context = { steps: () => records }
  const [item] = JSON.parse((await route('', 'GET', true, false, context)).body).artifacts
  const path = '/' + item.id
  const file = await route(path + '/view', 'GET', true, false, context)
  assert.equal(file.status, 200)
  assert.equal(file.body.toString(), html)
  assert.equal(file.headers['content-type'], 'text/html; charset=utf-8')
  assert.equal(file.headers['x-content-type-options'], 'nosniff')
  assert.match(file.headers['content-disposition'], /^inline;/)
  assert.equal(file.headers['content-security-policy'],
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'none'; base-uri 'none'; form-action 'none'; sandbox")
  for (const action of ['open', 'download'])
    assert.match((await route(path + '/' + action, 'GET', true, false, context)).headers['content-disposition'], /^attachment;/)
  await assert.rejects(route(path + '/view', 'GET', false, true, context), { status: 403 })
  await assert.rejects(route(path + '/view', 'GET', true, true, { ...context, canShare: () => false }), { status: 404 })
  const [nonHtml] = JSON.parse((await route('')).body).artifacts
  await assert.rejects(route('/' + nonHtml.id + '/view'), { status: 404 })
})

test('only recorded IDs are downloadable and privacy also gates previously issued URLs', async () => {
  const list = JSON.parse((await route('')).body)
  assert.equal(list.localActions, false)
  const [item] = list.artifacts
  assert.equal(item.member, 'writer')
  assert.equal(item.available, true)
  assert.doesNotMatch(JSON.stringify(item), /"content"|"path"/)
  const file = await route('/' + item.id + '/download')
  assert.match(file.headers['content-disposition'], /^attachment/)
  assert.match(file.body.toString(), /def summarize/)
  await assert.rejects(route('/unknown/download'), { status: 404 })
  await assert.rejects(route('/' + item.id + '/download', 'GET', false, true), { status: 403 })
  await assert.rejects(route('/' + item.id + '/pc', 'POST'), { status: 401 })
  const hidden = JSON.parse((await route('', 'GET', false, true)).body).artifacts[0]
  assert.notEqual(hidden.id, item.id)
  assert.equal(hidden.available, false)
  assert.ok(hidden.name)
  for (const field of ['preview', 'content', 'size', 'member', 'path']) assert.equal(hidden[field], undefined)
})

test('daily report and its Markdown export group file names by conversation', () => {
  const report = aggregate(steps, localDate(created))
  assert.equal(report.artifacts[0].session, sessionID)
  const [{ name }] = report.artifacts[0].artifacts
  assert.match(name, /\.py$/)
  assert.ok(markdownReport(report, 'default').includes('## 산출물'))
  assert.ok(markdownReport(report, 'default').includes('/replay/session-1'))
})
