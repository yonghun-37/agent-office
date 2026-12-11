import { failureText } from '@agent-office/opencode-adapter/failure'
import type { Report } from './aggregate.js'

// Content arrives from users and upstream agents. Escape it as plain Markdown text.
function plain(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\\`*_{}\[\]()#+|!~]/g, '\\$&')
    .replace(/\s+/g, ' ')
    .trim()
}
export function markdownReport(report: Report, projectId: string) {
  const link = (session: string, lot?: string, at?: number) => {
    const query = new URLSearchParams()
    if (lot) query.set('lot', lot)
    if (at !== undefined) query.set('time', String(at))
    return (
      '[다시 보기](/p/' +
      encodeURIComponent(projectId) +
      '/replay/' +
      encodeURIComponent(session) +
      (query.size ? '?' + query : '') +
      ')'
    )
  }
  const sections: [string, string[]][] = [
    [
      '질문',
      report.questions.map((q) => plain(q.text ?? '비공개 질문') + ' ' + link(q.session, q.lot, q.at)),
    ],
    ['조사 LOT', report.lots.map((l) => plain(l.lot ?? l.session) + ' ' + link(l.session, l.lot, l.started))],
    [
      '에이전트 작업량',
      report.agents.map(
        (a) =>
          plain(a.agent) +
          ' · 단계 ' +
          a.steps +
          '개 · 도구 호출 ' +
          a.calls +
          '회 ' +
          a.sessions.map((s) => link(s)).join(' '),
      ),
    ],
    [
      '결론',
      report.conclusions.map((c) => plain(c.text ?? '비공개 결론') + ' ' + link(c.session, c.lot, c.at)),
    ],
    [
      '산출물',
      (report.artifacts ?? []).map((group) =>
        group.artifacts.map((item) => plain(item.name)).join(', ') + ' ' + link(group.session)),
    ],
    [
      '실패와 중단',
      report.failures.map(
        (f) =>
          plain(failureText(f.failure ?? (f.status === 'cancelled' ? 'cancelled' : 'unknown'))) + ' ' +
          link(f.session, f.lot, f.at),
      ),
    ],
    [
      '오래 걸린 조사',
      report.longest.map(
        (l) =>
          plain(l.lot ?? l.session) +
          ' · ' +
          Math.round(l.durationMs / 1000) +
          '초 ' +
          link(l.session, l.lot, l.ended),
      ),
    ],
  ]
  return (
    [
      '# ' + (report.period === 'conversation' ? '대화' : report.period === 'week' ? '주간' : '일일') + ' 리포트 · ' + report.date,
      ...sections.flatMap(([title, rows]) => [
        '## ' + title,
        rows.length ? rows.map((r) => '- ' + r).join('\n') : '기록 없음',
      ]),
    ].join('\n\n') + '\n'
  )
}
