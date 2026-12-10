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
async function route(path, method = 'GET', shared = true, admin = false) {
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
  })
  return result
}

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
