import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { EventEmitter, once } from 'node:events'
import { ProjectNotifications } from '../dist/notify/index.js'
import { defaults, updateSettings } from '../dist/notify/settings.js'
import { sendMail } from '../dist/notify/smtp.js'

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
  assert.throws(() => service.configure({ rules: { failurePercent: 101 } }))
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

test('per-project rules count terminal calls, cross a threshold, filter run duration and suppress duplicate errors', async (t) => {
  const { service, steps } = await fixture(t),
    sent = receiver(t)
  service.configure({ channels: webhook, rules: { failurePercent: 40, finished: true, minutes: 1 } })
  const step = async (data) => {
    const s = {
      id: String(steps.length),
      created: Date.now() + steps.length,
      sessionID: 'root',
      lot: 'lot-a',
      ...data,
    }
    steps.push(s)
    await service.observe(s)
  }
  await step({ kind: 'tool.end', tool: 'read', server: 'mcp', status: 'succeeded' })
  await step({ kind: 'tool.end', tool: 'read', server: 'mcp', status: 'failed', text: 'private text' })
  await step({ kind: 'tool.end', tool: 'read', server: 'mcp', status: 'failed' })
  await step({ kind: 'session.status', timelineKind: 'execution', status: 'cancelled' })
  await step({ kind: 'error', status: 'failed' })
  await step({
    kind: 'session.status',
    lot: 'lot-b',
    timelineKind: 'prompt',
    status: 'started',
    created: 1000,
  })
  await step({
    kind: 'session.status',
    lot: 'lot-b',
    timelineKind: 'execution',
    status: 'succeeded',
    created: 62000,
  })
  await step({
    kind: 'session.status',
    lot: 'lot-c',
    timelineKind: 'prompt',
    status: 'started',
    created: 1000,
  })
  await step({
    kind: 'session.status',
    lot: 'lot-c',
    timelineKind: 'execution',
    status: 'succeeded',
    created: 1500,
  })
  assert.deepEqual(
    sent.map((s) => s.payload.kind),
    ['tool-failure', 'run-error', 'finished'],
  )
  assert.match(sent[0].payload.body, /50%/)
  assert.doesNotMatch(JSON.stringify(sent), /private text/)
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
  relay.listen(9068, '127.0.0.1')
  await once(relay, 'listening')
  t.after(() => new Promise((resolve) => relay.close(resolve)))
  await sendMail(
    {
      ...defaults().channels.smtp,
      host: '127.0.0.1',
      port: 9068,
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
