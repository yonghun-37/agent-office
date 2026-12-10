// Browser-safe geometry and display contracts. Migration and file access stay in the bridge.
export type * from './types.js'
export type { Assignment, SceneSnapshot } from './projection.js'
export { deriveNavigation } from './paths.js'
export { deriveOht, equipmentDock, dockApproach } from './oht.js'
export { transform, zoneOf, itemBounds } from './geometry.js'
export { OHT_HEIGHT, buildOhtNetwork, type OhtNetwork } from './rail-network.js'
export { isInstrumentType, equipmentTag } from './equipment.js'
