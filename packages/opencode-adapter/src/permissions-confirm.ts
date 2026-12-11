import {
  hasDestructiveName,
  nativePermissionAction,
  rulesForLevel,
  type PermissionTool,
  type Rule,
} from './permissions.js'

const wildcard = (pattern: string) => /^\*+$/.test(pattern)
const same = (a: Rule, b: Rule) => a.action === b.action && a.resource === b.resource && a.effect === b.effect
const global = (row: Rule) => wildcard(row.action) && wildcard(row.resource)

function rows(value: unknown): Rule[] | undefined {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) return undefined
  const result: Rule[] = []
  for (const row of value) {
    if (
      !row ||
      typeof row.action !== 'string' ||
      typeof (row.resource ?? '*') !== 'string' ||
      !['allow', 'ask', 'deny'].includes(row.effect) ||
      /\{(?:env|file):/.test(row.action + (row.resource ?? ''))
    )
      return undefined
    const rule = { action: row.action, resource: row.resource ?? '*', effect: row.effect }
    // OpenCode uses the last matching rule. Earlier permissions cannot survive a later universal rule.
    if (global(rule)) result.length = 0
    result.push(rule)
  }
  return result
}

function deletionRule({ action }: Rule, knownTools: Map<string, boolean>) {
  if (action.includes('*') || ['shell', 'bash', 'edit', 'write', 'patch', 'apply_patch'].includes(action))
    return true
  return knownTools.get(action) ?? hasDestructiveName(action)
}

// An edit may remove old grants or insert new restrictions without confirmation.
// Comparing the ordered middle protects against moving a grant past a blocking rule.
function onlyRestricts(before: Rule[], after: Rule[]) {
  let first = 0
  let oldEnd = before.length
  let newEnd = after.length
  while (first < oldEnd && first < newEnd && same(before[first], after[first])) first++
  while (oldEnd > first && newEnd > first && same(before[oldEnd - 1], after[newEnd - 1])) {
    oldEnd--
    newEnd--
  }
  return (
    before.slice(first, oldEnd).every((row) => row.effect === 'allow') &&
    after.slice(first, newEnd).every((row) => row.effect !== 'allow')
  )
}

export function needsFullConfirmation(
  before: unknown,
  after: unknown,
  tools: readonly PermissionTool[] = [],
): boolean {
  if (before === after || JSON.stringify(before) === JSON.stringify(after)) return false
  const previous = rows(before)
  const next = rows(after)
  // Dynamic or unknown forms cannot be resolved here. Preserve existing native values.
  if (!next) return true
  const knownTools = new Map<string, boolean>()
  for (const tool of tools) {
    if (!tool.server) continue
    const action = nativePermissionAction(tool)
    knownTools.set(
      action,
      !!knownTools.get(action) || tool.annotations?.destructiveHint === true || hasDestructiveName(tool.tool),
    )
  }
  const relevantRule = (row: Rule) => deletionRule(row, knownTools)
  const relevant = next.filter(relevantRule)
  const previousRelevant = previous?.filter(relevantRule)
  const fallback = relevant[0]
  if (fallback && global(fallback) && fallback.effect !== 'allow') {
    if (relevant.every((row) => row.effect !== 'allow')) return false
    for (const level of ['read', 'work'] as const) {
      if (onlyRestricts(rulesForLevel(level).filter(relevantRule), relevant)) return false
    }
  }
  // A previous unconditional full grant already covered every destructive operation.
  const alreadyFull = previousRelevant?.[0] && global(previousRelevant[0]) &&
    previousRelevant.every((row) => row.effect === 'allow')
  if (alreadyFull) return false
  const nowFull = fallback && global(fallback) && relevant.every((row) => row.effect === 'allow')
  if (nowFull) return true
  return !previousRelevant || !onlyRestricts(previousRelevant, relevant)
}
