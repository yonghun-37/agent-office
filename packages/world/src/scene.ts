// Browser-safe geometry and display contracts. Migration and file access stay in the bridge.
export type * from './types.js'
export type { Assignment, SceneSnapshot } from './projection.js'
export { deriveNavigation } from './paths.js'
export { deriveOht, equipmentDock, dockApproach, previewOhtOptimization, type OhtPreview, type OhtMetrics } from './oht.js'
export { legacyPortTour, ohtRoute } from './oht-optimize.js'
export { transform, local, zoneOf, itemBounds } from './geometry.js'
export { OHT_HEIGHT, buildOhtNetwork, type OhtNetwork } from './rail-network.js'
export { isInstrumentType, equipmentTag } from './equipment.js'

import { createInterpreter, tourPool } from './projection.js'
import { compileRule, toolKey, type Tool } from './rules.js'
import type { Office } from './types.js'
export { compileRule, globMatcher, toolKey, type Tool } from './rules.js'

export function residentActorIds(office: Office) {
  return new Set(office.parts.flatMap(part => part.memberIds))
}

/** Simulate the first call in a fresh session, using the same dispatch and place selection as live work. */
export function previewTool(office: Office, tool: Tool, agent?: string) {
  const key = toolKey(tool.server, tool.tool)
  const rule = office.rules.find(rule => compileRule(rule.match)(key, tool.description))
  const assignment = createInterpreter(office).apply({
    ...tool, server: tool.server ?? undefined, agent, id: 'preview', kind: 'tool.start',
    sessionID: 'preview', created: 0,
  }).assignments[0]
  const matched = !!rule
  const activity = assignment?.activity ?? rule?.activity ?? 'other'
  const actor = assignment?.actor ?? null
  const place = assignment?.place ?? null
  return { matched, activity, actor, place, places: matched ? tourPool(office, activity) : place ? [place] : [] }
}

export { siteAccess } from './access.js'
export { createInterpreter, sceneHash, defaultActorId, eventActorId } from './projection.js'
