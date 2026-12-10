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

function displayText(value: string, limit: number) {
  const clean = value.slice(0, 2048).replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()
  return Array.from(clean).slice(0, limit).join('')
}

function glob(pattern: string) {
  // Tool classification rules use shell globs including ?, [abc] and [!abc].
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
          label: displayText(String(rule.label || ''), 80) })
      } catch { /* An invalid expression doesn't hide later rules. */ }
    }
  } catch { /* Use built-ins when a rule is malformed. */ }
  return rules
}

// Only short descriptions from task/todowrite, or verified built-in path titles,
// can reach label fields. Arbitrary tool result titles may contain entire outputs.
function publicLabel(value: unknown, privateLabels?: Set<string>) {
  if (typeof value !== 'string') return
  const clean = displayText(value, 2048)
  // Discard labels containing code, command lines, query text, or credentials.
  if (!clean || /[`$|;&<>{}=\\]|:\/\/|\b(?:Bearer|Basic|sk-|gh[pousr]_|eyJ[\w-]+\.)/i.test(clean) ||
    /\b(?:select|insert\s+into|delete\s+from|update\s+\S+\s+set|(?:create|drop|alter|truncate)\s+(?:table|view|database)|with\s+\w+\s+as|show\s+(?:tables|databases|columns|create|grants)|describe\s+\S+|grant\s+\S+\s+on)\b/i.test(clean) ||
    /\b(?:bash|sh|sudo|cat|curl|wget|echo|rm|chmod|python\d*|node|npm|git|ls|grep|sed|awk)\s+\S+/i.test(clean) ||
    /\b(?:api[-_]?key|token|secret|password|passwd|authorization|cookie)\s*:/i.test(clean)) return
  const label = Array.from(clean).slice(0, 80).join('')
  return privateLabels?.has(hash(label)) ? undefined : label
}

function fileTitle(tool: string, args: unknown, title: unknown, privateLabels: Set<string>) {
  if (!isRecord(args) || typeof title !== 'string') return
  const path = tool === 'glob' ? args.path : ['read', 'edit', 'write'].includes(tool) ? args.filePath : undefined
  const prefix = tool + ' '
  const name = title.toLowerCase().startsWith(prefix) ? title.slice(prefix.length) : title
  if (typeof path !== 'string' || !/^[\p{L}\p{N}_.-]+(?:\/[\p{L}\p{N}_.-]+)*$/u.test(name) ||
      name.split('/').some(part => part === '..') || !(path === name || path.endsWith('/' + name))) return
  return publicLabel(name, privateLabels)
}

function todoProgress(args: unknown, shareLabels: boolean, privateLabels: Set<string>) {
  if (!isRecord(args) || !Array.isArray(args.todos)) return
  const todos = args.todos.filter(isRecord)
  const titles = shareLabels ? todos.slice(0, 6).map(item => publicLabel(item.content, privateLabels)).filter((s): s is string => !!s) : []
  return { total: todos.length, completed: todos.filter(item => item.status === 'completed').length,
    ...(titles.length ? { titles } : {}) }
}

function publicArtifact(kind: Kind | undefined, label: string, args: unknown) {
  const artifact: { kind: string; title: string; items?: string[] } = { kind: kind ?? 'tool', title: label }
  if (!isRecord(args)) return artifact
  const keys = Object.keys(args).slice(0, 6).filter(key => /^[\p{L}\p{N}_.-]{1,32}$/u.test(key))
  if (keys.length) artifact.items = ['인자 · ' + keys.join(', ').slice(0, 110)]
  return artifact
}

type End = 'succeeded' | 'failed' | 'cancelled'
type ToolInput = { sessionID: string; tool: string; callID: string }
type Call = {
  session: string
  backgroundChild?: string
  fields: {
    step_id: string; parent_step_id: string; tool_call_id: string; tool_name: string; tool_kind?: Kind
    mcp_server?: string; subagent_type?: string; todo_progress?: ReturnType<typeof todoProgress>
    artifact: ReturnType<typeof publicArtifact>
  }
  label: string
  done: boolean
}
type Lot = {
  session: string
  prompt: string
  privateLabels: Set<string>
  id: string
  calls: Map<string, Call>
  taskAliases: Map<string, string>
  assistant?: { id: string; text: boolean; tools: boolean }
  childMessages: Map<string, string>
  childSteps: Map<string, string>
  idleChildren: Set<string>
  awaitingJobs?: boolean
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
  const shareLabels = env.AGENT_OFFICE_SHARE_LABELS === undefined || flag(env.AGENT_OFFICE_SHARE_LABELS)
  const label = displayText(env.AGENT_OFFICE_AGENT_LABEL ?? '', 80) || '사용자 질문 분석'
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
  function finish(lot: Lot, status: End) {
    for (const call of lot.calls.values()) {
      if (!call.done) emit(lot, 'tool', status === 'failed' ? 'failed' : 'cancelled', call.label, call.fields)
    }
    if (status === 'succeeded') answer(lot)
    if (lot.answer) emit(lot, 'answer', status, '분석 결과 보고', { stage: 7 })
    else emit(lot, 'thinking', status, '질문 해석', { stage: 1 })
    emit(lot, 'turn', status, status === 'succeeded' ? '답변 전달' : '분석 종료', { stage: status === 'succeeded' ? 7 : undefined })
    for (const [child, owner] of children) if (owner === lot) {
      if (lot.idleChildren.has(child)) children.delete(child)
      else children.set(child, undefined)
    }
  }
  const activeJobs = (lot: Lot) => [...lot.calls.values()].some(call => call.backgroundChild && !call.done)
  function close(lot: Lot, status: End) {
    const turns = sessions.get(lot.session)!
    turns.shift()
    if (!turns.length) sessions.delete(lot.session)
    if (status === 'succeeded' && activeJobs(lot)) lot.awaitingJobs = true
    else finish(lot, status)
  }
  function mapping(name: string) {
    const server = servers.find(entry => name.startsWith(entry.prefix))
    const alias = server && server.id + ':' + name.slice(server.prefix.length)
    for (const rule of rules) {
      if (rule.test.test(name) || (alias && rule.test.test(alias))) return { server, kind: rule.kind, label: rule.label || displayText(name, 80) }
    }
    const kind = Object.hasOwn(builtins, name) ? builtins[name] :
      (Object.keys(categories) as Kind[]).find(k => categories[k].some(word => name.toLowerCase().includes(word))) ??
      (server ? 'catalog' : undefined)
    return { server, kind, label: displayText(name, 80) }
  }
  const owner = (session: string) => children.get(session) ?? sessions.get(session)?.[0]
  function tool(input: ToolInput, args: unknown, update: {
    end?: End; textLength?: number; afterHook?: boolean; title?: unknown; childID?: unknown; background?: boolean
  } = {}) {
    const lot = owner(input.sessionID)
    if (!lot || !input.callID || !input.tool?.trim()) return
    const callID = input.tool === 'task' ? lot.taskAliases.get(input.callID) ?? input.callID : input.callID
    if (input.sessionID === lot.session && callID !== input.callID) lot.explicitTask = callID
    const message = input.sessionID === lot.session ? lot.assistant?.id : lot.childMessages.get(input.sessionID)
    const key = JSON.stringify([input.sessionID, message, callID])
    let call = lot.calls.get(key)
    if (!call) {
      if (update.afterHook) return // An old call may finish after cancellation.
      if (lot.assistant && input.sessionID === lot.session) lot.assistant.tools = true
      const { kind, label: fallback, server } = mapping(input.tool)
      const task = input.tool === 'task' && isRecord(args) ? args : undefined
      const description = task?.description === task?.prompt ? undefined : task?.description
      const label = (shareLabels && (publicLabel(description, lot.privateLabels) ??
        fileTitle(input.tool, args, update.title, lot.privateLabels))) || fallback
      const agent = task?.subagent_type
      call = { session: input.sessionID, label, done: false, fields: {
        parent_step_id: lot.childSteps.get(input.sessionID) ?? 'turn',
        mcp_server: server ? displayText(server.id, 128) || undefined : undefined,
        subagent_type: typeof agent === 'string' && /^[\p{L}\p{N}_.\/-]{1,128}$/u.test(agent) ? agent : undefined,
        todo_progress: input.tool === 'todowrite' ? todoProgress(args, shareLabels, lot.privateLabels) : undefined,
        step_id: 'tool-' + hash(lot.id, key), tool_name: input.tool.slice(0, 128), tool_call_id: callID.slice(0, 128),
        tool_kind: kind, artifact: publicArtifact(kind, label, args),
      } }
      lot.calls.set(key, call)
      emit(lot, 'tool', 'started', label, { ...call.fields, summary: '도구 실행 요청' })
    }
    if (input.tool === 'task') {
      if (update.background && typeof update.childID === 'string') call.backgroundChild = update.childID
      child(update.childID ?? (isRecord(args) ? args.task_id : undefined), input.sessionID, call.fields.step_id)
    }
    if (!update.end || call.done || (call.backgroundChild && update.end === 'succeeded')) return
    call.done = true
    if (shareLabels) {
      call.label = fileTitle(input.tool, args, update.title, lot.privateLabels) ?? call.label
      call.fields.artifact.title = call.label
    }
    emit(lot, 'tool', update.end, call.label, { ...call.fields, summary: '결과 텍스트 ' + (update.textLength ?? 0) + '자' })
  }
  function child(id: unknown, parent: string, step?: string) {
    const lot = owner(parent)
    if (typeof id !== 'string' || !id || id === parent || id === lot?.session) return
    // session.created identifies the LOT. task metadata identifies the exact
    // delegation, including concurrent calls to the same subagent type.
    if (step || !children.has(id)) children.set(id, lot)
    if (!lot) return
    if (step) lot.childSteps.set(id, step)
    else if (!lot.childSteps.has(id)) {
      const tasks = [...lot.calls.values()].filter(call => !call.done && call.session === parent && call.fields.tool_name === 'task')
      if (tasks.length === 1) lot.childSteps.set(id, tasks[0].fields.step_id)
    }
  }
  function finishJob(id: string, status: End, parent?: string) {
    const lot = children.get(id)
    if (!lot) return
    for (const call of lot.calls.values()) {
      if (call.done || call.backgroundChild !== id || (parent && call.session !== parent)) continue
      call.done = true
      emit(lot, 'tool', status, call.label, call.fields)
    }
    if (lot.awaitingJobs && !activeJobs(lot)) finish(lot, 'succeeded')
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
      if (parts?.length && parts.every(part => part.type === 'text' && part.synthetic)) {
        // Only read opencode's job envelope. Never retain or serialize its body.
        for (const part of parts) {
          if (part.type !== 'text') continue
          const job = /^<task id="([\w-]{1,128})" state="(completed|error)">\n/.exec(part.text.slice(0, 200))
          if (job) finishJob(job[1], job[2] === 'completed' ? 'succeeded' : 'failed', sessionID)
        }
        return
      }
      if (!message.id) return
      const privateLabels = children.get(sessionID)?.privateLabels ?? new Set<string>()
      if (shareLabels) {
        // Compare the displayed form by hash. Prompt text never enters the LOT or queue.
        for (const part of parts ?? []) {
          const texts = part.type === 'subtask' ? [part.description, part.prompt] : part.type === 'text' ? [part.text] : []
          for (const text of texts) {
            const candidate = publicLabel(text)
            if (candidate) privateLabels.add(hash(candidate))
          }
        }
      }
      if (children.has(sessionID)) return
      const turns = sessions.get(sessionID) ?? []
      if (turns.some(turn => turn.prompt === message.id)) return
      const lot: Lot = { session: sessionID, prompt: message.id, privateLabels, id: 'opencode-' + hash(sessionID, message.id),
        calls: new Map(), taskAliases: new Map(), childMessages: new Map(), childSteps: new Map(), idleChildren: new Set(),
        queued: turns.length > 0, answer: false }
      turns.push(lot)
      sessions.set(sessionID, turns)
      emit(lot, 'turn', 'started', label, { stage: 1 })
      emit(lot, 'thinking', 'running', '질문 해석', { stage: 1 })
    }),
    'tool.execute.before': safe((input, { args }) => {
      tool(input, args)
    }),
    'tool.execute.after': safe((input, result) => {
      // The V1 MCP wrapper passes the raw CallToolResult here, before text normalization.
      if (!result) return // Failed explicit subtasks publish their error in the following part.
      const raw = result as typeof result & { isError?: boolean; content?: { type: string; text?: string }[] }
      const texts = typeof raw.output === 'string' ? [raw.output] :
        (raw.content ?? []).flatMap(item => item.type === 'text' && typeof item.text === 'string' ? [item.text] : [])
      const failed = raw.isError || (input.tool === 'bash' && typeof raw.metadata?.exit === 'number' && raw.metadata.exit !== 0)
      tool(input, input.args, { end: failed ? 'failed' : 'succeeded', afterHook: true,
        title: raw.title, childID: raw.metadata?.sessionId, background: raw.metadata?.background === true,
        textLength: texts.reduce((sum, text) => sum + text.length, 0) })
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
          }
          // handleSubtask's interrupt branch uses a literal error and no assistant.error.
          const explicitAbort = part.sessionID === lot.session && part.tool === 'task' && lot.explicitTask === part.callID &&
            state.status === 'error' && state.error === 'Cancelled'
          const end = state.status === 'completed' ? 'succeeded' : state.status === 'error' ?
            (explicitAbort || state.metadata?.interrupted ? 'cancelled' : 'failed') : undefined
          tool({ sessionID: part.sessionID, tool: part.tool, callID: part.callID }, state.input, {
            end, background: state.metadata?.background === true, title: state.status === 'error' ? undefined : state.title, childID: state.metadata?.sessionId,
            textLength: state.status === 'completed' ? state.output.length : state.status === 'error' ? state.error.length : 0,
          })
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
            const lot = children.get(session)
            if (event.type === 'session.deleted') {
              finishJob(session, 'cancelled')
              children.delete(session)
            } else if (event.type === 'session.idle' || (event.type === 'session.status' && event.properties.status.type === 'idle')) {
              if (lot) lot.idleChildren.add(session)
              else children.delete(session)
            } else if (event.type === 'session.status') lot?.idleChildren.delete(session)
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
