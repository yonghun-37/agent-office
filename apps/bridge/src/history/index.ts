import { publicStep } from '../artifacts/archive.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { body, HttpError, json } from '../transport.js'
import { reportLibrary } from '../reports/library.js'
import { aggregate } from '../reports/aggregate.js'
import { markdownReport } from '../reports/markdown.js'
import { localDate, midnight, shift } from './dates.js'
import { HistoryStore } from './store.js'
import type { Group } from '../reports/stats.js'

export { HistoryStore } from './store.js'
export { backfillHistory } from './backfill.js'
export async function historyRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  history: HistoryStore,
  requireAdmin: () => void,
  projectId = 'default',
) {
  const path = url.pathname,
    query = url.searchParams
  if (path === '/api/history/settings') {
    requireAdmin()
    if (req.method === 'PUT') history.setRetention((await body(req)).retentionDays)
    else if (req.method !== 'GET') throw new HttpError(405, 'Unsupported method')
    json(res, 200, { retentionDays: history.retentionDays })
    return true
  }
  if (
    path !== '/api/reports' &&
    path !== '/api/stats' &&
    path !== '/api/history' &&
    !path.startsWith('/api/history/')
  )
    return false
  if (req.method !== 'GET') throw new HttpError(405, 'Unsupported method')
  if (path === '/api/history') json(res, 200, { sessions: history.sessions(), deleted: history.deletedConversations() })
  else if (path.startsWith('/api/history/')) {
    const id = decodeURIComponent(path.slice('/api/history/'.length))
    const steps = history.session(id, query.get('lot') ?? undefined).filter((s) => !s.id.startsWith('artifact/'))
    if (!steps.length) throw new HttpError(404, '저장된 조사 기록이 없습니다.')
    const at = query.get('at')
    if (at === null) json(res, 200, { steps: steps.map(publicStep) })
    else {
      if (!/^\d+$/.test(at) || Number(at) > steps.length)
        throw new HttpError(400, '재생할 단계를 확인하세요.')
      json(res, 200, { scene: history.replay(steps, Number(at)), count: steps.length })
    }
  } else if (path === '/api/reports') {
    if (query.get('view') === 'library') {
      json(res, 200, reportLibrary(history.steps(), history.office().parts, created => history.canShareArtifacts(created)))
      return true
    }
    const session = query.get('session')
    const requestedPeriod = query.get('period') ?? 'day'
    if (requestedPeriod !== 'day' && requestedPeriod !== 'week')
      throw new HttpError(400, '리포트 기간을 확인하세요.')
    const steps = session ? history.session(session) : history.steps()
    if (session && !steps.length) throw new HttpError(404, '저장된 조사 기록이 없습니다.')
    const period = session ? 'conversation' : requestedPeriod
    const date = session ? localDate(steps.at(-1)!.created) : query.get('date') ?? localDate(history.now())
    const report = aggregate(steps, date, period)
    if (query.get('format') === 'markdown') {
      const markdown = markdownReport(report, projectId)
      res.writeHead(200, {
        'content-type': 'text/markdown; charset=utf-8',
        'cache-control': 'no-store',
        'content-disposition': 'attachment; filename="agent-office-' + date + '-' + period + '.md"',
      })
      res.end(markdown)
    } else json(res, 200, report)
  } else {
    const from = query.get('from'),
      to = query.get('to'),
      group = query.get('group') ?? 'detail'
    if (!['detail', 'tool', 'equipment', 'agent'].includes(group))
      throw new HttpError(400, '집계 기준을 확인하세요.')
    const start = from ? midnight(from) : history.cutoff(),
      end = to ? shift(midnight(to), 1) : history.now() + 1
    if (start >= end) throw new HttpError(400, '조회 기간을 확인하세요.')
    json(res, 200, {
      rows: history.stats(start, end, group as Group, query.get('equipment') ?? undefined, {
        tool: query.get('tool') ?? undefined,
        server: query.get('server') ?? undefined,
      }).map(({ lastFailure, ...row }) => {
        if (!lastFailure) return { ...row, lastFailure }
        const { message: _, ...failure } = lastFailure
        return { ...row, lastFailure: failure }
      }),
    })
  }
  return true
}
