export * from './motion-cards.js';
export * from './types.js';
export { officeSchema, assertOffice, assertOfficeShape } from './validate.js';
export { createDefaultOffice, officeFromLegacy } from './legacy.js';
export {
  createInterpreter,
  motionCardAvailable,
  tourPool,
  type SceneSnapshot,
  type Assignment,
  type ChatLine,
} from './projection.js';
export { deriveNavigation } from './paths.js';
export { deriveOht } from './oht.js';

export { requireFabContact, siteAccess } from './access.js';

export { migrateOffice, reconcileOfficeAgents } from './migrate.js';

export { bayPresets, applyBayPreset, type BayPresetId } from './presets/index.js';
export { previewOhtOptimization, type OhtPreview, type OhtMetrics } from './oht.js';

export * from './layout.js';
export * from './routing.js';

export { prepareFabSave, repairShowerGates } from './shower-gates.js';

export { repairOfficeWindows } from './office-windows.js';
