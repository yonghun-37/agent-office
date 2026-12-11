import { failureKind, failureText } from '@agent-office/opencode-adapter/failure'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { parseConfig, ProjectFiles } from '@agent-office/opencode-adapter/files'
import type { Step } from '@agent-office/opencode-adapter'
import { body, HttpError, isObject, json } from '../transport.js'
import { channels, defaults, publicSettings, updateSettings, type Channel } from './settings.js'
import { deliver, type Notice } from './delivery.js'
import { randomUUID } from 'node:crypto'
import { answerEnded, answerNotice } from './answer.js'
import { ScheduledReports } from './archive.js'
import { markdownReport } from '../reports/markdown.js'
import type { Report } from '../reports/aggregate.js'
import { localDate } from '../history/dates.js'

// The settings file is outside the UUID namespace accepted for provider API keys.
// ProjectFiles supplies mode 0600, symlink
// checks, directory locking and atomic replacement without plaintext backups.
const configFile = '.agent-office/secrets/notifications.json'
const day = 86400000
interface Sources {
  projectId: string
  steps: () => Step[]
  report: (date: string) => Report | Promise<Report>
  shareText: () => boolean
  retentionDays: () => number
}

export class ProjectNotifications {
  private files: ProjectFiles
  private config = defaults()
  private etag: string
  private archive: ScheduledReports
  private lastReport?: string
  private timer: NodeJS.Timeout
  private generating = false
  private closed = false
  private viewers = new Set<ServerResponse>()
  private sent = new Map<Channel, number[]>()
  private answered = new Map<string, number>()
  private origin = ''
  private recent: (Notice & { id: string })[] = []

  constructor(
    root: string,
    private source: Sources,
  ) {
    this.files = new ProjectFiles(root)
    const config = this.files.read(configFile)
    if (config.text) this.config = updateSettings(JSON.parse(config.text), this.config)
    this.etag = config.etag
    this.archive = new ScheduledReports(this.files)
    this.refreshPrivacy()
    this.lastReport = this.files.reportDates().at(-1)
    this.timer = setInterval(() => {
      void this.scheduled().catch(() => {})
    }, 15000)
    this.timer.unref()
  }
  refreshPrivacy(now = new Date()) {
    const shared = this.source.shareText()
    this.archive.maintain(now, this.source.retentionDays(), shared)
    if (!shared && this.recent.some(n => n.question &&
      (n.question !== '대화 1건' || n.detailId || n.failure !== failureKind(n, false)))) {
      this.recent = this.recent.map(n => {
        if (!n.question) return n
        const failure = failureKind(n, false)
        let body = '대화 1건' + n.body.slice(n.question.length)
        if (n.failure && failure && n.failure !== failure)
          body = body.replace('\n' + failureText(n.failure) + '\n', '\n' + failureText(failure) + '\n')
        return { ...n, question: '대화 1건', body, failure, detailId: undefined }
      })
      this.pushHistory()
    }
  }
  settings() {
    this.refreshPrivacy()
    return { ...publicSettings(this.config), reportDates: this.files.reportDates().reverse() }
  }
  archived(date: string) {
    this.refreshPrivacy()
    const report = this.archive.read(date)
    if (!report) throw new HttpError(404, '해당 날짜에 생성한 리포트가 없습니다.')
    return markdownReport(report, this.source.projectId)
  }
  configure(value: unknown, expected = this.etag) {
    const next = updateSettings(value, this.config)
    this.etag = this.files.write(configFile, expected, JSON.stringify(next)).etag
    this.config = next
    if (!next.channels.browser.enabled && this.recent.length) {
      this.recent = []
      this.pushHistory()
    }
    return this.settings()
  }

  private async send(channel: Channel, notice: Notice) {
    if (this.closed) return
    const now = Date.now()
    const times = (this.sent.get(channel) ?? []).filter((time) => now - time < 60000)
    if (times.length >= this.config.perMinute) throw new HttpError(429, '잠시 후 다시 보내세요.')
    this.sent.set(channel, [...times, now])
    if (channel === 'browser') {
      // Public viewer streams receive only the notification summary. Report
      // details are read through the normal project-scoped, privacy-aware route.
      const summary =
        notice.kind === 'daily-report' ? { ...notice, body: '예약한 일일 리포트를 생성했습니다.' } : notice
      const entry = { ...summary, id: randomUUID() }
      this.recent = [entry, ...this.recent].slice(0, 40)
      this.push('notification', entry)
      return
    }
    try {
      await deliver(channel, this.config, notice)
    } catch {
      throw new HttpError(422, '알림을 보내지 못했습니다. 채널 설정과 연결 상태를 확인하세요.')
    }
  }
  private async broadcast(notice: Notice) {
    await Promise.allSettled(
      channels.filter((c) => this.config.channels[c].enabled).map((c) => this.send(c, notice)),
    )
  }
  async test(channel: unknown) {
    if (!channels.includes(channel as Channel)) throw new HttpError(422, '채널을 선택하세요.')
    const c = channel as Channel
    if (!this.config.channels[c].enabled) throw new HttpError(422, '채널을 켜고 설정을 먼저 저장하세요.')
    await this.send(c, {
      kind: 'test',
      title: 'Agent Office 테스트 알림',
      body: '이 프로젝트의 알림이 연결되었습니다.',
      created: Date.now(),
    })
  }
  async observe(step: Step) {
    if (this.closed || !answerEnded(step)) return
    const key = JSON.stringify([step.sessionID, step.lot])
    const expired = Date.now() - this.source.retentionDays() * day
    for (const [id, time] of this.answered) {
      if (time >= expired) break
      this.answered.delete(id)
    }
    if (this.answered.has(key)) return
    this.answered.set(key, Date.now())
    if (!channels.some((c) => this.config.channels[c].enabled)) return
    if (step.status === 'succeeded' && this.config.rules.finished) {
      // The existing report reader awaits native message capture, including attachments
      // absent from the live event stream. Read turn records after that checkpoint.
      await this.source.report(localDate(new Date(step.created)))
    }
    if (this.closed) return
    const turn = this.source
      .steps()
      .filter((s) => (s.rootSessionID ?? s.sessionID) === step.sessionID && s.lot === step.lot)
    // A repeated native terminal event after a bridge restart is still the same answer.
    const first = turn.find(answerEnded)
    if (first && first.id !== step.id) return
    const prefix =
      this.source.projectId === 'default' ? '' : '/p/' + encodeURIComponent(this.source.projectId)
    const link = (this.config.linkBase || this.origin) + prefix + '/c/' + encodeURIComponent(step.sessionID)
    const notice = answerNotice(step, turn, this.config, this.source.shareText(), link, (id) => {
      const office = this.files.read('.agent-office/office.json').text
      const parts = office && parseConfig(office).parts
      const part = Array.isArray(parts) && parts.find((p) => isObject(p) && p.id === id)
      return typeof part?.name === 'string' ? part.name : id
    })
    if (notice) await this.broadcast(notice)
  }
  async scheduled(now = new Date()) {
    if (this.closed || this.generating) return
    this.refreshPrivacy(now)
    if (!this.config.schedule.enabled) return
    const two = (n: number) => String(n).padStart(2, '0')
    const date = localDate(now)
    if (
      this.lastReport === date ||
      two(now.getHours()) + ':' + two(now.getMinutes()) < this.config.schedule.time
    )
      return
    this.generating = true
    try {
      const report = await this.source.report(date)
      if (this.closed) return
      const saved = this.archive.save(date, report, this.source.shareText())
      this.lastReport = date
      if (this.config.rules.dailyReport)
        await this.broadcast({
          kind: 'daily-report',
          date,
          created: now.valueOf(),
          title: date + ' 일일 리포트',
          body: markdownReport(saved, this.source.projectId),
        })
    } finally {
      this.generating = false
    }
  }
  private push(event: string, data: unknown) {
    const frame = 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'
    for (const viewer of this.viewers) {
      if (viewer.writableLength >= 65536) viewer.destroy()
      else viewer.write(frame)
    }
  }
  private pushHistory() {
    this.push('notification-history', this.recent)
  }
  private attach(res: ServerResponse) {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    })
    res.write('event: notification-history\ndata: ' + JSON.stringify(this.recent) + '\n\n')
    this.viewers.add(res)
    const timer = setInterval(() => res.write(': heartbeat\n\n'), 20000)
    timer.unref()
    res.once('close', () => {
      clearInterval(timer)
      this.viewers.delete(res)
    })
  }
  async route(req: IncomingMessage, res: ServerResponse, url: URL, admin: boolean) {
    // Prefer the origin observed on authenticated browser requests. Public viewers
    // cannot redirect outgoing links by supplying a Host or proxy header.
    const origin = req.headers?.origin
    if (admin && origin && URL.canParse(origin)) {
      const browser = new URL(origin)
      if (['https:', 'http:'].includes(browser.protocol) && browser.host === req.headers.host)
        this.origin = browser.origin
    }
    if (!this.origin && req.socket?.localAddress && req.socket.localPort) {
      const host = req.socket.localAddress
      this.origin = 'http://' + (host.includes(':') ? '[' + host + ']' : host) + ':' + req.socket.localPort
    }
    const path = url.pathname
    const archive = /^\/api\/notifications\/reports\/(\d{4}-\d{2}-\d{2})$/.exec(path)
    if (archive && req.method === 'GET') {
      const markdown = this.archived(archive[1])
      res.writeHead(200, {
        'content-type': 'text/markdown; charset=utf-8',
        'cache-control': 'no-store',
        'content-disposition': 'attachment; filename="agent-office-' + archive[1] + '.md"',
      })
      res.end(markdown)
      return true
    }
    if (!['/api/notifications', '/api/notifications/test', '/api/notifications/stream'].includes(path))
      return false
    if (path === '/api/notifications/stream' && req.method === 'GET') this.attach(res)
    else {
      if (!admin) throw new HttpError(401, '관리자 로그인이 필요합니다.')
      if (path === '/api/notifications' && req.method === 'GET') json(res, 200, this.settings(), this.etag)
      else if (path === '/api/notifications' && req.method === 'PUT') {
        const result = this.configure(await body(req), req.headers['if-match'])
        json(res, 200, result, this.etag)
      } else if (path === '/api/notifications/test' && req.method === 'POST') {
        await this.test((await body(req)).channel)
        json(res, 200, { sent: true })
      } else throw new HttpError(405, '지원하지 않는 요청입니다.')
    }
    return true
  }
  close() {
    this.closed = true
    clearInterval(this.timer)
    for (const viewer of this.viewers) viewer.end()
    this.viewers.clear()
  }
}
