import schema from './office-v4.schema.json' with { type: 'json' };
import { validBrandLogo } from './brand-logo.js';
import { Ajv } from 'ajv';
import { unreachableWorkSpot } from './paths.js';
import { hasDock, verifyOht } from './oht.js';
import type { Bounds, Office } from './types.js';

export const officeSchema = schema;
const ajv = new Ajv();
const validate = ajv.compile<Office>(officeSchema);
const legacySchema = structuredClone(schema);
legacySchema.properties.schemaVersion.const = 3;
legacySchema.definitions.agentId.pattern = '^(agent|cast)/[^\\u0000-\\u001f\\u007f]+$';
legacySchema.definitions.agentId.minLength = 6;
const validateLegacy = ajv.compile(legacySchema);

export function assertLegacyOfficeShape(
  value: unknown,
): asserts value is Omit<Office, 'schemaVersion'> & { schemaVersion: 3 } {
  if (!validateLegacy(value)) fail(ajv.errorsText(validateLegacy.errors));
}

function fail(where: string): never {
  throw new Error('Invalid office.json: ' + where);
}
function bounds(box: Bounds, key: string) {
  if (box[0] >= box[2] || box[1] >= box[3]) fail(key + ' bounds');
}
function checkParents(
  rows: Record<string, { parent?: string } | { processFrom?: string }>,
  parentOf: (id: string) => string | undefined,
) {
  for (const id of Object.keys(rows)) {
    const visited = new Set<string>();
    for (let next: string | undefined = id; next; next = parentOf(next)) {
      if (visited.has(next) || !Object.hasOwn(rows, next)) fail(id + ' reference ' + next);
      visited.add(next);
    }
  }
}
// A title, costume or privacy edit can share the most recently verified
// geometry. Compare bytes here so in-place edits cannot reuse a stale result.
let verifiedWorld: string | undefined;
function verifyPaths(office: Office) {
  const revision = JSON.stringify(office.world);
  if (revision === verifiedWorld) return;
  const missing = unreachableWorkSpot(office);
  if (missing) fail('unreachable work spot ' + missing);
  verifyOht(office);
  verifiedWorld = revision;
}
export function assertOfficeShape(value: unknown): asserts value is Office {
  if (!validate(value)) fail(ajv.errorsText(validate.errors));
}
export function assertOffice(value: unknown): asserts value is Office {
  assertOfficeShape(value);
  const { rooms, walls, bays, items } = value.world;
  const partIds = new Set(value.parts.map(p => p.id));
  const lineIds = new Set(value.lines.map(l => l.id));
  if (partIds.size !== value.parts.length || lineIds.size !== value.lines.length) fail('duplicate part or line id');
  const members = new Set<string>(), areas = new Set<string>(), assignedBays = new Set<string>();
  for (const p of value.parts) {
    if (!Object.hasOwn(rooms, p.areaId) || areas.has(p.areaId)) fail('part area ' + p.areaId);
    areas.add(p.areaId);
    if (p.leadAgent && !p.memberIds.includes(p.leadAgent)) fail('part lead ' + p.leadAgent);
    for (const id of p.lineIds) if (!lineIds.has(id)) fail('part line ' + id);
    for (const id of p.memberIds) {
      if (members.has(id) || id === value.routing.leaderAgent) fail('part member ' + id);
      members.add(id);
    }
  }
  for (const line of value.lines) for (const id of line.bayIds) {
    if (!Object.hasOwn(bays, id) || assignedBays.has(id)) fail('line bay ' + id);
    assignedBays.add(id);
  }
  if (partIds.size ? !partIds.has(value.routing.defaultPartId) : value.routing.defaultPartId !== '') fail('default part');
  if (new Set(value.routing.rules.map(r => r.id)).size !== value.routing.rules.length) fail('duplicate routing rule');
  for (const r of value.routing.rules) {
    if (!partIds.has(r.partId)) fail('routing part ' + r.partId);
    if (r.kind === 'regex') {
      try { new RegExp(r.pattern, 'iu'); } catch { fail('routing regex ' + r.pattern); }
    }
  }
  if (value.brand.logo && !validBrandLogo(value.brand.logo)) fail('brand logo');
  const room = (id: string) => Object.hasOwn(rooms, id) || fail('unknown room ' + id);
  checkParents(rooms, (id) => rooms[id].parent);
  checkParents(items, (id) => items[id].processFrom);
  const owners = new Set<string>();
  const showerSides = new Set<string>();
  for (const [id, r] of Object.entries(rooms)) bounds(r.bounds, id);
  for (const [id, b] of Object.entries(bays)) {
    room(b.room);
    bounds(b.bounds, id);
  }
  for (const [id, w] of Object.entries(walls)) {
    room(w.room);
    const length = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
    if (!length) fail(id + ' zero-length wall');
    for (const o of w.openings) {
      room(o.toRoom);
      // Rigid translation can change the computed length by floating-point roundoff.
      if (o.width <= 0 || o.at - o.width / 2 < 0 || o.at + o.width / 2 - length > 1e-9) fail(id + ' opening');
    }
  }
  for (const [id, item] of Object.entries(items)) {
    room(item.room);
    if (item.gateFor !== undefined || item.gateSide !== undefined || item.type === 'speedGate') {
      const parent = item.gateFor && items[item.gateFor];
      if (item.type !== 'speedGate' || !parent || !parent.capabilities.includes('gown') || !item.gateSide)
        fail(id + ' gate link');
      const key = item.gateFor + '/' + item.gateSide;
      if (showerSides.has(key) || parent.omittedGateSides?.includes(item.gateSide)) fail(id + ' duplicate or omitted gate');
      showerSides.add(key);
    }
    if (item.omittedGateSides && !item.capabilities.includes('gown')) fail(id + ' omitted gate sides');
    const [x, , z] = item.pose;
    const [x0, z0, x1, z1] = rooms[item.room].bounds;
    if (x < x0 || x > x1 || z < z0 || z > z1) fail(id + ' outside room');
    if (item.bay && bays[item.bay]?.room !== item.room) fail(id + ' bay');
    if (
      item.oht &&
      (!hasDock(item.type) || item.tags.includes('analysis') || item.tags.includes('metrology'))
    )
      fail(id + ' dock');
    if (item.footprint) bounds(item.footprint, id);
    if (item.scale?.some((n) => n <= 0)) fail(id + ' dimensions');
    if (new Set(item.workSpots.map((s) => s.id)).size !== item.workSpots.length) fail(id + ' duplicate spot');
    if (item.deskOwner) {
      if (owners.has(item.deskOwner) || !item.capabilities.includes('seat')) fail(id + ' desk owner');
      owners.add(item.deskOwner);
    }
  }
  const selector = (s: string) =>
    Object.hasOwn(items, s) || /^(tag|type|cap|room-type|room-tag):.+/.test(s) || fail('unknown place ' + s);
  for (const a of Object.values(value.activities)) {
    a.places.forEach(selector);
    if (a.main) selector(a.main);
    for (const i of a.indicators ?? []) {
      selector(i.at);
      i.targets.forEach(selector);
    }
  }
  if (!Object.hasOwn(value.activities, 'other')) fail('missing fallback activity other');
  for (const r of value.rules)
    if (!Object.hasOwn(value.activities, r.activity)) fail('unknown activity ' + r.activity);
  verifyPaths(value);
}
