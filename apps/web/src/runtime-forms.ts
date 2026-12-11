import { basicToolGroups, capabilityDisabled, capabilityPolicy, extraToolGroups, toolPermissionAction, type CapabilityPolicy, type PermissionTool, type Rule } from '@agent-office/opencode-adapter/permissions'
import type { ConfigOrigin } from '@agent-office/opencode-adapter/discovery'
import { globMatcher, type Office, type Avatar } from '@agent-office/world/scene'

export type Path = (string | number)[]
export interface Edit {
  path: Path
  value?: unknown
  remove?: true
}
export type { Rule } from '@agent-office/opencode-adapter/permissions'
export interface AgentMetadata {
  description?: string
  mode?: string
  model?: Model
  permissions?: Rule[]
  request?: { body?: { temperature?: number } }
}
type Model = string | { providerID: string; model: string; variant?: string }
export interface Provider {
  package?: string
  name?: string
  settings?: { baseURL?: string; apiKey?: string }
  models?: Record<string, { name?: string; disabled?: boolean }>
}
export interface McpServer {
  type?: 'local' | 'remote'
  disabled?: boolean
  url?: string
  command?: string[]
  cwd?: string
  environment?: Record<string, string>
  headers?: Record<string, string>
  oauth?: unknown
}
export interface Config {
  model?: Model
  providers?: Record<string, Provider>
  agents?: Record<string, AgentMetadata>
  mcp?: { servers?: Record<string, McpServer> }
  permissions?: Rule[]
}
export interface Tool extends PermissionTool {
  source: 'live' | 'history' | 'registered'
  description: string
}
export interface Skill {
  id: string
  name: string
  description: string
  source: 'project' | 'url' | 'global'
  editable: boolean
  disabled?: boolean
  agents: { id: string; effect: 'allow' | 'ask' }[]
}
export const skillSourceLabels = { project: '프로젝트', global: '전역', url: 'URL' }
export interface Runtime {
  agents: ({ id: string; hidden?: boolean } & AgentMetadata)[]
  models: { providerID: string; id: string; name?: string }[]
  mcp: { name: string; status: string; disabled?: boolean; type?: string; origin?: ConfigOrigin }[]
  policies?: CapabilityPolicy[]
  registeredMcp?: string[]
  tools: Tool[]
  registry: boolean
}
export function mcpServerNames(runtime: Pick<Runtime, 'tools' | 'mcp' | 'registeredMcp'>) {
  return runtime.registeredMcp ?? [...new Set([...runtime.mcp.map(server => server.name),
    ...runtime.tools.flatMap(tool => tool.server ? [tool.server] : [])])]
}
export interface CapabilityChange {
  kind: 'mcp' | 'tool' | 'skill'
  id: string
  enabled: boolean
  server?: string
}
export function toolBlocked(runtime: Runtime, tool: PermissionTool) {
  return capabilityDisabled(runtime.policies ?? [], capabilityPolicy('tool', tool.tool, tool.server)) ||
    !!(tool.server && serverBlocked(runtime, tool.server))
}
export function serverBlocked(runtime: Runtime, server: string) {
  return runtime.mcp.some(row => row.name === server && row.status === 'disabled') ||
    capabilityDisabled(runtime.policies ?? [], capabilityPolicy('mcp', server))
}
export function builtInTools(runtime: Runtime) {
  const live = new Map<string, Tool>()
  for (const tool of runtime.tools) {
    if (tool.server) continue
    const action = toolPermissionAction(tool)
    const previous = live.get(action)
    if (!previous || tool.tool === action)
      live.set(action, { ...tool, tool: action })
  }
  const groups = [...basicToolGroups, ...extraToolGroups].map(group => ({
    id: group.id as string, label: group.label as string,
    tools: group.actions.flatMap(action => {
      const tool = live.get(action)
      live.delete(action)
      if (action === 'edit') return [{
        server: null, tool: action, description: '파일 편집, 쓰기 및 패치', source: tool?.source ?? 'registered',
      }]
      if (tool) return [tool]
      return basicToolGroups.some(group => (group.actions as readonly string[]).includes(action))
        ? [{ server: null, tool: action, description: '', source: 'registered' as const }] : []
    }),
  })).filter(group => group.tools.length)
  if (live.size) groups.push({ id: 'other', label: '기타 도구', tools: [...live.values()] })
  return groups
}
export function projectAgentRows(runtime: Runtime) {
  return runtime.agents.filter(agent => !agent.hidden &&
    !['build', 'plan', 'general', 'explore', 'compaction', 'title', 'summary'].includes(agent.id))
}
export function mcpStatusLabel(status?: string) {
  const labels: Record<string, string> = {
    connected: '연결됨', disabled: '비활성', failed: '연결 실패',
    pending: '연결 대기 중', needs_auth: '인증 필요', needs_client_registration: '클라이언트 등록 필요',
  }
  return labels[status ?? ''] ?? '상태 미확인'
}
export const emptyRuntime: Runtime = { agents: [], models: [], mcp: [], tools: [], registry: false }
export class FieldError extends Error {
  field: string
  constructor(field: string, message: string) {
    super(message)
    this.field = field
  }
}
function safeSegment(value: string) {
  return !!value && !['__proto__', 'prototype', 'constructor'].includes(value)
}
export function validateId(id: string, nested = false) {
  const segments = nested ? id.split('/') : [id]
  if (!segments.every((s) => /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(s) && safeSegment(s)))
    throw new FieldError('id', 'ID에는 영문, 숫자, 점, 하이픈, 밑줄을 사용하세요.')
}
function validateUrl(value: string) {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new FieldError('url', 'HTTP(S) 주소를 입력하세요.')
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash)
    throw new FieldError('url', '사용자 정보와 프래그먼트가 없는 HTTP(S) 주소를 입력하세요.')
}
function envRef(value: string) {
  if (value && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value))
    throw new FieldError('env', '올바른 환경 변수 이름을 입력하세요.')
  return value ? '{env:' + value + '}' : undefined
}
export function nativeModel(model?: Model) {
  if (!model) return ''
  return typeof model === 'string'
    ? model
    : model.providerID + '/' + model.model + (model.variant ? '#' + model.variant : '')
}
export function fieldEdit(path: Path, old: unknown, value: unknown): Edit[] {
  if (JSON.stringify(old) === JSON.stringify(value)) return []
  return [value === undefined ? { path, remove: true } : { path, value }]
}
export function modelChoices(config: Config, runtime: Runtime['models']) {
  const choices = new Set<string>()
  for (const [id, p] of Object.entries(config.providers ?? {}))
    for (const [m, info] of Object.entries(p.models ?? {})) if (!info.disabled) choices.add(id + '/' + m)
  for (const m of runtime)
    if (!config.providers?.[m.providerID]?.models?.[m.id]?.disabled) choices.add(m.providerID + '/' + m.id)
  return [...choices].sort()
}
export function providerDraft(id: string, p: Provider = {}) {
  return {
    id,
    name: p.name ?? '',
    url: p.settings?.baseURL ?? '',
    env: p.settings?.apiKey?.match(/^\{env:(\w+)\}$/)?.[1] ?? '',
    secret: '',
    clearKey: false,
    models: Object.entries(p.models ?? {}).map(([id, m]) => ({
      id,
      name: m.name ?? id,
      enabled: !m.disabled,
    })),
  }
}
export type ProviderDraft = ReturnType<typeof providerDraft>
export function providerEdits(d: ProviderDraft, p?: Provider) {
  validateId(d.id)
  validateUrl(d.url)
  const prefix = ['providers', d.id],
    env = envRef(d.env)
  const edits = [
    ...fieldEdit([...prefix, 'name'], p?.name, d.name.trim() || undefined),
    ...fieldEdit([...prefix, 'settings', 'baseURL'], p?.settings?.baseURL, d.url.trim()),
  ]
  if (!p) edits.push({ path: [...prefix, 'package'], value: '@opencode/ai/providers/openai-compatible' })
  if (d.clearKey && p?.settings?.apiKey)
    edits.push({ path: [...prefix, 'settings', 'apiKey'], remove: true })
  else if (!d.secret && (env || p?.settings?.apiKey?.startsWith('{env:')))
    edits.push(...fieldEdit([...prefix, 'settings', 'apiKey'], p?.settings?.apiKey, env))
  for (const m of d.models) {
    if (!safeSegment(m.id) || m.id.includes('#')) throw new FieldError('models', '모델 ID를 확인하세요.')
    const old = p?.models?.[m.id],
      path = [...prefix, 'models', m.id]
    if (!old) edits.push({ path, value: { name: m.name || m.id, ...(!m.enabled && { disabled: true }) } })
    else {
      if ((old.name ?? m.id) !== m.name)
        edits.push(...fieldEdit([...path, 'name'], old.name, m.name || m.id))
      if (m.enabled === !!old.disabled) edits.push({ path: [...path, 'disabled'], value: !m.enabled })
    }
  }
  return edits
}
export function mcpDraft(id: string, m: McpServer = {}) {
  return {
    id,
    type: m.type ?? 'remote',
    enabled: !m.disabled,
    url: m.url ?? '',
    command: m.command?.join('\n') ?? '',
    cwd: m.cwd ?? '',
    environment: Object.entries(m.environment ?? {})
      .map(([name, value]) => name + '=' + value)
      .join('\n'),
    env: m.headers?.Authorization?.match(/^Bearer \{env:(\w+)\}$/)?.[1] ?? '',
  }
}
export type McpDraft = ReturnType<typeof mcpDraft>
export function mcpEdits(d: McpDraft, m?: McpServer) {
  validateId(d.id)
  const prefix = ['mcp', 'servers', d.id],
    edits = fieldEdit([...prefix, 'type'], m?.type, d.type)
  if (m?.type && m.type !== d.type) {
    const keys =
      m.type === 'local'
        ? (['command', 'cwd', 'environment'] as const)
        : (['url', 'oauth', 'headers'] as const)
    for (const key of keys) if (Object.hasOwn(m, key)) edits.push({ path: [...prefix, key], remove: true })
  }
  if (d.type === 'local') {
    const command = d.command.split(/\r?\n/).filter((s) => s.length)
    if (!command[0]?.trim())
      throw new FieldError('command', '첫 줄에 실행 파일, 다음 줄에 인수를 하나씩 입력하세요.')
    const next = new Map<string, string>()
    for (const line of d.environment.split(/\r?\n/).filter((s) => s.trim())) {
      const match = /^([a-zA-Z_][a-zA-Z0-9_]*)=(.*)$/.exec(line)
      if (
        !match ||
        !safeSegment(match[1]) ||
        next.has(match[1]) ||
        (m?.environment?.[match[1]] !== match[2] && !/^\{env:[a-zA-Z_][a-zA-Z0-9_]*\}$/.test(match[2]))
      )
        throw new FieldError(
          'environment',
          '환경 변수는 NAME={env:NAME} 형식으로 한 줄에 하나씩 입력하세요.',
        )
      next.set(match[1], match[2])
    }
    for (const key of new Set([...Object.keys(m?.environment ?? {}), ...next.keys()]))
      edits.push(...fieldEdit([...prefix, 'environment', key], m?.environment?.[key], next.get(key)))
    edits.push(
      ...fieldEdit([...prefix, 'command'], m?.command, command),
      ...fieldEdit([...prefix, 'cwd'], m?.cwd, d.cwd.trim() || undefined),
    )
  } else {
    validateUrl(d.url)
    const env = envRef(d.env)
    edits.push(...fieldEdit([...prefix, 'url'], m?.url, d.url.trim()))
    if (m?.type !== 'remote') edits.push({ path: [...prefix, 'oauth'], value: false })
    if (env || m?.headers?.Authorization?.startsWith('Bearer {env:'))
      edits.push(
        ...fieldEdit(
          [...prefix, 'headers', 'Authorization'],
          m?.headers?.Authorization,
          env && 'Bearer ' + env,
        ),
      )
  }
  if (d.enabled === !!m?.disabled) edits.push({ path: [...prefix, 'disabled'], value: !d.enabled })
  return edits
}
export function ruleEffect(rules: Rule[], action: string, resource = '*') {
  return rules.findLast((r) => globMatcher(r.action)(action) && globMatcher(r.resource)(resource))?.effect
}
export function allows(rules: Rule[], action: string) {
  return ruleEffect(rules, action) === 'allow'
}
export function permissionEdits(original: Rule[] | undefined, draft: Rule[]): Edit[] {
  if (!original) return draft.length ? [{ path: ['permissions'], value: draft }] : []
  const edits: Edit[] = []
  for (let index = 0; index < draft.length; index++) {
    const prev = original[index],
      next = draft[index],
      path = ['permissions', index]
    if (!prev) edits.push({ path, value: next })
    else
      for (const key of new Set([...Object.keys(prev), ...Object.keys(next)] as (keyof Rule)[]))
        edits.push(...fieldEdit([...path, key], prev[key], next[key]))
  }
  for (let index = original.length - 1; index >= draft.length; index--)
    edits.push({ path: ['permissions', index], remove: true })
  return edits
}
export function agentDraft(id: string, m: AgentMetadata = {}, prompt = '', creating = false) {
  return {
    id,
    description: m.description ?? '',
    mode: m.mode ?? (creating ? 'subagent' : ''),
    model: nativeModel(m.model),
    temperature: String(m.request?.body?.temperature ?? ''),
    permissions:
      m.permissions?.map((r) => ({ ...r })) ??
      (creating ? [{ action: '*', resource: '*', effect: 'deny' as const }] : []),
    prompt,
  }
}
export type AgentDraft = ReturnType<typeof agentDraft>
export function agentEdits(d: AgentDraft, m: AgentMetadata) {
  validateId(d.id, true)
  const t = d.temperature === '' ? undefined : Number(d.temperature)
  if (t !== undefined && (!Number.isFinite(t) || t < 0 || t > 2))
    throw new FieldError('temperature', '온도는 0부터 2 사이로 입력하세요.')
  const edits = [
    ...fieldEdit(['description'], m.description, d.description || undefined),
    ...fieldEdit(['mode'], m.mode, d.mode || undefined),
    ...(d.model !== nativeModel(m.model) ? fieldEdit(['model'], m.model, d.model || undefined) : []),
    ...fieldEdit(['request', 'body', 'temperature'], m.request?.body?.temperature, t),
  ]
  edits.push(...permissionEdits(m.permissions, d.permissions))
  return edits
}
export function expandPrompt(text: string, values: { team: string; tools: string; activities: string }) {
  return text.replace(/\{\{(team|tools|activities)\}\}/g, (_, key: keyof typeof values) => values[key])
}
export interface Appearance extends Avatar {
  displayName: string
  preset: string
  gowning: string
  desk: string
}
export function officeAppearance(office: Office, key: string): Appearance {
  const a = office.avatars[key]
  return {
    ...a,
    displayName: a?.displayName ?? '',
    preset: a?.preset ?? 'generic',
    gowning: a?.gowning ?? 'random',
    desk: Object.keys(office.world.items).find((k) => office.world.items[k].deskOwner === key) ?? '',
  }
}
export function officeAssignment(office: Office, key: string, d: Appearance): Office {
  const next: Office = JSON.parse(JSON.stringify(office))
  const target = next.world.items[d.desk]
  if (d.desk && (!target || (target.deskOwner && target.deskOwner !== key)))
    throw new FieldError('desk', '선택한 자리를 다른 구성원이 사용 중입니다.')
  if (target && target.deskOwner !== key && next.world.rooms[target.room].kind === 'work')
    next.world.rooms[target.room].podSeats = 'custom'
  for (const item of Object.values(next.world.items)) if (item.deskOwner === key) delete item.deskOwner
  if (target) target.deskOwner = key
  const a = next.avatars[key] ?? {}
  next.avatars[key] = { ...a, preset: d.preset, gowning: d.gowning }
  if (d.parts) next.avatars[key].parts = { ...d.parts }
  if (d.colors) next.avatars[key].colors = { ...d.colors }
  if (d.displayName) next.avatars[key].displayName = d.displayName
  else delete next.avatars[key].displayName
  return next
}
