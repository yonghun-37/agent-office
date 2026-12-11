import { zoneOf } from './geometry.js'
import type { Item, Office, OfficePart, RoutingMode } from './types.js'

export function routingMode(office: Office): RoutingMode {
  if (!office.routing.leaderAgent) return 'rules-only'
  return office.routing.mode ?? (office.routing.llmFallback ? 'rules-first' : 'leader')
}

export function routeQuestion(office: Office, question: string): RoutingDecision | undefined {
  const mode = routingMode(office)
  if (mode === 'leader') return
  const decision = matchQuestion(office, question)
  if (mode === 'rules-only' || decision.source === 'rule') return decision
}

export function isTeamLeaderDesk(office: Office, item: Item) {
  return ['workstation', 'desk'].includes(item.type) && item.capabilities.includes('seat') &&
    item.visitable !== false && item.workSpots.length > 0 &&
    zoneOf(office, item.room) === 'office' && !office.parts.some(p => p.areaId === item.room)
}

function packagingParts(office: Office): [OfficePart, OfficePart] | undefined {
  if (office.parts.length !== 2) return
  const cpkg = office.parts.find(p => p.id === 'cpkg')
  const spkg = office.parts.find(p => p.id === 'spkg')
  if (cpkg && spkg) return [cpkg, spkg]
}

export function nextMemberPart(office: Office): OfficePart | undefined {
  const pair = packagingParts(office)
  if (!pair) return office.parts.find(p => p.id === office.routing.defaultPartId)
  const [cpkg, spkg] = pair
  return cpkg.memberIds.length <= spkg.memberIds.length ? cpkg : spkg
}

// Empty lead on an occupied part is a valid administrator choice. Only select a
// lead when a stock part gets its first member or its previous lead departs.
export function removePartMember(office: Office, part: OfficePart, member: string) {
  part.memberIds = part.memberIds.filter(id => id !== member)
  if (part.leadAgent === member) {
    if (packagingParts(office) && part.memberIds.length) part.leadAgent = part.memberIds[0]
    else delete part.leadAgent
  }
}

export function addPartMember(office: Office, part: OfficePart, member: string) {
  if (!part.memberIds.length && packagingParts(office)) part.leadAgent = member
  if (!part.memberIds.includes(member)) part.memberIds.push(member)
}

export interface RoutingDecision {
  partId: string
  source: 'rule' | 'default' | 'llm' | 'leader' | 'override'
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
