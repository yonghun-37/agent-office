/** Ordered native OpenCode rules. The last matching action and resource wins. */
export interface Rule {
  action: string
  resource: string
  effect: 'allow' | 'ask' | 'deny'
}

export type PermissionLevel = 'read' | 'work' | 'full'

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

export function rulesForLevel(level: PermissionLevel, tools: readonly PermissionTool[] = []): Rule[] {
  const rules: Rule[] = [{ action: '*', resource: '*', effect: level === 'full' ? 'allow' : 'deny' }]
  if (level === 'full') return rules
  for (const action of lookup) rules.push({ action, resource: '*', effect: 'allow' })
  // A per-command exception exposes the shell. Native parsing may omit command
  // resources for some statements, so lookup mode keeps the entire tool hidden.
  if (level === 'work') {
    for (const action of ['edit', 'shell']) rules.push({ action, resource: '*', effect: 'allow' })
    for (const resource of destructiveCommands) rules.push({ action: 'shell', resource, effect: 'deny' })
  }
  // Use exact normalized native IDs, never turn a server or tool name into a wildcard.
  // If servers normalize to the same native action the least permissive decision wins.
  const effects = new Map<string, Rule['effect']>()
  const rank = { allow: 0, ask: 1, deny: 2 }
  for (const tool of tools) {
    if (!tool.server || !tool.tool) continue
    const action = nativePermissionAction(tool)
    const effect = toolEffect(level, tool)
    const previous = effects.get(action)
    if (!previous || rank[effect] > rank[previous]) effects.set(action, effect)
  }
  for (const action of [...effects.keys()].sort()) {
    const effect = effects.get(action)!
    rules.push({ action, resource: '*', effect })
  }
  return rules
}

export function detectLevel(
  rules: readonly Rule[] | undefined,
  tools: readonly PermissionTool[] = [],
): PermissionLevel | 'custom' {
  if (!Array.isArray(rules) || !rules.length) return 'custom'
  for (const level of ['read', 'work', 'full'] as const) {
    const expected = rulesForLevel(level, tools)
    if (
      rules.length === expected.length &&
      expected.every(
        ({ action, resource, effect }, i) =>
          rules[i] &&
          Object.keys(rules[i]).length === 3 &&
          rules[i].action === action &&
          rules[i].resource === resource &&
          rules[i].effect === effect,
      )
    )
      return level
  }
  return 'custom'
}

