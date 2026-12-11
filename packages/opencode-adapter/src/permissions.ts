/** Ordered native OpenCode rules. The last matching action and resource wins. */
export interface Rule {
  action: string
  resource: string
  effect: 'allow' | 'ask' | 'deny'
}

export type PermissionLevel = 'read' | 'work' | 'full'

// Native write and edit both check the project-relative resource under "edit".
export const reportEditRule = { action: 'edit', resource: 'reports/*.html', effect: 'allow' } as const

export interface PermissionTool {
  server: string | null
  tool: string
  description?: string
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }
}

const lookup = [
  'read',
  'glob',
  'grep',
  'webfetch',
  'websearch',
  'opencode_list_mcp_resources',
  'opencode_read_mcp_resource',
]
export const basicToolGroups = [
  { id: 'read', label: '파일 읽기', actions: ['read', 'glob', 'grep'] },
  { id: 'web', label: '웹 조회', actions: ['webfetch', 'websearch'] },
  { id: 'edit', label: '파일 편집', actions: ['edit'] },
  { id: 'shell', label: '셸 실행', actions: ['shell'] },
] as const
export const extraToolGroups = [
  { id: 'delegation', label: '위임', actions: ['subagent', 'task'] },
  { id: 'workflow', label: '작업 관리', actions: ['question', 'todowrite', 'todoread', 'execute', 'skill'] },
  { id: 'resources', label: '리소스', actions: ['opencode_list_mcp_resources', 'opencode_read_mcp_resource', 'lsp'] },
] as const
const basicToolActions = new Set<string>(basicToolGroups.flatMap(group => group.actions))
const builtInActions = [
  '*', ...lookup, 'edit', 'shell', 'bash', 'write', 'patch', 'apply_patch', 'ls',
  'subagent', 'task', 'skill', 'question', 'todowrite', 'todoread', 'lsp', 'execute',
  'external_directory', 'doom_loop', 'invalid', 'plan_enter', 'plan_exit',
]
const destructiveVerb =
  /^(?:delete|remove|rm|rmdir|drop|truncate|purge|wipe|erase|destroy|reset|uninstall|revoke|overwrite|force)$/
const lookupVerb = /^(?:get|list|find|lookup|read|search|fetch|inspect|describe|show)$/
const ordinaryWrite = /^(?:add|create|append|edit|update|save|write)$/
const workVerb = /^(?:add|create|append|edit|update|write|save|set|upload|send|apply|run|execute|post)$/

// OpenCode checks the individual command texts returned by its shell scanner.
// These are command patterns, not an interpreter for SQL, Git aliases or scripts.
export const destructiveCommands = [
  'rm *',
  '*/rm *',
  '* rm *',
  'rmdir *',
  '*/rmdir *',
  '* rmdir *',
  '*git *push *--force*',
  '*git *push *-f *',
  '*git *push *+*',
  '*git *reset *--hard*',
  '*DROP *',
  '*drop *',
  '*Drop *',
  '*TRUNCATE *',
  '*truncate *',
  '*Truncate *',
]

const nameWords = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)

export function hasDestructiveName(name: string): boolean {
  return nameWords(name).some((word) => destructiveVerb.test(word))
}

function toolEffect(
  level: PermissionLevel,
  { tool, annotations, description }: PermissionTool,
): Rule['effect'] {
  const words = nameWords(tool)
  const summary = description?.trim() ?? ''
  if (annotations?.destructiveHint === true || hasDestructiveName(tool) || hasDestructiveName(summary))
    return 'deny'

  // A generic query can execute writes. Its name or use of SQL alone is insufficient.
  const describesLookup =
    /^(?:read|list|find|lookup|get|search|inspect|describe|show)\b/i.test(summary) ||
    /\b(?:read[- ]only|select[- ]only|(?:one|single) (?:[a-z0-9]+ )?select)\b/i.test(summary)
  const namedWrite =
    words.some((word) => workVerb.test(word)) || nameWords(summary).some((word) => ordinaryWrite.test(word))
  if (
    annotations?.readOnlyHint !== false &&
    !namedWrite &&
    (annotations?.readOnlyHint === true || words.some((word) => lookupVerb.test(word)) || describesLookup)
  )
    return 'allow'

  if (level === 'read') return 'deny'
  if (annotations?.destructiveHint === false || words.some((word) => ordinaryWrite.test(word))) return 'allow'
  return 'ask'
}

export function nativePermissionAction({ server, tool }: Pick<PermissionTool, 'server' | 'tool'>) {
  return (server ? server + '_' + tool : tool).replace(/[^a-zA-Z0-9_-]/g, '_')
}

function baseRules(level: PermissionLevel): Rule[] {
  const rules: Rule[] = [{ action: '*', resource: '*', effect: level === 'full' ? 'allow' : 'deny' }]
  if (level === 'full') return rules
  for (const action of lookup) rules.push({ action, resource: '*', effect: 'allow' })
  // A per-command exception exposes the shell. Native parsing may omit command
  // resources for some statements, so lookup mode keeps the entire tool hidden.
  if (level === 'work') {
    for (const action of ['edit', 'shell']) rules.push({ action, resource: '*', effect: 'allow' })
    for (const resource of destructiveCommands) rules.push({ action: 'shell', resource, effect: 'deny' })
  }
  return rules
}

function reservedActions(tools: readonly PermissionTool[]) {
  return new Set([...builtInActions, ...tools.filter(tool => tool.server === null).map(tool => tool.tool)])
}

function toolRules(level: PermissionLevel, tools: readonly PermissionTool[], reserved: ReadonlySet<string>): Rule[] {
  // Use exact normalized native IDs, never turn a server or tool name into a wildcard.
  // If servers normalize to the same native action the least permissive decision wins.
  const effects = new Map<string, Rule['effect']>()
  const rank = { allow: 0, ask: 1, deny: 2 }
  for (const tool of tools) {
    if (!tool.server || !tool.tool) continue
    const action = nativePermissionAction(tool)
    if (reserved.has(action)) continue
    const effect = toolEffect(level, tool)
    const previous = effects.get(action)
    if (!previous || rank[effect] > rank[previous]) effects.set(action, effect)
  }
  return [...effects.keys()].sort().map(action => ({ action, resource: '*', effect: effects.get(action)! }))
}

export function rulesForLevel(level: PermissionLevel, tools: readonly PermissionTool[] = []): Rule[] {
  const base = baseRules(level)
  return level === 'full' ? base : [...base, ...toolRules(level, tools, reservedActions(tools))]
}

function isRule(value: unknown): value is Rule {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3) return false
  const { action, resource, effect } = value as Partial<Rule>
  return ['action', 'resource', 'effect'].every(key => Object.hasOwn(value, key)) &&
    typeof action === 'string' && typeof resource === 'string' &&
    (effect === 'allow' || effect === 'ask' || effect === 'deny')
}

function sameRule(value: unknown, { action, resource, effect }: Rule) {
  return isRule(value) && value.action === action && value.resource === resource && value.effect === effect
}

const isNamedRule = (rule: Rule) => rule.action === 'subagent' || rule.action === 'skill'
const isBasicToolOverride = (rule: Rule) =>
  (rule.resource === '*' && basicToolActions.has(rule.action)) ||
  (rule.action === 'shell' && rule.effect === 'deny' && destructiveCommands.includes(rule.resource))

export function setNamedRules(
  rules: Rule[], action: 'skill' | 'subagent', resources: readonly string[], effect: Rule['effect'],
) {
  // A native ID containing a wildcard cannot be targeted by an exact permission rule.
  const selected = new Set(resources.filter(resource => resource && !/[*?\\]/.test(resource)))
  return [
    ...rules.filter(rule => rule.action !== action || !selected.has(rule.resource)),
    ...[...selected].map(resource => ({ action, resource, effect })),
  ]
}

function matchesNativePermission(value: string, pattern: string, ignoreCase: boolean) {
  let escaped = pattern.replaceAll('\\', '/').replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replaceAll('*', '.*').replaceAll('?', '.')
  if (escaped.endsWith(' .*')) escaped = escaped.slice(0, -3) + '( .*)?'
  return new RegExp('^' + escaped + '$', ignoreCase ? 'si' : 's').test(value.replaceAll('\\', '/'))
}

export function namedPermissionEffect(
  rules: unknown, action: 'skill' | 'subagent', resource: string, ignoreCase = false,
): Rule['effect'] | undefined {
  if (!Array.isArray(rules)) return
  for (let index = rules.length - 1; index >= 0; index--) {
    const rule: unknown = rules[index]
    if (isRule(rule) &&
      matchesNativePermission(action, rule.action, ignoreCase) &&
      matchesNativePermission(resource, rule.resource, ignoreCase))
      return rule.effect
  }
}

export function setBasicToolEffects(rules: Rule[], actions: readonly string[], effect: Rule['effect']): Rule[] {
  const selected = new Set(actions.filter(action => /^[A-Za-z0-9_-]+$/.test(action)))
  if (!selected.size) return rules
  const managed = managedRules(rules, reservedActions([]))
  const updates: Rule[] = [...selected].map(action => ({ action, resource: '*', effect }))
  // A shell grant in a restricted preset keeps the work preset's command blocks.
  const shellBlocks: Rule[] = effect === 'allow' && selected.has('shell') &&
    managed?.level !== 'work' && !startsWithFullPermissions(rules)
    ? destructiveCommands.map(resource => ({ action: 'shell', resource, effect: 'deny' }))
    : []
  const keep = (rule: Rule) => rule.resource !== '*' || !selected.has(rule.action)
  if (managed) {
    const { base, existing, extras } = managed
    const report = extras.filter(rule => selected.has('edit') && sameRule(rule, reportEditRule))
    const overrides = updates.filter(rule => !base.some(row => sameRule(row, rule)))
    const unchanged = extras.filter(rule => keep(rule) && !report.includes(rule) &&
      !(selected.has('shell') && rule.action === 'shell' && isBasicToolOverride(rule)))
    return [...base, ...existing, ...unchanged, ...overrides, ...shellBlocks, ...report]
  }
  const restrictions = rules.filter(rule => effect === 'allow' && selected.has(rule.action) &&
    rule.resource !== '*' && rule.effect !== 'allow' && !shellBlocks.some(block => sameRule(rule, block)))
  return [
    ...rules.filter(rule => keep(rule) && !restrictions.includes(rule) && !shellBlocks.some(block => sameRule(rule, block))),
    ...updates, ...restrictions, ...shellBlocks,
  ]
}

function managedRules(rules: readonly unknown[], reserved: ReadonlySet<string>) {
  // The work preset starts with the entire read preset.
  for (const level of ['work', 'read'] as const) {
    const base = baseRules(level)
    if (!base.every((rule, i) => sameRule(rules[i], rule))) continue
    const existing: Rule[] = []
    const extras: Rule[] = []
    for (const rule of rules.slice(base.length)) {
      if (!isRule(rule)) return null
      if (isNamedRule(rule) || isBasicToolOverride(rule) || sameRule(rule, reportEditRule)) extras.push(rule)
      else if (rule.resource === '*' && /^[A-Za-z0-9_-]+$/.test(rule.action) && !reserved.has(rule.action))
        existing.push(rule)
      else return null
    }
    return { level, base, existing, extras }
  }
  return null
}

function orderedToolRules(rules: Rule[]) {
  return rules.sort((a, b) => a.action < b.action ? -1 : a.action > b.action ? 1 : 0)
}

/** Extend presets without changing any previously assigned permissions. */
export function syncToolRules(rules: unknown, tools: readonly PermissionTool[]): Rule[] | null {
  if (!Array.isArray(rules)) return null
  const reserved = reservedActions(tools)
  const managed = managedRules(rules, reserved)
  if (!managed) return null
  const { level, base, existing, extras } = managed
  const actions = new Set(existing.map(rule => rule.action))
  const added = toolRules(level, tools, reserved).filter(rule => !actions.has(rule.action))
  const next = [...base, ...orderedToolRules([...existing, ...added]), ...extras]
  return next.length === rules.length && next.every((rule, i) => sameRule(rules[i], rule)) ? null : next
}

export function startsWithFullPermissions(rules: readonly Rule[]): boolean {
  return sameRule(rules[0], { action: '*', resource: '*', effect: 'allow' })
}

export function editableToolActions(tools: readonly PermissionTool[]): ReadonlySet<string> {
  const reserved = reservedActions(tools)
  const actions = tools.filter(tool => tool.server && tool.tool).map(nativePermissionAction)
  return new Set(actions.filter(action => !reserved.has(action)))
}

export function setToolEffects(
  rules: Rule[],
  selected: readonly PermissionTool[],
  effect: Rule['effect'],
  inventory: readonly PermissionTool[],
  allowFull = false,
): Rule[] {
  if (!allowFull && detectLevel(rules, inventory) === 'full') return rules
  const editable = editableToolActions(inventory)
  const actions = new Set(selected.filter(tool => tool.server && tool.tool)
    .map(nativePermissionAction).filter(action => editable.has(action)))
  if (!actions.size) return rules
  const updates = [...actions].map(action => ({ action, resource: '*', effect }))
  const unchanged = (rule: Rule) => rule.resource !== '*' || !actions.has(rule.action)
  const managed = managedRules(rules, reservedActions(inventory))
  if (!managed) return [...rules.filter(unchanged), ...updates]
  const { base, existing, extras } = managed
  return [...base, ...orderedToolRules([...existing.filter(unchanged), ...updates]), ...extras]
}

export function detectLevel(
  rules: readonly Rule[] | undefined,
  tools: readonly PermissionTool[] = [],
): PermissionLevel | 'custom' {
  if (!Array.isArray(rules)) return 'custom'
  if (startsWithFullPermissions(rules) &&
    rules.slice(1).every(rule => isRule(rule) && (isNamedRule(rule) || sameRule(rule, reportEditRule)))) return 'full'
  const managed = managedRules(rules, reservedActions(tools))
  return managed && !managed.extras.some(isBasicToolOverride) ? managed.level : 'custom'
}


// OpenCode routes these file-mutation tools through its shared edit permission.
export function toolPermissionAction(tool: Pick<PermissionTool, 'server' | 'tool'>) {
  return !tool.server && ['write', 'patch', 'apply_patch', 'opencode_worktree_remove'].includes(tool.tool)
    ? 'edit' : nativePermissionAction(tool)
}

export interface CapabilityPolicy {
  action: 'mcp.use' | 'tool.use' | 'skill.use'
  resource: string
  effect: 'allow' | 'deny'
}

export function capabilityPolicy(kind: 'mcp' | 'tool' | 'skill', id: string, server: string | null = null): CapabilityPolicy {
  return {
    action: kind === 'mcp' ? 'mcp.use' : kind === 'skill' ? 'skill.use' : 'tool.use',
    resource: kind === 'tool' ? toolPermissionAction({ server, tool: id }) + ':*' : id,
    effect: 'deny',
  }
}

export function setCapabilityPolicy(policies: readonly unknown[], targets: readonly CapabilityPolicy[], enabled: boolean) {
  const retained = policies.filter(policy => !targets.some(target => {
    if (!policy || typeof policy !== 'object') return false
    const row = policy as Partial<CapabilityPolicy>
    return row.action === target.action && row.resource === target.resource && row.effect === 'deny'
  }))
  return enabled ? retained : [...retained, ...targets]
}

export function capabilityDisabled(policies: readonly CapabilityPolicy[], target: CapabilityPolicy) {
  const resource = target.action === 'tool.use' ? target.resource.slice(0, -1) : target.resource
  for (let index = policies.length - 1; index >= 0; index--) {
    const policy = policies[index]
    if (policy.action === target.action && matchesNativePermission(resource, policy.resource, false))
      return policy.effect === 'deny'
  }
  return false
}

export function toolSwitchEffect(tool: PermissionTool): 'allow' | 'ask' {
  return tool.annotations?.destructiveHint === true || hasDestructiveName(tool.tool) ||
    hasDestructiveName(tool.description ?? '') ||
    (!tool.server && ['edit', 'shell', 'bash', 'execute', 'write', 'apply_patch'].includes(tool.tool))
    ? 'ask' : 'allow'
}

export function toggleToolEffects(rules: Rule[], selected: readonly PermissionTool[], on: boolean, inventory: readonly PermissionTool[]) {
  let next = rules
  for (const effect of ['allow', 'ask', 'deny'] as const) {
    const tools = selected.filter(tool => (on ? toolSwitchEffect(tool) : 'deny') === effect)
    next = setToolEffects(next, tools, effect, inventory, true)
    next = setBasicToolEffects(next, tools.filter(tool => !tool.server).map(toolPermissionAction), effect)
  }
  return next
}
