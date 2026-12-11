import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { EventEmitter } from 'node:events'
import { ProjectNotifications } from '../dist/notify/index.js'
import { defaults, updateSettings } from '../dist/notify/settings.js'
import { sendMail } from '../dist/notify/smtp.js'
import { listen } from '../../../scripts/test-network.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'office-notices-'))
  const steps = [],
    reports = []
  const inputs = {
    projectId: 'test',
    steps: () => steps,
    shareText: () => true,
    retentionDays: () => 30,
    report: (date) => {
      reports.push(date)
      return {
        date,
        period: 'day',
        questions: [{ text: 'LOT 수율 원문', session: 's1', at: 0 }],
        failures: [],
        conclusions: [],
        longest: [],
        agents: [],
        lots: [],
      }
    },
  }
  const service = new ProjectNotifications(root, inputs)
  t.after(async () => {
    service.close()
    await rm(root, { recursive: true, force: true })
  })
  return { root, service, steps, reports, inputs }
}
function receiver(t) {
  const sent = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sent.push({ url, payload: JSON.parse(init.body) })
    return new Response(null, { status: 200 })
  })
  return sent
}
const webhook = { webhook: { enabled: true, url: 'http://receiver.local/webhook/write-only' } }

test('notification configuration persists private channel credentials atomically without projecting them', async (t) => {
  const { service, root, inputs } = await fixture(t)
  const channels = {
    ...webhook,
    slack: { enabled: true, url: 'https://receiver.local/slack-secret' },
    teams: { enabled: true, url: 'https://receiver.local/teams-secret' },
    smtp: {
      enabled: true,
      host: 'mail.local',
      from: 'o@local',
      to: 'v@local',
      username: 'office',
      password: 'mail-secret',
    },
  }
  const view = service.configure({ channels })
  assert.equal(view.channels.smtp.hasPassword, true)
  assert.equal(view.channels.webhook.configured, true)
  assert.doesNotMatch(JSON.stringify(view), /write-only|slack-secret|teams-secret|mail-secret|https?:/)
  assert.throws(() => service.configure({ channels: { smtp: { host: 'different' } } }), /비밀번호/)
  assert.throws(() => service.configure({ perMinute: 0 }))
  assert.throws(() => service.configure({ channels: { webhook: { url: 'file:///etc/login' } } }))
  assert.throws(() => service.configure({ linkBase: 'javascript:alert(1)' }))
  const reopened = new ProjectNotifications(root, inputs)
  t.after(() => reopened.close())
  assert.deepEqual(reopened.settings(), view)
  for (const file of await readdir(join(root, '.agent-office/secrets'))) {
    if (process.platform !== 'win32')
      assert.equal((await stat(join(root, '.agent-office/secrets', file))).mode & 0o777, 0o600)
  }
  const sent = receiver(t)
  reopened.configure({ ...view, rules: { ...view.rules, minutes: 8 } })
  for (const channel of ['webhook', 'slack', 'teams']) await reopened.test(channel)
  assert.equal(sent[0].url, webhook.webhook.url)
  assert.equal(sent[0].payload.kind, 'test')
  assert.match(sent[1].payload.text, /테스트/)
  assert.equal(sent[2].payload.attachments[0].content.type, 'AdaptiveCard')
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('write-only')
  })
  await assert.rejects(reopened.test('webhook'), (e) => e.status === 422 && !e.message.includes('write-only'))
})

function question(steps, service, lot, partId = 'pkg') {
  return async (timelineKind, status, fields = {}) => {
    const step = {
      id: String(steps.length),
      sessionID: 'root',
      lot,
      partId,
      kind: 'session.status',
      agent: 'analyst',
      created: 1000 + 1000 * steps.length,
      timelineKind,
      status,
      ...fields,
    }
    steps.push(step)
    await service.observe(step)
  }
}

test('only the first terminal result of a root question sends an answer notice', async (t) => {
  const { service, steps, root } = await fixture(t)
  const sent = receiver(t)
  service.configure({ channels: webhook, linkBase: 'https://office.example' })
  await writeFile(
    join(root, '.agent-office/office.json'),
    JSON.stringify({ parts: [{ id: 'pkg', name: '패키징 파트' }] }),
  )
  const emit = question(steps, service, 'a')
  await emit('prompt', 'started', { text: '  수율 확인  ' })
  await service.observe({
    kind: 'tool.start',
    timelineKind: 'tool',
    status: 'started',
    sessionID: 'root',
    lot: 'a',
  })
  await service.observe({
    kind: 'tool.detail',
    timelineKind: 'session',
    status: 'failed',
    sessionID: 'root',
    lot: 'a',
  })
  await emit('tool', 'failed', { kind: 'tool.end', tool: 'query', server: 'plant' })
  await emit('error', 'failed', { kind: 'error' })
  await emit('execution', 'failed', { sessionID: 'child', rootSessionID: 'root' })
  assert.equal(sent.length, 0)
  await emit('speech', 'succeeded', {
    kind: 'text',
    messageID: 'reply',
    text: '# 보고서\n첫 번째 측정 결과입니다.\n두 번째 측정 결과입니다.\n분석을 마쳤습니다.',
  })
  await emit('execution', 'succeeded')
  await emit('execution', 'succeeded')
  await emit('execution', 'failed')
  const second = question(steps, service, 'b')
  await second('prompt', 'started', { text: '다음 질문' })
  await second('execution', 'failed')
  await second('error', 'failed', { kind: 'error' })
  await second('execution', 'cancelled')
  const third = question(steps, service, 'c')
  await third('prompt', 'started')
  await third('prompt', 'cancelled')
  assert.deepEqual(
    sent.map((n) => n.payload.title),
    ['답변 완료', '답변 실패·중단', '답변 실패·중단'],
  )
  const result = sent[0].payload
  assert.equal(result.question, '수율 확인')
  assert.equal(result.partId, 'pkg')
  assert.match(result.body, /패키징 파트/)
  assert.equal(result.agent, 'analyst')
  assert.equal(result.durationMs, 5000)
  assert.equal(result.deliverables, 1)
  assert.equal(result.link, 'https://office.example/p/test/c/root')
  assert.doesNotMatch(JSON.stringify(sent), /"tool"|"server"|plant/)
})

test('a later terminal event for an already finished question stays silent after reopening the project', async (t) => {
  const { root, inputs, service, steps } = await fixture(t)
  const sent = receiver(t)
  service.configure({ channels: webhook })
  const emit = question(steps, service, 'a')
  await emit('prompt', 'started')
  await emit('execution', 'succeeded')
  service.close()
  const reopened = new ProjectNotifications(root, inputs)
  t.after(() => reopened.close())
  await question(steps, reopened, 'a')('execution', 'failed')
  assert.deepEqual(
    sent.map((n) => n.payload.title),
    ['답변 완료'],
  )
})

test('private questions, independent part filters and inclusive duration threshold', async (t) => {
  const { service, steps, inputs } = await fixture(t)
  const sent = receiver(t)
  inputs.shareText = () => false
  service.configure({
    channels: webhook,
    rules: { finishedParts: ['pkg'], runErrorParts: ['fab'], minimumDuration: true, minutes: 1 },
  })
  for (const [lot, part, status, duration] of [
    ['a', 'pkg', 'succeeded', 59999],
    ['b', 'pkg', 'succeeded', 60000],
    ['c', 'fab', 'succeeded', 60001],
    ['d', 'pkg', 'failed', 10],
    ['e', 'fab', 'cancelled', 10],
  ]) {
    const emit = question(steps, service, lot, part)
    await emit('prompt', 'started', { created: 100, text: '비밀 질문' })
    await emit('execution', status, { created: 100 + duration })
  }
  assert.deepEqual(
    sent.map((n) => n.payload.question),
    ['대화 1건', '대화 1건'],
  )
  assert.doesNotMatch(JSON.stringify(sent), /비밀 질문/)
})

test('reads legacy settings while dropping obsolete rules and preserving the enabled duration condition', () => {
  const old = updateSettings(
    { rules: { toolFailure: true, failurePercent: 300, runError: false, finished: true, minutes: 7 } },
    defaults(),
  )
  assert.equal(old.rules.minimumDuration, true)
  assert.equal(old.rules.minutes, 7)
  assert.equal(old.rules.runError, false)
  assert.equal('toolFailure' in old.rules || 'failurePercent' in old.rules, false)
  assert.equal(defaults().rules.finished, true)
  assert.equal(defaults().rules.minimumDuration, false)
})

test('opening a saved R9 file preserves channel configuration and rewrites only current rules on save', async (t) => {
  const { root, inputs, service } = await fixture(t)
  service.configure({ channels: webhook })
  service.close()
  const path = join(root, '.agent-office/secrets/notifications.json')
  const original = JSON.parse(await readFile(path, 'utf8'))
  original.rules = {
    finished: true,
    minutes: 3,
    runError: false,
    dailyReport: true,
    toolFailure: true,
    failurePercent: 20,
  }
  await writeFile(path, JSON.stringify(original))
  const reopened = new ProjectNotifications(root, inputs)
  t.after(() => reopened.close())
  const config = reopened.settings()
  assert.deepEqual(config.rules, {
    finished: true,
    minutes: 3,
    runError: false,
    dailyReport: true,
    minimumDuration: true,
    finishedParts: [],
    runErrorParts: [],
  })
  reopened.configure(config)
  const stored = JSON.parse(await readFile(path, 'utf8'))
  assert.deepEqual(stored.rules, config.rules)
  assert.equal(stored.channels.webhook.url, webhook.webhook.url)
})

test('private browser history is redacted in open viewers and on reconnect', async (t) => {
  const { service, steps, inputs } = await fixture(t)
  const emit = question(steps, service, 'a')
  await emit('prompt', 'started', { text: '공개된 원문' })
  await emit('execution', 'succeeded')
  async function subscribe() {
    const frames = []
    const viewer = Object.assign(new EventEmitter(), {
      writableLength: 0,
      writeHead() {},
      write(frame) {
        frames.push(frame)
      },
      end() {
        this.emit('close')
      },
    })
    await service.route(
      { method: 'GET' },
      viewer,
      new URL('http://localhost/api/notifications/stream'),
      false,
    )
    return frames
  }
  const frames = await subscribe()
  assert.match(frames[0], /공개된 원문/)
  inputs.shareText = () => false
  service.refreshPrivacy()
  assert.match(frames.at(-1), /대화 1건/)
  assert.doesNotMatch(frames.at(-1), /공개된 원문/)
  inputs.shareText = () => true
  assert.doesNotMatch((await subscribe())[0], /공개된 원문/)
})

test('scheduled report runs once per local day across restarts and test-send shares the per-channel limit', async (t) => {
  const { service, reports, root, inputs } = await fixture(t),
    sent = receiver(t)
  service.configure({
    channels: webhook,
    schedule: { enabled: true, time: '18:00' },
    rules: { dailyReport: true },
    perMinute: 1,
  })
  const date = new Date()
  date.setHours(18, 0, 0, 0)
  const today = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
  await service.scheduled(new Date(+date - 60000))
  assert.equal(reports.length, 0)
  await Promise.all([service.scheduled(date), service.scheduled(date)])
  const reopened = new ProjectNotifications(root, inputs)
  t.after(() => reopened.close())
  await reopened.scheduled(date)
  assert.deepEqual(reports, [today])
  assert.match(sent[0].payload.body, /LOT 수율 원문/)
  assert.equal(sent[0].payload.kind, 'daily-report')
  await assert.rejects(service.test('webhook'), (e) => e.status === 429)
  assert.equal(sent.length, 1)
})

test('SMTP submits multipart TCP replies, Unicode body and both envelope recipients to a local relay', async (t) => {
  const commands = [],
    message = []
  const relay = createServer((socket) => {
    socket.setEncoding('utf8')
    socket.write('220 local test relay\r\n')
    let pending = '',
      data = false
    socket.on('data', (chunk) => {
      pending += chunk
      let at
      while ((at = pending.indexOf('\r\n')) >= 0) {
        const line = pending.slice(0, at)
        pending = pending.slice(at + 2)
        if (data) {
          if (line === '.') {
            data = false
            socket.write('250 queued\r\n')
          } else message.push(line)
        } else {
          commands.push(line)
          if (line.startsWith('EHLO')) {
            socket.write('250-relay\r\n')
            setImmediate(() => socket.write('250 ok\r\n'))
          } else if (line === 'DATA') {
            data = true
            socket.write('354 send mail\r\n')
          } else if (line === 'QUIT') socket.end()
          else socket.write('250 ok\r\n')
        }
      }
    })
  })
  await listen(relay)
  t.after(() => new Promise((resolve) => relay.close(resolve)))
  await sendMail(
    {
      ...defaults().channels.smtp,
      host: '127.0.0.1',
      port: relay.address().port,
      security: 'plain',
      from: 'office@local',
      to: 'a@local,b@local',
    },
    '조사 완료',
    '조사를 마쳤습니다.',
  )
  assert.ok(commands.includes('RCPT TO:<a@local>') && commands.includes('RCPT TO:<b@local>'))
  assert.ok(message.includes(Buffer.from('조사를 마쳤습니다.').toString('base64')))
  assert.throws(() =>
    updateSettings({ channels: { smtp: { username: 'a', password: 'b', security: 'plain' } } }, defaults()),
  )
})

test('archives scheduled snapshots without a channel, scrubs previous snapshots on privacy change and only streams a browser summary', async (t) => {
  const { service, inputs } = await fixture(t)
  const now = new Date()
  service.configure({ schedule: { enabled: true, time: '00:00' } })
  await service.scheduled(now)
  const [today] = service.settings().reportDates
  assert.match(service.archived(today), /LOT 수율 원문/)
  inputs.shareText = () => false
  service.refreshPrivacy()
  assert.doesNotMatch(service.archived(today), /LOT 수율 원문/)
  inputs.shareText = () => true
  service.refreshPrivacy()
  assert.match(service.archived(today), /비공개 질문/)
  service.configure({ channels: { browser: { enabled: true } }, rules: { dailyReport: true } })
  const frames = []
  const viewer = new EventEmitter()
  Object.assign(viewer, {
    writeHead() {},
    write(frame) {
      frames.push(frame)
    },
    end() {
      this.emit('close')
    },
    writableLength: 0,
  })
  await service.route({ method: 'GET' }, viewer, new URL('http://localhost/api/notifications/stream'), false)
  const next = new Date(+now + 86400000)
  await service.scheduled(next)
  assert.match(frames.join(''), /예약한 일일 리포트/)
  assert.doesNotMatch(frames.join(''), /LOT 수율 원문/)
})
