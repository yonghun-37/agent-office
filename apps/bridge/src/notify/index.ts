import type { IncomingMessage, ServerResponse } from 'node:http'
import { ProjectFiles } from '@agent-office/opencode-adapter/files'
import type { Step } from '@agent-office/opencode-adapter'
import { body, HttpError, json } from '../transport.js'
import { channels, defaults, publicSettings, updateSettings, type Channel } from './settings.js'
import { deliver, type Notice } from './delivery.js'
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
  private errors = new Map<string, number>()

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
    this.archive.maintain(now, this.source.retentionDays(), this.source.shareText())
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
  threshold() {
    return this.config.rules.failurePercent / 100
  }
  configure(value: unknown, expected = this.etag) {
    const next = updateSettings(value, this.config)
    this.etag = this.files.write(configFile, expected, JSON.stringify(next)).etag
    this.config = next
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
      const message = 'event: notification\ndata: ' + JSON.stringify(summary) + '\n\n'
      for (const viewer of this.viewers) {
        if (viewer.writableLength >= 65536) viewer.destroy()
        else viewer.write(message)
      }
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
    if (this.closed || !channels.some((c) => this.config.channels[c].enabled)) return
    const rules = this.config.rules,
      failed = ['failed', 'cancelled'].includes(step.status ?? '')
    const base = { created: step.created, sessionID: step.rootSessionID ?? step.sessionID, lot: step.lot }
    if (
      rules.runError &&
      (step.kind === 'error' || (failed && ['execution', 'prompt'].includes(step.timelineKind ?? '')))
    ) {
      const now = Date.now()
      for (const [key, time] of this.errors) if (now - time >= 60000) this.errors.delete(key)
      const key = JSON.stringify([step.sessionID, step.lot ?? step.id.split('/')[0]])
      if (this.errors.has(key)) return
      this.errors.set(key, now)
      await this.broadcast({
        ...base,
        kind: 'run-error',
        title: '조사 실행 오류',
        body: step.status === 'cancelled' ? '조사가 중단되었습니다.' : '조사를 완료하지 못했습니다.',
      })
    } else if (rules.toolFailure && step.kind === 'tool.end' && step.status === 'failed' && step.tool) {
      // Count only terminal calls in the same rolling window used for equipment warnings.
      const calls = this.source
        .steps()
        .filter(
          (s) =>
            s.kind === 'tool.end' &&
            s.server === step.server &&
            s.tool === step.tool &&
            s.created >= step.created - day &&
            s.created <= step.created &&
            s.id !== step.id,
        )
      const failures = calls.filter((s) => s.status === 'failed').length
      const rate = (failures + 1) / (calls.length + 1)
      if (rate > this.threshold() && (!calls.length || failures / calls.length <= this.threshold()))
        await this.broadcast({
          ...base,
          tool: step.tool,
          server: step.server,
          kind: 'tool-failure',
          title: '도구 실패율 초과',
          body:
            (step.server ? step.server + ' / ' : '') +
            step.tool +
            ' · 최근 24시간 실패율 ' +
            Math.round(rate * 100) +
            '%',
        })
    } else if (
      rules.finished &&
      step.timelineKind === 'execution' &&
      step.status === 'succeeded' &&
      !step.parentSessionID &&
      (!step.rootSessionID || step.rootSessionID === step.sessionID)
    ) {
      const steps = this.source.steps()
      const start = steps.find(
        (s) =>
          s.sessionID === step.sessionID &&
          (step.lot
            ? s.lot === step.lot && s.timelineKind === 'prompt'
            : s.stepId === step.stepId && s.timelineKind === 'execution') &&
          s.status === 'started',
      )
      if (start && step.created - start.created > rules.minutes * 60000)
        await this.broadcast({
          ...base,
          kind: 'finished',
          title: '조사 완료',
          body: Math.floor((step.created - start.created) / 60000) + '분 동안 진행한 조사가 끝났습니다.',
        })
    }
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
  private attach(res: ServerResponse) {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    })
    res.write(': ready\n\n')
    this.viewers.add(res)
    const timer = setInterval(() => res.write(': heartbeat\n\n'), 20000)
    timer.unref()
    res.once('close', () => {
      clearInterval(timer)
      this.viewers.delete(res)
    })
  }
  async route(req: IncomingMessage, res: ServerResponse, url: URL, admin: boolean) {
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
