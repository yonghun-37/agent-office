export * from './types.js';
export { officeSchema, assertOffice } from './validate.js';
export { createDefaultOffice, officeFromLegacy } from './legacy.js';
export {
  createInterpreter,
  tourPool,
  type SceneSnapshot,
  type Assignment,
  type ChatLine,
} from './projection.js';
export { deriveNavigation } from './paths.js';
export { deriveOht } from './oht.js';

export { siteAccess } from './access.js';

export { migrateOffice } from './migrate.js';
