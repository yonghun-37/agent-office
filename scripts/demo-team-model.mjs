import { partTeamMembers } from '@agent-office/world/part-team'

const teams = ['cpkg', 'spkg'].map(id => partTeamMembers({ id, name: id, lineIds: [id] }))
const assignments = {
  process: { name: 'plant_clickhouse_clickhouse_query', args: {
    sql: 'SELECT observed_date, SUM(tested_units) AS tested, SUM(pass_units) AS passed FROM fab.yield_summary GROUP BY observed_date ORDER BY observed_date DESC',
  } },
  equipment: { name: 'plant_docs_doc_search', args: { query: '이상', top_k: 1 } },
  quality: { name: 'plant_clickhouse_clickhouse_query', args: {
    sql: 'SELECT anomaly_code, SUM(event_count) AS count FROM fab.anomaly_mart GROUP BY anomaly_code ORDER BY anomaly_code',
  } },
  data: { name: 'plant_catalog_catalog_table', args: { fqn: 'fab.yield_summary' } },
}

function report(role, content) {
  let result
  try { result = JSON.parse(content) } catch { return '조회 결과를 확인할 수 없습니다.' }
  if (!result?.synthetic) return '데모 자료를 확인할 수 없습니다.'
  if (role === 'data') return `${result.fqn} 카탈로그에 기록된 적재 지연은 ${result.freshness_hours}시간입니다.`
  if (role === 'equipment') return '참조 문서: ' + result.hits.map(hit => hit.path).join(', ')
  if (role === 'quality') return '합성 이상 코드별 집계: ' + result.rows.map(r => `${r.anomaly_code} ${r.count}건`).join(', ')
  return '합성 검사 수율: ' + result.rows.map(r => `${r.observed_date} ${r.passed}/${r.tested}`).join(', ')
}

// This provider only chooses native calls and interprets their real results.
// OpenCode runs each worker and delivers its report back to the leader's inbox.
export function demoTeamReply(messages, tools, finalText) {
  const names = tools.map(tool => tool.function?.name)
  const latestUser = messages.findLast(m => m.role === 'user')?.content
  if (typeof latestUser !== 'string') return
  const child = /^(?:You are a subagent spawned by another session\.\n)?담당: (?:cpkg|spkg)-(process|equipment|quality|data)\n/.exec(latestUser)
  if (child && !names.includes('subagent')) {
    const task = assignments[child[1]]
    const result = messages.findLast(m => m.role === 'tool')
    if (result) return { content: report(child[1], result.content) }
    if (names.includes(task.name)) return { calls: [task] }
    return { content: '담당 조회 도구를 사용할 수 없습니다.' }
  }
  const delegate = tools.find(tool => tool.function?.name === 'subagent')?.function
  if (!delegate) return
  const turn = messages.slice(messages.findLastIndex(m => m.role === 'user' && !/^<subagent sessionID=/.test(m.content)))
  const started = turn.some(m => m.role === 'assistant' && m.tool_calls?.some(call => call.function.name === 'subagent'))
  const reports = new Map()
  for (const message of turn.slice(1)) {
    if (message.role !== 'user') continue
    for (const match of message.content.matchAll(/<subagent sessionID="([^"]+)" state="(completed|error|failed|cancelled)"[^>]*>\s*([\s\S]*?)\s*<\/subagent>/g))
      reports.set(match[1], match[2] === 'completed' ? match[3] : '담당 조회가 완료되지 않았습니다.')
  }
  // These names come from OpenCode's permission-filtered subagent tool description.
  const partLeads = [...(delegate.description ?? '').matchAll(/^- ((?:cpkg|spkg)-lead):/gm)].map(match => match[1])
  if (partLeads.length) {
    if (!started) {
      const request = turn[0].content
      const preferred = /hbm|s[.\s-]?pkg|고대역폭|적층|스택/i.test(request) ? 'spkg-lead' : 'cpkg-lead'
      const agent = partLeads.includes(preferred) ? preferred : partLeads[0]
      return { calls: [{ name: 'subagent', args: { agent, description: '담당 파트 조사', prompt: request } }] }
    }
    if (!reports.size) return { content: '' }
    return { content: finalText ?? '담당 파트의 조사 결과입니다.\n' + [...reports.values()].join('\n') }
  }
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n')
  const team = teams.find(([lead]) => lead.delegateIds.every(id => system.includes(id)))
  if (!team) return
  if (!started) return { calls: team.slice(1).map(member => ({
    name: 'subagent', args: { agent: member.id, description: member.description,
      prompt: `담당: ${member.id}\n${member.description} 자료에서 다음 질문의 근거를 확인하세요.\n${latestUser}` },
  })) }
  // Launch acknowledgements are asynchronous. An empty stop yields to the next
  // native completion report without publishing a premature answer in chat.
  if (reports.size < team.length - 1) return { content: '' }
  return { content: finalText ?? '네 담당자의 조사 결과입니다.\n' + [...reports.values()].join('\n') }
}
