import { HttpError, object } from '../transport.js'

export const webhooks = ['webhook', 'slack', 'teams'] as const
export const channels = [...webhooks, 'smtp', 'browser'] as const
type Webhook = (typeof webhooks)[number]
export type Channel = (typeof channels)[number]
export type Smtp = {
  enabled: boolean
  host: string
  port: number
  security: 'starttls' | 'tls' | 'plain'
  username: string
  password: string
  from: string
  to: string
}
export interface Settings {
  channels: Record<Webhook, { enabled: boolean; url: string }> & { smtp: Smtp; browser: { enabled: boolean } }
  rules: {
    runError: boolean
    minimumDuration: boolean
    finishedParts: string[]
    runErrorParts: string[]
    finished: boolean
    minutes: number
    dailyReport: boolean
  }
  schedule: { enabled: boolean; time: string }
  linkBase: string
  perMinute: number
}
export function defaults(): Settings {
  return {
    channels: {
      webhook: { enabled: false, url: '' },
      slack: { enabled: false, url: '' },
      teams: { enabled: false, url: '' },
      smtp: {
        enabled: false,
        host: '',
        port: 587,
        security: 'starttls',
        username: '',
        password: '',
        from: '',
        to: '',
      },
      browser: { enabled: true },
    },
    rules: {
      runError: true,
      finished: true,
      minimumDuration: false,
      finishedParts: [],
      runErrorParts: [],
      minutes: 10,
      dailyReport: false,
    },
    schedule: { enabled: false, time: '18:00' },
    linkBase: '',
    perMinute: 6,
  }
}
export function publicSettings(settings: Settings) {
  const { password, ...smtp } = settings.channels.smtp
  const hook = (key: Webhook) => ({
    enabled: settings.channels[key].enabled,
    configured: !!settings.channels[key].url,
  })
  return {
    ...settings,
    channels: {
      webhook: hook('webhook'),
      slack: hook('slack'),
      teams: hook('teams'),
      smtp: { ...smtp, hasPassword: !!password },
      browser: settings.channels.browser,
    },
  }
}
function invalid(): never {
  throw new HttpError(422, '알림 설정값과 채널 주소를 확인하세요.')
}
function bool(value: unknown, old: boolean) {
  if (value === undefined) return old
  return typeof value === 'boolean' ? value : invalid()
}
function number(value: unknown, old: number, min: number, max: number) {
  if (value === undefined) return old
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
    ? value
    : invalid()
}
function str(value: unknown, old: string) {
  if (value === undefined) return old
  return typeof value === 'string' && value.length <= 4096 && !/[\x00-\x1f\x7f]/.test(value)
    ? value
    : invalid()
}
export function updateSettings(value: unknown, prior: Settings): Settings {
  const input = object(value),
    next = structuredClone(prior)
  const c = object(input.channels ?? {}),
    r = object(input.rules ?? {}),
    s = object(input.schedule ?? {})
  for (const key of webhooks) {
    if (!Object.hasOwn(c, key)) continue
    const hook = object(c[key]),
      old = prior.channels[key]
    const url = str(hook.url, old.url),
      enabled = bool(hook.enabled, old.enabled)
    if (url) {
      let parsed
      try {
        parsed = new URL(url)
      } catch {
        invalid()
      }
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash)
        invalid()
    } else if (enabled) invalid()
    next.channels[key] = { url, enabled }
  }
  const b = object(c.browser ?? {})
  next.channels.browser.enabled = bool(b.enabled, prior.channels.browser.enabled)
  if (c.smtp !== undefined) {
    const m = object(c.smtp),
      smtp = next.channels.smtp
    smtp.enabled = bool(m.enabled, smtp.enabled)
    smtp.port = number(m.port, smtp.port, 1, 65535)
    const security = str(m.security, smtp.security)
    if (security !== 'starttls' && security !== 'tls' && security !== 'plain') invalid()
    smtp.security = security
    for (const key of ['host', 'username', 'password', 'from', 'to'] as const)
      smtp[key] = str(m[key], smtp[key])
    const mail = /^[a-zA-Z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-zA-Z0-9.-]+$/
    if (
      (smtp.host && !/^[a-zA-Z0-9.:-]+$/.test(smtp.host)) ||
      (smtp.to && !smtp.to.split(',').every((v) => mail.test(v.trim()))) ||
      (smtp.from && !mail.test(smtp.from)) ||
      (smtp.enabled && !(smtp.to && smtp.host && smtp.from))
    )
      invalid()
    if (!smtp.username) smtp.password = ''
    if (smtp.username && (!smtp.password || smtp.security === 'plain')) invalid()
    const old = prior.channels.smtp
    if (
      smtp.password &&
      m.password === undefined &&
      (old.host !== smtp.host ||
        old.port !== smtp.port ||
        old.username !== smtp.username ||
        old.security !== smtp.security)
    )
      throw new HttpError(422, 'SMTP 연결을 바꾸려면 비밀번호를 다시 입력하세요.')
  }
  for (const key of ['runError', 'finished', 'minimumDuration', 'dailyReport'] as const)
    next.rules[key] = bool(r[key], prior.rules[key])
  // An enabled R9 completion rule always carried a minimum duration.
  if (r.minimumDuration === undefined && r.finished === true && ('toolFailure' in r || 'failurePercent' in r))
    next.rules.minimumDuration = true
  for (const key of ['finishedParts', 'runErrorParts'] as const) {
    const ids = r[key]
    if (ids === undefined) continue
    if (
      !Array.isArray(ids) ||
      ids.length > 256 ||
      !ids.every(
        (id) => typeof id === 'string' && id.length > 0 && id.length <= 256 && !/[\x00-\x1f\x7f]/.test(id),
      )
    )
      invalid()
    next.rules[key] = [...new Set<string>(ids)]
  }
  next.linkBase = str(input.linkBase, prior.linkBase).trim()
  if (next.linkBase) {
    if (!URL.canParse(next.linkBase)) invalid()
    const url = new URL(next.linkBase)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
      invalid()
    next.linkBase = url.href.replace(/\/$/, '')
  }
  next.rules.minutes = number(r.minutes, prior.rules.minutes, 0, 10080)
  next.perMinute = number(input.perMinute, prior.perMinute, 1, 60)
  next.schedule.enabled = bool(s.enabled, prior.schedule.enabled)
  next.schedule.time = str(s.time, prior.schedule.time)
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(next.schedule.time)) invalid()
  return next
}
