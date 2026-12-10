// Local opencode plugin. The only package import is erased by the TypeScript loader.
import type { Plugin } from '@opencode/plugin'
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
  shell: 'sql', edit: 'structure', write: 'structure', patch: 'structure', apply_patch: 'structure', subagent: 'structure',
}
const flag = (value?: string) => /^(1|true|on|yes)$/i.test(value?.trim() ?? '')
const hash = (...ids: string[]) => createHash('sha256').update(JSON.stringify(ids)).digest('hex')
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

function displayText(value: string, limit: number) {
  const clean = value.slice(0, 2048).replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()
  return Array.from(clean).slice(0, limit).join('')
}

const speechLimit = 1500
const streamInterval = 1500

// Keep Markdown whitespace and emoji joiners. Remove control bytes and bidi overrides.
function speechText(value: string) {
  return value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
}
function excerpt(text: string, limit: number) {
  const chars = Array.from(text.slice(0, limit * 2 + 2))
  return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : text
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

// V2 has no public file title. Use only a plain path inside the project.
function fileLabel(tool: string, args: unknown, directory: string, privateLabels: Set<string>) {
  if (!['read', 'edit', 'write', 'glob'].includes(tool) || !isRecord(args) || typeof args.path !== 'string') return
  const prefix = directory.replace(/\/+$/, '') + '/'
  const name = args.path.startsWith(prefix) ? args.path.slice(prefix.length) : args.path
  if (!/^[\p{L}\p{N}_.-]+(?:\/[\p{L}\p{N}_.-]+)*$/u.test(name) || name.split('/').some(part => part === '..' || part === '.')) return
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

type End = 'succeeded' | 'failed' | 'cancelled'
type SpeechKind = 'say' | 'report' | 'answer' | 'thinking'
type TextPart = { session: string; message: string; text: string; lastUpdate: number; preview?: string; ended: boolean }
type Call = {
  session: string
  fields: {
    step_id: string; parent_step_id: string; tool_call_id: string; tool_name: string; tool_kind?: Kind
    mcp_server?: string; subagent_type?: string; todo_progress?: ReturnType<typeof todoProgress>
    artifact: ReturnType<typeof publicArtifact>
  }
  label: string
  done: boolean
  fileLabel?: string
  child?: string
}
type Lot = {
  id: string
  session: string
  privateLabels: Set<string>
  calls: Map<string, Call>
  names: Map<string, string>
  parts: Map<string, TextPart>
  outcome?: End
}
const eventTypes = [
  'session.created', 'session.deleted', 'session.inbox.enqueued', 'session.inbox.delivered', 'session.inbox.cancelled',
  'session.execution.succeeded', 'session.execution.failed', 'session.execution.interrupted',
  'session.tool.input.started', 'session.tool.called', 'session.tool.progress', 'session.tool.success', 'session.tool.failed',
] as const
const textTypes = ['session.text.started', 'session.text.delta', 'session.text.ended'] as const
const speechTypes = [...textTypes, 'session.step.ended', 'session.step.failed'] as const
type StreamEvent = Extract<import('@opencode/client').OpenCodeEvent, { type: typeof eventTypes[number] | typeof speechTypes[number] | 'session.reasoning.ended' }>
const callKey = (session: string, message: string, id: string) => JSON.stringify([session, message, id])

async function setup(ctx: Plugin.Context) {
  const env = process.env
  if (env.AGENT_OFFICE_ENABLED !== undefined && !flag(env.AGENT_OFFICE_ENABLED)) return
  const sender = transport((env.AGENT_OFFICE_COLLECTOR_URL || 'http://127.0.0.1:8790').replace(/\/+$/, '') + '/events')
  const rules = parseRules(env.AGENT_OFFICE_TOOL_KIND_MAP)
  const share = env.AGENT_OFFICE_SHARE_LABELS === undefined || flag(env.AGENT_OFFICE_SHARE_LABELS)
  const shareSpeech = share && (env.AGENT_OFFICE_SHARE_SPEECH === undefined || flag(env.AGENT_OFFICE_SHARE_SPEECH))
  const shareThinking = shareSpeech && flag(env.AGENT_OFFICE_SHARE_THINKING)
  const turnLabel = displayText(env.AGENT_OFFICE_AGENT_LABEL ?? '', 80) || '사용자 질문 분석'
  // The question itself is shown in the team chat unless the deployment opts out.
  const shareQuestion = env.AGENT_OFFICE_SHARE_QUESTION === undefined || flag(env.AGENT_OFFICE_SHARE_QUESTION)
  let servers: { id: string; prefix: string }[] = []
  const lots = new Set<Lot>()
  const active = new Map<string, Lot>()
  const inbox = new Map<string, Lot>()
  const children = new Map<string, { parent: string; lot?: Lot; step?: string }>()
  const owner = (session: string) => children.get(session)?.lot ?? active.get(session)

  function emit(lot: Lot, type: string, status: string, label: string, fields: Record<string, unknown> = {}) {
    sender.enqueue({ schema_version: 1, event_id: randomUUID(), run_id: lot.id, session_id: lot.session,
      agent_id: 'opencode', role: 'analyst', step_id: type, step_type: type, status, label,
      parent_step_id: type === 'turn' ? undefined : 'turn', occurred_at: new Date().toISOString(), ...fields }, type === 'turn' && status !== 'started')
  }
  function speak(lot: Lot, session: string, step: string, kind: SpeechKind, text: string, status: End | 'running' = 'succeeded') {
    const parent = session === lot.session ? 'turn' : children.get(session)?.step
    if (!parent) return
    const labels = { say: '발언', report: '조사 보고', answer: '최종 답변', thinking: '생각 요약' }
    emit(lot, 'speech', status, labels[kind], {
      step_id: step, parent_step_id: parent, speech: { kind, text, streaming: status === 'running' },
    })
  }
  function observeText(lot: Lot, event: Extract<StreamEvent, { type: typeof textTypes[number] }>) {
    const { sessionID, assistantMessageID, ordinal } = event.data
    const step = 'speech-' + hash(lot.id, sessionID, assistantMessageID, String(ordinal))
    const part = lot.parts.get(step) ?? { session: sessionID, message: assistantMessageID, text: '', lastUpdate: Date.now(), ended: false }
    if (part.ended) return
    lot.parts.set(step, part)
    if (event.type === 'session.text.ended') {
      part.ended = true
      part.text = speechText(event.data.text)
      if (part.text.trim()) speak(lot, sessionID, step, 'say', excerpt(part.text, speechLimit))
    } else if (event.type === 'session.text.delta') {
      // The durable end supplies the complete text even if the live stream skips deltas.
      const remaining = (speechLimit + 1) * 2 - part.text.length
      if (remaining > 0) part.text += event.data.delta.slice(0, remaining)
      if (Date.now() - part.lastUpdate < streamInterval) return
      const preview = excerpt(speechText(part.text), speechLimit)
      if (!preview.trim() || part.preview === preview) return
      part.preview = preview
      part.lastUpdate = Date.now()
      speak(lot, sessionID, step, 'say', preview, 'running')
    }
  }
  function finishSpeech(lot: Lot, session: string, message: string | undefined, status: End, stopped = false) {
    const final = stopped && ![...lot.calls.values()].some(call => call.session === session && call.child && !call.done)
    for (const [step, part] of lot.parts) {
      if (part.session !== session || (message !== undefined && part.message !== message)) continue
      lot.parts.delete(step)
      if (!part.ended && part.preview) {
        speak(lot, session, step, 'say', excerpt(speechText(part.text), speechLimit), status)
      }
      if (!part.ended || !final || !part.text.trim()) continue
      if (session !== lot.session) {
        speak(lot, session, step, 'report', excerpt(part.text, speechLimit))
        continue
      }
      const chars = Array.from(part.text)
      for (let i = 0; i < chars.length; i += speechLimit) {
        const id = i === 0 ? step : step + '-cont-' + (i / speechLimit + 1)
        speak(lot, session, id, 'answer', chars.slice(i, i + speechLimit).join(''))
      }
    }
  }
  function endCall(lot: Lot, call: Call, end: End, length?: number) {
    if (call.done) return
    call.done = true
    emit(lot, 'tool', end, call.label, { ...call.fields, summary: length === undefined ? undefined : '결과 텍스트 ' + length + '자' })
  }
  function close(lot: Lot, status: End, force = false) {
    const end = lot.outcome && lot.outcome !== 'succeeded' ? lot.outcome : status
    lot.outcome = end
    if (!force && ([...lot.calls.values()].some(call => call.child && !call.done) || [...inbox.values()].includes(lot))) return
    lots.delete(lot)
    for (const call of lot.calls.values()) endCall(lot, call, end === 'failed' ? 'failed' : 'cancelled')
    emit(lot, 'thinking', end, '질문 해석', { stage: 1 })
    if (end === 'succeeded') {
      emit(lot, 'thinking', end, '근거 검토', { stage: 6, step_id: 'verdict-review' })
      emit(lot, 'answer', 'started', '답변 정리', { stage: 7 })
      emit(lot, 'answer', end, '분석 결과 보고', { stage: 7 })
    }
    emit(lot, 'turn', end, end === 'succeeded' ? '답변 전달' : '분석 종료', { stage: end === 'succeeded' ? 7 : undefined })
    if (active.get(lot.session) === lot) active.delete(lot.session)
    for (const [id, pending] of inbox) if (pending === lot) inbox.delete(id)
    for (const child of children.values()) if (child.lot === lot) { child.lot = undefined; child.step = undefined }
  }
  function remember(lot: Lot | undefined, value: unknown) {
    if (!share || !lot) return
    const label = publicLabel(value)
    if (label) lot.privateLabels.add(hash(label))
  }
  function prompt(session: string, id: string, text: string) {
    if (children.has(session)) {
      remember(owner(session), text)
      return
    }
    const lot: Lot = { id: 'opencode-' + hash(session, id), session, calls: new Map(), names: new Map(), parts: new Map(), privateLabels: new Set() }
    lots.add(lot)
    remember(lot, text)
    inbox.set(id, lot)
    if (!active.has(session)) active.set(session, lot)
    const question = shareQuestion ? displayText(text, 280) : ''
    emit(lot, 'turn', 'started', Array.from(question).slice(0, 160).join('') || turnLabel,
      { stage: 1, summary: Array.from(question).length > 160 ? question : undefined })
    emit(lot, 'thinking', 'running', '질문 해석', { stage: 1 })
  }
  function start(session: string, key: string, id: string, name: string, args: unknown) {
    const lot = owner(session)
    if (!lot || lot.calls.has(key)) return
    const server = servers.find(entry => name.startsWith(entry.prefix))
    const alias = server && server.id + ':' + name.slice(server.prefix.length)
    const rule = rules.find(rule => rule.test.test(name) || (alias && rule.test.test(alias)))
    const kind = rule ? rule.kind : Object.hasOwn(builtins, name) ? builtins[name] :
      (Object.keys(categories) as Kind[]).find(k => categories[k].some(word => name.toLowerCase().includes(word))) ??
      (server ? 'catalog' : undefined)
    const task = name === 'subagent' && isRecord(args) ? args : undefined
    remember(lot, task?.prompt)
    const label = (share && publicLabel(task?.description, lot.privateLabels)) || rule?.label || displayText(name, 80)
    const agent = task?.agent
    const call: Call = { session, label, done: false, fileLabel: share ? fileLabel(name, args, ctx.location.directory, lot.privateLabels) : undefined, fields: {
      step_id: 'tool-' + hash(lot.id, key), parent_step_id: children.get(session)?.step ?? 'turn',
      tool_name: name.slice(0, 128), tool_call_id: id.slice(0, 128), tool_kind: kind,
      mcp_server: server && displayText(server.id, 128),
      subagent_type: typeof agent === 'string' && /^[\p{L}\p{N}_.\/-]{1,128}$/u.test(agent) ? agent : undefined,
      todo_progress: name === 'todowrite' ? todoProgress(args, share, lot.privateLabels) : undefined,
      artifact: publicArtifact(kind, label, args),
    } }
    lot.calls.set(key, call)
    emit(lot, 'tool', 'started', label, { ...call.fields, summary: '도구 실행 요청' })
  }
  function attach(lot: Lot, call: Call, metadata: unknown) {
    if (call.fields.tool_name !== 'subagent' || !isRecord(metadata) || typeof metadata.sessionID !== 'string' ||
        metadata.status !== 'running' || metadata.sessionID === call.session) return
    call.child = metadata.sessionID
    children.set(call.child, { parent: call.session, lot, step: call.fields.step_id })
  }
  function settle(session: string, key: string, status: End, metadata: unknown, content: unknown, error?: unknown) {
    const lot = owner(session)
    const call = lot?.calls.get(key)
    if (!lot || !call || call.done) return
    attach(lot, call, metadata)
    if (status === 'succeeded' && call.child) return
    if (isRecord(metadata) && ((call.fields.tool_name === 'shell' && (typeof metadata.exit === 'number' && metadata.exit !== 0 ||
      metadata.timeout || metadata.signal)) || (call.fields.tool_name === 'execute' && metadata.error === true))) status = 'failed'
    if (status === 'succeeded' && call.fileLabel) {
      call.label = call.fileLabel
      call.fields.artifact.title = call.label
    }
    const length = typeof error === 'string' ? error.length : Array.isArray(content) ? content.reduce((sum, part) =>
      sum + (part?.type === 'text' && typeof part.text === 'string' ? part.text.length : 0), 0) : undefined
    endCall(lot, call, status, length)
  }
  function report(parent: string, id: unknown, state: unknown, inboxID?: string) {
    if (typeof id !== 'string') return
    const child = children.get(id)
    if (child?.parent !== parent) return
    const end = state === 'completed' ? 'succeeded' : state === 'error' ? 'failed' : state === 'cancelled' ? 'cancelled' : undefined
    if (state !== 'running' && !end) return
    // The latest follow-up owns the parent response. The same child round
    // can also complete unfinished delegations from an earlier user prompt.
    if (inboxID && child.lot?.session === parent) inbox.set(inboxID, child.lot)
    if (!end) return
    for (const lot of lots) {
      const delegated = [...lot.calls.values()].filter(call => call.child === id && call.session === parent && !call.done)
      if (!delegated.length) continue
      for (const call of delegated) endCall(lot, call, end)
      if (lot.outcome && (lot !== child.lot || !inboxID)) close(lot, lot.outcome)
    }
  }
  function observe(event: StreamEvent) {
    const session = event.data.sessionID
    switch (event.type) {
      case 'session.text.started':
      case 'session.text.delta':
      case 'session.text.ended': {
        const lot = owner(session)
        if (shareSpeech && lot) observeText(lot, event)
        break
      }
      case 'session.reasoning.ended': {
        const lot = owner(session)
        const { native, assistantMessageID, ordinal } = event.data
        if (!shareThinking || !lot || !Array.isArray(native?.reasoningDetails)) break
        // The OpenAI Chat adapter preserves explicitly typed provider summaries here.
        // event.data.text, reasoning.text, encrypted blobs and tool metadata remain private.
        const summary = native.reasoningDetails.filter(isRecord)
          .filter(detail => (detail.type === 'reasoning.summary' || detail.type === 'summary') && typeof detail.summary === 'string')
          .map(detail => detail.summary).join('\n')
        const text = speechText(summary)
        if (text.trim()) speak(lot, session, 'speech-' + hash(lot.id, session, assistantMessageID, 'thinking', String(ordinal)), 'thinking', excerpt(text, 200))
        break
      }
      case 'session.step.ended':
      case 'session.step.failed': {
        const lot = owner(session)
        if (lot) {
          const failed = event.type === 'session.step.failed'
          finishSpeech(lot, session, event.data.assistantMessageID, failed ? 'failed' : 'succeeded', !failed && event.data.finish === 'stop')
        }
        break
      }
      case 'session.created':
        if (event.data.parentID && !children.has(session)) children.set(session, { parent: event.data.parentID, lot: owner(event.data.parentID) })
        break
      case 'session.inbox.enqueued': {
        const { inboxID, item } = event.data
        if (item.type === 'user') prompt(session, inboxID, item.payload.text)
        else if (item.type === 'synthetic') {
          const meta = item.payload.metadata
          if (meta?.source === 'subagent' && typeof meta.childID === 'string') {
            // 2.3.2 marks an idle child 'completed' in metadata even when it
            // owns unfinished jobs. Only the host's envelope says 'running'.
            const partial = item.payload.text.startsWith('<subagent sessionID="' + meta.childID + '" state="running" ')
            report(session, meta.childID, partial ? 'running' : meta.state, inboxID)
          }
        }
        break
      }
      case 'session.inbox.delivered': {
        const lot = inbox.get(event.data.inboxID)
        if (!lot) break
        inbox.delete(event.data.inboxID)
        const previous = active.get(session)
        if (previous && previous !== lot) close(previous, 'succeeded')
        active.set(session, lot)
        break
      }
      case 'session.inbox.cancelled': {
        const lot = inbox.get(event.data.inboxID)
        if (lot) { inbox.delete(event.data.inboxID); close(lot, 'cancelled') }
        break
      }
      case 'session.execution.succeeded':
      case 'session.execution.failed':
      case 'session.execution.interrupted': {
        const end = event.type === 'session.execution.succeeded' ? 'succeeded' :
          event.type === 'session.execution.failed' ? 'failed' : 'cancelled'
        const ownerLot = owner(session)
        if (ownerLot) finishSpeech(ownerLot, session, undefined, end)
        const lot = active.get(session)
        if (lot) close(lot, end)
        break
      }
      case 'session.deleted': {
        const lot = owner(session)
        if (lot) finishSpeech(lot, session, undefined, 'cancelled')
        const child = children.get(session)
        if (child) report(child.parent, session, 'cancelled')
        children.delete(session)
        for (const lot of lots) if (lot.session === session) close(lot, 'cancelled', true)
        break
      }
      default: {
        const { assistantMessageID, id } = event.data
        const key = callKey(session, assistantMessageID, id)
        const names = owner(session)?.names
        if (event.type === 'session.tool.input.started') {
          names?.set(key, event.data.name)
        } else if (event.type === 'session.tool.called') {
          const name = names?.get(key)
          if (name) start(session, key, id, name, event.data.input)
        } else if (event.type === 'session.tool.progress') {
          const lot = owner(session)
          const call = lot?.calls.get(key)
          if (lot && call && !call.done) attach(lot, call, event.data.metadata)
        } else {
          names?.delete(key)
          const error = event.type === 'session.tool.failed' ? event.data.error : undefined
          settle(session, key, error?.type === 'aborted' ? 'cancelled' : error ? 'failed' : 'succeeded',
            event.data.metadata, event.data.content, error?.message)
        }
      }
    }
  }
  const controller = new AbortController()
  const types: StreamEvent['type'][] = [...eventTypes]
  if (shareSpeech) types.push(...speechTypes)
  if (shareThinking) types.push('session.reasoning.ended')
  const stream = ctx.event.subscribe({ types, signal: controller.signal })
  const watching = (async () => {
    for await (const event of stream) observe(event)
  })().catch(() => { /* Plugin unload interrupts the stream. */ })
  await ctx.mcp.transform(editor => {
    servers = editor.list().map(([id]) => ({ id, prefix: id.replace(/[^a-zA-Z0-9_-]/g, '_') + '_' }))
      .sort((a, b) => b.prefix.length - a.prefix.length)
  })
  // v2 exposes the final, transformed tool registry to plugins. Project only its
  // public inventory through the location-scoped HTTP RPC (never tool schemas or inputs).
  const inventory = await ctx.rpc.register({
    id: 'agent-office-tools', events: {},
    methods: { list: { input: { type: 'object', additionalProperties: false },
      output: { type: 'object', required: ['servers', 'tools'], properties: {
        servers: { type: 'array', items: { type: 'string' } },
        tools: { type: 'array', items: { type: 'object', required: ['server', 'tool', 'description'],
          properties: { server: { type: ['string', 'null'] }, tool: { type: 'string' }, description: { type: 'string' } },
          additionalProperties: false } },
      }, additionalProperties: false } } },
  }, { list: async () => ({
    servers: servers.map(server => server.id),
    tools: (await ctx.tool.list()).map(entry => {
      const server = servers.find(server => entry.id.startsWith(server.prefix))
      return { server: server?.id ?? null, tool: server ? entry.id.slice(server.prefix.length) : entry.id,
        description: displayText(entry.description, 480) }
    }),
  }) })
  // Nested Code Mode MCP calls have hook IDs, but no individual session.tool events.
  await ctx.tool.hook('execute.before', ({ sessionID, messageID, id, tool, input }) =>
    start(sessionID, callKey(sessionID, messageID, id), id, tool, input))
  await ctx.tool.hook('execute.after', event => {
    const key = callKey(event.sessionID, event.messageID, event.id)
    if (event.status === 'completed') settle(event.sessionID, key, 'succeeded', event.result.metadata, event.result.content)
    else settle(event.sessionID, key, 'failed', undefined, undefined, event.error.message)
  })
  return async () => {
    controller.abort()
    await inventory.dispose()
    await watching
    await sender.dispose()
  }
}

// Plugin.define() in 2.3.2 returns its argument unchanged. A structural
// definition keeps this copy-installable without an npm runtime dependency.
export default { id: 'agent-office', setup } satisfies Plugin.Plugin
