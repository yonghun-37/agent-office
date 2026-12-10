import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StepNormalizer } from '@agent-office/opencode-adapter'
import { localLocation } from '@agent-office/opencode-adapter/files'
import { createDefaultOffice } from '@agent-office/world'
import { backfillHistory, HistoryStore } from '../dist/history/index.js'
import { detectArtifacts } from '../dist/artifacts/detect.js'
import { archiveArtifactMessages } from '../dist/artifacts/archive.js'

const assistant = (id, created, agent, content, finish = 'stop') => ({
  id,
  type: 'assistant',
  time: { created },
  agent,
  content,
  finish,
})
const tool = (name, input, status = 'completed', more = {}) => ({
  type: 'tool',
  name,
  id: name,
  state: { status, input, ...more },
})
const text = (text) => ({ type: 'text', text })
const code = ['def summarize(samples):', '    total = sum(samples)', '    return total / len(samples)'].join(
  '\n',
)
const fenced = '완료했습니다.\n\n```python\n' + code + '\n```'
const user = (id, created) => ({ id, time: { created }, type: 'user', text: id })

test('native writes, edits, patch moves, tool result attachments and substantial fences attach to their completed answer', () => {
  const messages = [
    user('q1', 1),
    assistant(
      'tools1',
      2,
      'worker',
      [
        tool('write', { path: '/project/out/report.md', content: 'private input' }),
        tool('edit', { filePath: './ignored.py' }, 'error'),
        tool('read', { path: 'secrets.txt' }),
        tool('patch', {
          patchText:
            '*** Begin Patch\n*** Update File: old.py\n*** Move to: final.py\n@@\n-old\n+new\n*** Delete File: removed.md\n*** End Patch',
        }),
      ],
      'tool-calls',
    ),
    assistant(
      'tools2',
      3,
      'reviewer',
      [
        tool('edit', { filePath: './out/report.md' }),
        tool('export', {}, 'completed', {
          content: [{ type: 'file', uri: 'data:text/plain;base64,YWJj', name: 'chart.txt' }],
        }),
      ],
      'tool-calls',
    ),
    assistant('answer', 4, 'lead', [text(fenced)]),
    user('q2', 5),
    assistant('answer2', 6, 'lead', [text('짧은 예\n```js\n42\n```')]),
  ]
  const got = detectArtifacts([], messages, 's', '/project')
  assert.equal(got.length, 4)
  assert.ok(got.every((a) => a.sessionID === 's' && a.messageID === 'answer'))
  assert.deepEqual(
    got
      .filter((a) => a.path)
      .map((a) => [a.path, a.member])
      .sort(),
    [
      ['final.py', 'worker'],
      ['out/report.md', 'reviewer'],
    ],
  )
  assert.equal(got.find((a) => a.name === 'chart.txt').encoding, 'base64')
  assert.equal(got.find((a) => !a.path && a.name.endsWith('.py')).content.trimEnd(), code)
  assert.equal(new Set(got.map((a) => a.id)).size, 4)
  assert.deepEqual(detectArtifacts([], messages.slice(0, 3), 's', '/project'), [])
})

test('document answers and repeated filenames are retained at distinct turns; remote URL parts never become fetchable paths', () => {
  const first =
    '# 요약\n\n운영팀 인계를 위한 본문입니다.\n\n## 다음 단계\n\n- 모델 입력을 확인합니다.\n- 기록을 정리합니다.'
  const html = '<!doctype html>\n<html>\n<body><p>문서 내용</p></body>\n</html>'
  const got = detectArtifacts(
    [],
    [
      user('one', 1),
      assistant('m1', 2, 'lead', [text(first)]),
      user('two', 3),
      assistant('m2', 4, 'lead', [
        text(html),
        { type: 'file', url: 'https://invalid.test/x', filename: 'external.md' },
      ]),
    ],
    's',
    '/project',
  )
  assert.deepEqual(
    got.filter((a) => a.content).map((a) => [a.messageID, a.content.trimEnd()]),
    [
      ['m1', first],
      ['m2', html],
    ],
  )
  assert.ok(got.every((a) => !a.path))
})

test('durable nested native tools preserve the producer and share the root turn when a delegate writes without a reply', () => {
  const norm = new StepNormalizer([])
  norm.seedSession('s', 'lead')
  norm.seedSession('child', 'builder', 's')
  const steps = []
  function event(sessionID, created, type, d) {
    steps.push(
      ...norm.normalize({
        id: 'e' + created,
        created,
        type,
        location: { directory: '/project' },
        data: { sessionID, ...d },
      }),
    )
  }
  const call = { assistantMessageID: 'toolmsg', id: 'c' }
  event('child', 1, 'session.tool.input.started', { ...call, name: 'execute' })
  event('child', 2, 'session.tool.success', {
    ...call,
    metadata: {
      toolCalls: [
        { tool: 'write', status: 'completed', input: { path: 'manual.html', content: 'private input' } },
      ],
    },
  })
  event('s', 3, 'session.text.ended', { assistantMessageID: 'reply', ordinal: 0, text: '완료' })
  event('s', 4, 'session.execution.succeeded', {})
  const got = detectArtifacts(steps, [], 's', '/project')
  assert.deepEqual(
    got.map((a) => [a.messageID, a.path, a.member]),
    [['reply', 'manual.html', 'builder']],
  )
  assert.doesNotMatch(JSON.stringify(steps), /private input/)
})

test('private archive contains only artifact names and cannot rehydrate embedded content or locator after sharing resumes', (t) => {
  const state = mkdtempSync(join(tmpdir(), 'r14-history-'))
  const office = createDefaultOffice()
  office.display.shareText = false
  const now = Date.now()
  const history = new HistoryStore(
    state,
    () => office,
    30,
    () => now,
  )
  t.after(() => {
    history.close()
    rmSync(state, { recursive: true, force: true })
  })
  const session = { id: 's', agent: 'lead', location: { directory: '/project' } }
  const messages = [
    user('q', now - 5),
    assistant('toolm', now - 4, 'lead', [tool('write', { path: 'secret-dir/report.md' })], 'tool-calls'),
    assistant('end', now - 2, 'lead', [text(fenced)]),
  ]
  archiveArtifactMessages(history, session, 's', messages)
  office.display.shareText = true
  history.refreshPrivacy()
  archiveArtifactMessages(history, session, 's', messages)
  const got = detectArtifacts(history.session('s'), [], 's', '/project')
  assert.equal(got.length, 2)
  assert.ok(got.every((a) => a.messageID === 'end' && !a.content && !a.path))
  const disk = readdirSync(join(state, 'history'))
    .filter((s) => s.endsWith('.jsonl'))
    .map((s) => readFileSync(join(state, 'history', s), 'utf8'))
    .join('')
  assert.doesNotMatch(disk, /secret-dir|summarize\(samples\)|\/project/)
})

test('prose before a complete document is excluded from its HTML or Markdown bytes', () => {
  const html = '<!doctype html>\n<html>\n<body>인계 문서입니다.</body>\n</html>'
  const md = '# 인계 문서\n\n기준 데이터를 정리했습니다.\n\n## 세부 항목\n\n- 이름\n- 수치'
  const messages = [
    user('one', 1),
    assistant('one-a', 2, 'lead', [text('요청한 페이지입니다.\n\n' + html + '\n\n완료했습니다.')]),
    user('two', 3),
    assistant('two-a', 4, 'lead', [text('아래에 정리했습니다.\n\n' + md)]),
  ]
  assert.deepEqual(
    detectArtifacts([], messages, 's').map((a) => a.content),
    [html, md],
  )
})

test('message capture merges a native user turn with a differently identified inbox event, preserving replay step count', (t) => {
  const state = mkdtempSync(join(tmpdir(), 'r14-replay-'))
  const now = Date.now()
  const office = createDefaultOffice()
  const history = new HistoryStore(state, () => office)
  t.after(() => {
    history.close()
    rmSync(state, { recursive: true, force: true })
  })
  const base = { sessionID: 's', rootSessionID: 's', lot: 's:inbox', agent: 'lead' }
  history.append({
    ...base,
    id: 'native-prompt',
    kind: 'session.status',
    timelineKind: 'prompt',
    phase: 'started',
    inboxID: 'inbox',
    text: 'q',
    created: now - 10,
  })
  history.append({
    ...base,
    id: 'native-answer',
    messageID: 'answer',
    kind: 'text',
    text: fenced,
    created: now,
  })
  archiveArtifactMessages(history, { id: 's', agent: 'lead', location: { directory: '/project' } }, 's', [
    user('q', now - 11),
    assistant('work', now - 4, 'lead', [tool('write', { path: 'out.md' })], 'tool-calls'),
    assistant('answer', now - 2, 'lead', [text(fenced)]),
  ])
  assert.equal(history.sessions()[0].steps, 2)
  const out = detectArtifacts(history.session('s'), [], 's')
  assert.equal(out.length, 2)
  assert.ok(out.every((a) => a.created === now))
  assert.deepEqual(
    history.replay(history.session('s'), 2).timeline.map((s) => s.id),
    ['native-prompt', 'native-answer'],
  )
})

test('message-only Code Mode recovers completed native mutations, and keeps the last attachment with the same name', (t) => {
  const state = mkdtempSync(join(tmpdir(), 'r14-messages-'))
  const now = Date.now()
  const history = new HistoryStore(state, () => createDefaultOffice())
  t.after(() => {
    history.close()
    rmSync(state, { recursive: true, force: true })
  })
  const nested = tool('execute', {}, 'completed', {
    metadata: {
      toolCalls: [
        { tool: 'tools.write', input: { path: 'written.txt' }, status: 'completed' },
        { tool: 'tools.write', input: { path: 'failed.txt' }, status: 'error' },
      ],
    },
    content: [
      { type: 'file', uri: 'data:text/plain,old', name: 'summary.txt' },
      { type: 'file', uri: 'data:text/plain,new', name: 'summary.txt' },
    ],
  })
  archiveArtifactMessages(history, { id: 's', location: { directory: '/project' } }, 's', [
    assistant('m', now - 2, 'engineer', [nested], 'tool-calls'),
    assistant('a', now, 'lead', [text('done')]),
  ])
  const outputs = detectArtifacts(history.session('s'), [], 's')
  assert.ok(outputs.some((a) => a.path === 'written.txt'))
  assert.ok(outputs.every((a) => a.path !== 'failed.txt'))
  assert.equal(outputs.find((a) => a.name === 'summary.txt')?.content, 'new')
})

test('an existing R9 JSONL record recovers a write from log-only backfill once and preserves privacy through restart', async (t) => {
  const state = mkdtempSync(join(tmpdir(), 'r14-upgrade-'))
  const now = Date.now()
  const office = createDefaultOffice()
  const open = () =>
    new HistoryStore(
      state,
      () => office,
      30,
      () => now,
    )
  let history = open()
  t.after(() => {
    history.close()
    rmSync(state, { recursive: true, force: true })
  })
  const location = { directory: '/project', project: { id: 'p' } }
  const session = {
    id: 'root',
    agent: 'builder',
    projectID: 'p',
    location,
    time: { created: now - 20, updated: now - 1 },
  }
  const call = { assistantMessageID: 'edit-m', id: 'write-c' }
  const events = [
    ['session.tool.input.started', { ...call, name: 'write' }],
    [
      'session.tool.called',
      { ...call, input: { path: '/project/deliver/guide.md', content: 'secret tool body' } },
    ],
    ['session.tool.success', call],
    ['session.text.ended', { assistantMessageID: 'answer-m', ordinal: 0, text: '완료했습니다.' }],
    ['session.execution.succeeded', {}],
  ].map(([type, data], i) => ({
    id: 'legacy-e' + i,
    created: now - 10 + i,
    type,
    data: { sessionID: 'root', ...data },
    location,
  }))
  const normalizer = new StepNormalizer([])
  normalizer.seedSession(session.id, session.agent)
  const originalIds = []
  for (const event of events)
    for (const { artifactPaths, ...legacy } of normalizer.normalize(event)) {
      originalIds.push(legacy.id)
      history.append(legacy)
    }
  history.close()
  history = open()
  const client = {
    detect: async () => ({ sessions: true, sessionLog: true, messages: false }),
    sessions: async () => ({ data: [session], cursor: {} }),
    async *sessionEvents() {
      yield* events
    },
  }
  const recover = () => backfillHistory(history, client, location, new AbortController().signal)
  await recover()
  await recover()
  const outputs = () => detectArtifacts(history.session('root'), [], 'root')
  assert.deepEqual(
    outputs().map((a) => [a.path, a.member, a.messageID]),
    [['deliver/guide.md', 'builder', 'answer-m']],
  )
  assert.equal(history.steps().length, originalIds.length + 1)
  assert.deepEqual(
    history.replay(history.steps(), 100).timeline.map((s) => s.id),
    originalIds,
  )
  assert.equal(history.sessions()[0].steps, originalIds.length)
  office.display.shareText = false
  history.refreshPrivacy()
  history.close()
  office.display.shareText = true
  history = open()
  await recover()
  assert.equal(outputs().length, 1)
  assert.equal(outputs()[0].name, 'guide.md')
  assert.equal(outputs()[0].path, undefined)
})

test('only a verified local session reconciles Windows short file paths with its long project directory', (t) => {
  const temp = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp'
  const expanded = 'C:\\Users\\Runner Admin\\AppData\\Local\\Temp'
  const inspect = Object.assign((path) => path, { native: () => expanded })
  const normalize = (path) => localLocation(path, 'win32', expanded, inspect)
  const now = Date.now()
  const session = { id: 's', location: { directory: expanded + '\\project' } }
  const shortRoot = temp.toLowerCase() + '/Project/'
  for (const local of [false, true]) {
    const state = mkdtempSync(join(tmpdir(), 'r16-artifact-'))
    const history = new HistoryStore(state, createDefaultOffice, 30, () => now, local ? normalize : undefined)
    t.after(() => {
      history.close()
      rmSync(state, { recursive: true, force: true })
    })
    const step = {
      id: 'write',
      sessionID: 's',
      messageID: 'tools',
      agent: 'author',
      kind: 'tool.end',
      status: 'succeeded',
      directory: session.location.directory,
      created: now - 2,
    }
    history.append({ ...step, id: 'live', artifactPaths: [shortRoot + 'live.md'] })
    history.append(step)
    history.append({ ...step, artifactPaths: [shortRoot + 'recovered.md'] })
    archiveArtifactMessages(history, session, 's', [
      assistant('tools', now - 2, 'author', [tool('write', { path: shortRoot + 'message.md' })], 'tool-calls'),
      assistant('answer', now, 'author', [text('done')]),
    ])
    const paths = detectArtifacts(history.session('s'), [], 's').map((a) => a.path).sort()
    assert.deepEqual(paths, local ? ['live.md', 'message.md', 'recovered.md'] : [])
  }
})
