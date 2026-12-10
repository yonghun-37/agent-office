import type { Office } from './types.js'

export interface RoutingDecision {
  partId: string
  source: 'rule' | 'default' | 'llm' | 'override'
  ruleId?: string
  pattern?: string
}

const folded = (text: string) => text.normalize('NFC').trim().toLowerCase()

/** Used by the composer, the unsaved settings preview and the bridge. */
export function matchQuestion(office: Office, question: string): RoutingDecision {
  const text = question.normalize('NFC'),
    literal = folded(text)
  for (const rule of office.routing.rules) {
    const pattern = rule.pattern.trim()
    if (!pattern || !office.parts.some((part) => part.id === rule.partId)) continue
    let matches = false
    if (rule.kind === 'regex') {
      try {
        matches = new RegExp(pattern.normalize('NFC'), 'iu').test(text)
      } catch {
        // A rule can be incomplete while the administrator types in the preview.
      }
    } else if (rule.kind === 'line') {
      const line = office.lines.find((line) => folded(line.name) === folded(pattern) || line.id === pattern)
      const names = line ? [line.name, ...line.name.split(/[()/]/)] : []
      matches = names.some((name) => folded(name) && literal.includes(folded(name)))
    } else {
      matches = pattern.split(/[,，]/).some((word) => folded(word) && literal.includes(folded(word)))
    }
    if (matches) return { partId: rule.partId, source: 'rule', ruleId: rule.id, pattern }
  }
  return { partId: office.routing.defaultPartId, source: 'default' }
}
