// Local opencode plugin. The only package import is erased by the TypeScript loader.
import type { Plugin } from '@opencode-ai/plugin'
import { createHash, randomUUID } from 'node:crypto'

const categories = {
  catalog: ['catalog', 'metadata'],
  glossary: ['glossary', 'term'],
  rag: ['rag', 'doc', 'knowledge'],
  structure: ['bom', 'structure', 'product'],
  sql: ['sql', 'clickhouse', 'query'],
}
type Kind = keyof typeof categories
const builtins: Record<string, Kind> = {
  read: 'rag', webfetch: 'rag', websearch: 'rag',
  list: 'catalog', glob: 'catalog', grep: 'catalog', todowrite: 'catalog', todoread: 'catalog',
  bash: 'sql', edit: 'structure', write: 'structure', patch: 'structure', apply_patch: 'structure', task: 'structure',
}
const flag = (value?: string) => /^(1|true|on|yes)$/i.test(value?.trim() ?? '')
const hash = (...ids: string[]) => createHash('sha256').update(JSON.stringify(ids)).digest('hex')
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

function glob(pattern: string) {
  // Filter valves use shell globs including ?, [abc] and [!abc].
  return '^' + (pattern.match(/\[(?:!|\^)?\]?[^\]]*\]|\*|\?|[\s\S]/g) ?? []).map(token => {
    if (token === '*') return '.*'
    if (token === '?') return '.'
    if (token.length > 1) return token.replace(/^\[!/, '[^')
    return token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }).join('') + '$'
}

function parseRules(value?: string) {
  const rules: { test: RegExp; kind?: Kind; label?: string }[] = []
  try {
    const data: unknown = JSON.parse(value ?? '[]')
    if (!Array.isArray(data)) return rules
    for (const rule of data) {
      if (!rule?.pattern || typeof rule.pattern !== 'string' || typeof rule.tool_kind !== 'string' || !rule.tool_kind.trim()) continue
      try {
        const p = rule.pattern
        rules.push({ test: new RegExp(p.startsWith('re:') ? p.slice(3) : glob(p), 'i'),
          kind: Object.hasOwn(categories, rule.tool_kind) ? rule.tool_kind : undefined,
          label: String(rule.label || '').trim().slice(0, 120) })
      } catch { /* An invalid expression doesn't hide later rules. */ }
    }
  } catch { /* Use built-ins when a valve is malformed. */ }
  return rules
}

const sqlKeyword = /\b(select|insert|update|delete|create|alter|drop|with|show|describe|grant|attach)\b/i
function redact(text: string, limit: number) {
  return text.slice(0, 2048)
    .replace(/(\w+:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[redacted]@')
    .replace(/\b(?:Bearer\s+\S+|Basic\s+\S+|sk-[\w-]+|gh[pousr]_[\w]+|eyJ[\w-]+\.[\w-]+\.[\w-]+)/gi, '[redacted]')
    .replace(/((?:authorization|api[-_]?key|token|secret(?:[-_]access[-_]key)?|password|passwd|cookie)["']?\s*[:=]\s*)[\s\S]*/i, '$1[redacted]')
    .replace(/\s+/g, ' ').trim().slice(0, limit)
}

function publicArtifact(kind: Kind | undefined, label: string, args: unknown, includeSql: boolean) {
  const artifact: { kind: string; title: string; items?: string[]; sql?: string } = { kind: kind ?? 'tool', title: label.slice(0, 100) }
  if (!isRecord(args)) return artifact
  const keys = Object.keys(args).slice(0, 6).filter(key => /^[\p{L}\p{N}_.-]{1,32}$/u.test(key))
  if (keys.length) artifact.items = ['인자 · ' + keys.join(', ').slice(0, 110)]
  if (includeSql && kind === 'sql') {
    const sql = [args.sql, args.query, args.statement].find(s => typeof s === 'string' && sqlKeyword.test(s.slice(0, 512)))
    if (typeof sql === 'string') artifact.sql = redact(sql.slice(0, 2048).replace(/'(?:''|\\.|[^'\\])*(?:'|$)|\/\*[\s\S]*?(?:\*\/|$)|--[^\n]*|#[^\n]*/g, '?'), 250)
  }
  return artifact
}

type End = 'succeeded' | 'failed' | 'cancelled'
type ToolInput = { sessionID: string; tool: string; callID: string }
type Call = { fields: { step_id: string; tool_call_id: string; tool_name: string; tool_kind?: Kind; artifact: ReturnType<typeof publicArtifact> }; label: string; done: boolean }
type Lot = {
  session: string
  prompt: string
  id: string
  calls: Map<string, Call>
  taskAliases: Map<string, string>
  assistant?: { id: string; text: boolean; tools: boolean }
  childMessages: Map<string, string>
  explicitTask?: string
  queued: boolean
  overflow?: boolean
  answer: boolean
}

function transport(url: string) {
  const queue: { body: string; terminal: boolean }[] = []
  let worker: Promise<void> | undefined
  async function drain() {
    while (queue.length) {
      const { body } = queue.shift()!
      try {
        const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body, signal: AbortSignal.timeout(750), redirect: 'error' })
        await response.body?.cancel()
      } catch { /* Best effort, including timeouts. Never log event contents. */ }
    }
    worker = undefined
  }
  return {
    enqueue(event: object, terminal: boolean) {
      if (queue.length >= 128) {
        if (!terminal) return
        // Keep a closing turn even if intermediate tool updates have to be shed.
        const index = queue.findIndex(item => !item.terminal)
        if (index < 0) return
        queue.splice(index, 1)
      }
      queue.push({ body: JSON.stringify(event), terminal })
      worker ??= Promise.resolve().then(drain)
    },
    async dispose() {
      if (!worker) return
      // CLI teardown can otherwise exit between the answer and terminal POST.
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([worker, new Promise<void>(resolve => { timer = setTimeout(resolve, 800) })])
      clearTimeout(timer)
      queue.length = 0
    },
  }
}

const agentOffice: Plugin = async () => {
  const env = process.env
  if (env.AGENT_OFFICE_ENABLED !== undefined && !flag(env.AGENT_OFFICE_ENABLED)) return {}
  const sender = transport((env.AGENT_OFFICE_COLLECTOR_URL || 'http://127.0.0.1:8790').replace(/\/+$/, '') + '/events')
  const rules = parseRules(env.AGENT_OFFICE_TOOL_KIND_MAP)
  const includeSql = flag(env.AGENT_OFFICE_INCLUDE_SQL_TEXT)
  const preview = flag(env.AGENT_OFFICE_INCLUDE_RESULT_PREVIEW)
  const label = env.AGENT_OFFICE_AGENT_LABEL?.trim().slice(0, 120) || '사용자 질문 분석'
  let servers: { id: string; prefix: string }[] = []
  // opencode accepts another user message while a tool from the previous one is running.
  const sessions = new Map<string, Lot[]>()
  const children = new Map<string, Lot | undefined>()

  function emit(lot: Lot, type: string, status: string, label: string, fields: Record<string, unknown> = {}) {
    sender.enqueue({ schema_version: 1, event_id: randomUUID(), run_id: lot.id, session_id: lot.session,
      agent_id: 'opencode', role: 'analyst', step_id: type, step_type: type, status, label,
      parent_step_id: type === 'turn' ? undefined : 'turn', occurred_at: new Date().toISOString(), ...fields }, type === 'turn' && status !== 'started')
  }
  function answer(lot: Lot) {
    if (lot.answer) return
    lot.answer = true
    emit(lot, 'thinking', 'succeeded', '질문 해석', { stage: 1 })
    emit(lot, 'thinking', 'succeeded', '근거 검토', { stage: 6, step_id: 'verdict-review' })
    emit(lot, 'answer', 'started', '답변 정리', { stage: 7 })
  }
  function close(lot: Lot, status: End) {
    for (const call of lot.calls.values()) {
      if (!call.done) emit(lot, 'tool', status === 'failed' ? 'failed' : 'cancelled', call.label, call.fields)
    }
    if (status === 'succeeded') answer(lot)
    if (lot.answer) emit(lot, 'answer', status, '분석 결과 보고', { stage: 7 })
    else emit(lot, 'thinking', status, '질문 해석', { stage: 1 })
    emit(lot, 'turn', status, status === 'succeeded' ? '답변 전달' : '분석 종료', { stage: status === 'succeeded' ? 7 : undefined })
    const turns = sessions.get(lot.session)!
    turns.shift()
    if (!turns.length) sessions.delete(lot.session)
    for (const [child, owner] of children) if (owner === lot) children.set(child, undefined)
  }
  function mapping(name: string) {
    const server = servers.find(entry => name.startsWith(entry.prefix))
    const alias = server && server.id + ':' + name.slice(server.prefix.length)
    for (const rule of rules) {
      if (rule.test.test(name) || (alias && rule.test.test(alias))) return { kind: rule.kind, label: rule.label || name.slice(0, 120) }
    }
    const kind = Object.hasOwn(builtins, name) ? builtins[name] :
      (Object.keys(categories) as Kind[]).find(k => categories[k].some(word => name.toLowerCase().includes(word))) ??
      (server ? 'catalog' : undefined)
    return { kind, label: name.slice(0, 120) }
  }
  const owner = (session: string) => children.get(session) ?? sessions.get(session)?.[0]
  function tool(input: ToolInput, args: unknown, end?: End, texts: string[] = [], afterHook = false) {
    const lot = owner(input.sessionID)
    if (!lot || !input.callID || !input.tool?.trim()) return
    const callID = input.tool === 'task' ? lot.taskAliases.get(input.callID) ?? input.callID : input.callID
    if (input.sessionID === lot.session && callID !== input.callID) lot.explicitTask = callID
    const message = input.sessionID === lot.session ? lot.assistant?.id : lot.childMessages.get(input.sessionID)
    const key = JSON.stringify([input.sessionID, message, callID])
    let call = lot.calls.get(key)
    if (!call) {
      if (afterHook) return // An old call may finish after cancellation.
      if (lot.assistant && input.sessionID === lot.session) lot.assistant.tools = true
      const { kind, label } = mapping(input.tool)
      call = { label, done: false, fields: {
        step_id: 'tool-' + hash(lot.id, key), tool_name: input.tool.slice(0, 128), tool_call_id: callID.slice(0, 128),
        tool_kind: kind, artifact: publicArtifact(kind, label, args, includeSql),
      } }
      lot.calls.set(key, call)
      emit(lot, 'tool', 'started', label, { ...call.fields, summary: '도구 실행 요청' })
    }
    if (!end || call.done) return
    call.done = true
    const first = texts[0]?.slice(0, 2048)
    const snippet = preview && first && !sqlKeyword.test(first) && !/data:/i.test(first) && redact(first, 120)
    const summary = '결과 텍스트 ' + texts.reduce((sum, s) => sum + s.length, 0) + '자' + (snippet ? ' · ' + snippet : '')
    emit(lot, 'tool', end, call.label, { ...call.fields, summary })
  }
  function child(id: unknown, parent: string) {
    const lot = owner(parent)
    if (typeof id === 'string' && id && id !== parent && id !== lot?.session) children.set(id, lot)
  }
  const errorEnd = (name?: string) => name === 'MessageAbortedError' ? 'cancelled' : 'failed'
  const safe = <T extends unknown[]>(fn: (...args: T) => void) => async (...args: T) => {
    try { fn(...args) } catch { /* Malformed observations cannot interrupt opencode. */ }
  }
  return {
    config: safe(config => {
      servers = Object.keys(config.mcp ?? {}).map(id => ({ id, prefix: id.replace(/[^a-zA-Z0-9_-]/g, '_') + '_' }))
        .sort((a, b) => b.prefix.length - a.prefix.length)
    }),
    'chat.message': safe(({ sessionID }, { message, parts }) => {
      if (!message.id || children.has(sessionID) || (parts?.length && parts.every(p => p.type === 'text' && p.synthetic))) return
      const turns = sessions.get(sessionID) ?? []
      if (turns.some(turn => turn.prompt === message.id)) return
      const lot: Lot = { session: sessionID, prompt: message.id, id: 'opencode-' + hash(sessionID, message.id),
        calls: new Map(), taskAliases: new Map(), childMessages: new Map(), queued: turns.length > 0, answer: false }
      turns.push(lot)
      sessions.set(sessionID, turns)
      emit(lot, 'turn', 'started', label, { stage: 1 })
      emit(lot, 'thinking', 'running', '질문 해석', { stage: 1 })
    }),
    'tool.execute.before': safe((input, { args }) => {
      if (input.tool === 'task') child(args?.task_id, input.sessionID)
      tool(input, args)
    }),
    'tool.execute.after': safe((input, result) => {
      // The V1 MCP wrapper passes the raw CallToolResult here, before text normalization.
      if (!result) return // Failed explicit subtasks publish their error in the following part.
      const raw = result as typeof result & { isError?: boolean; content?: { type: string; text?: string }[] }
      const texts = typeof raw.output === 'string' ? [raw.output] :
        (raw.content ?? []).flatMap(item => item.type === 'text' && typeof item.text === 'string' ? [item.text] : [])
      const failed = raw.isError || (input.tool === 'bash' && typeof raw.metadata?.exit === 'number' && raw.metadata.exit !== 0)
      tool(input, input.args, failed ? 'failed' : 'succeeded', texts, true)
    }),
    event: safe(({ event }) => {
      switch (event.type) {
        case 'session.created':
        case 'session.updated': {
          const { info } = event.properties
          if (info.parentID) child(info.id, info.parentID)
          break
        }
        case 'message.updated': {
          const { info } = event.properties
          if (info.role !== 'assistant' || info.summary) break
          if (children.has(info.sessionID)) {
            children.get(info.sessionID)?.childMessages.set(info.sessionID, info.id)
            break
          }
          const turns = sessions.get(info.sessionID)
          const lot = turns?.find(turn => turn.prompt === info.parentID)
          if (!turns || !lot) break
          // A new parentID is the boundary between queued prompts in this session.
          while (turns[0] !== lot) close(turns[0], turns[0].answer ? 'succeeded' : 'cancelled')
          lot.queued = false
          if (lot.assistant?.id !== info.id) {
            lot.assistant = { id: info.id, text: false, tools: false }
            lot.overflow = false
          }
          if (info.error) close(lot, errorEnd(info.error.name))
          else if (info.finish === 'stop' && lot.assistant.text && !lot.assistant.tools) answer(lot)
          break
        }
        case 'message.part.updated': {
          const { part } = event.properties
          const lot = owner(part.sessionID)
          if (!lot) break
          if (lot.session === part.sessionID) {
            if (!lot.assistant || lot.assistant.id !== part.messageID) break
            // Some models write a preamble and then call tools in the same message.
            if (part.type === 'text' && !part.synthetic) lot.assistant.text = true
          } else if (lot.childMessages.has(part.sessionID) && lot.childMessages.get(part.sessionID) !== part.messageID) break
          if (part.type !== 'tool') break
          const state = part.state
          if (state.status === 'pending') break
          if (part.tool === 'task') {
            lot.taskAliases.set(part.id, part.callID)
            if (state.status === 'running') child(state.metadata?.sessionId, part.sessionID)
          }
          // handleSubtask's interrupt branch uses a literal error and no assistant.error.
          const explicitAbort = part.sessionID === lot.session && part.tool === 'task' && lot.explicitTask === part.callID &&
            state.status === 'error' && state.error === 'Cancelled'
          const end = state.status === 'completed' ? 'succeeded' : state.status === 'error' ?
            (explicitAbort || state.metadata?.interrupted ? 'cancelled' : 'failed') : undefined
          tool({ sessionID: part.sessionID, tool: part.tool, callID: part.callID }, state.input, end,
            state.status === 'completed' ? [state.output] : state.status === 'error' ? [state.error] : [])
          if (explicitAbort) close(lot, 'cancelled')
          break
        }
        case 'session.error':
        case 'session.deleted':
        case 'session.status':
        case 'session.idle': {
          const session = event.type === 'session.deleted' ? event.properties.info.id : event.properties.sessionID
          if (!session) break
          if (children.has(session)) {
            if (event.type === 'session.idle' || event.type === 'session.deleted' ||
                (event.type === 'session.status' && event.properties.status.type === 'idle')) children.delete(session)
            break
          }
          const turns = sessions.get(session)
          if (!turns?.length) break
          const lot = turns[0]
          if (event.type === 'session.error') {
            const name: string | undefined = event.properties.error?.name
            // The processor can compact and retry a context overflow before idle.
            if (name === 'ContextOverflowError') lot.overflow = true
            else close(lot, errorEnd(name))
          } else if (event.type !== 'session.status' || event.properties.status.type === 'idle') {
            close(lot, event.type === 'session.deleted' || lot.queued ? 'cancelled' : lot.overflow ? 'failed' : 'succeeded')
            while (turns.length) close(turns[0], 'cancelled')
          }
          break
        }
      }
    }),
    dispose: sender.dispose,
  }
}

export default agentOffice
