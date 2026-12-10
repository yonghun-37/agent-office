import schema from './office-v2.schema.json' with { type: 'json' };
import { Ajv } from 'ajv';
import { deriveNavigation } from './paths.js';
import { hasDock, deriveOht } from './oht.js';
import type { Bounds, Office } from './types.js';

export const officeSchema = schema;
const ajv = new Ajv();
const validate = ajv.compile<Office>(officeSchema);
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
  const nav = deriveNavigation(office);
  const required = Object.entries(office.world.items).flatMap(([id, item]) =>
    item.visitable === false ? [] : item.workSpots.map((spot) => id + '/' + spot.id),
  );
  if (required.length) {
    const adjacent = new Map<string, string[]>();
    for (const id of Object.keys(nav.nodes)) adjacent.set(id, []);
    for (const [a, b] of nav.edges) {
      adjacent.get(a)!.push(b);
      adjacent.get(b)!.push(a);
    }
    const queue = [required[0]],
      reached = new Set(queue);
    for (let i = 0; i < queue.length; i++)
      for (const next of adjacent.get(queue[i]) ?? [])
        if (!reached.has(next)) {
          reached.add(next);
          queue.push(next);
        }
    for (const id of required) if (!nav.nodes[id] || !reached.has(id)) fail('unreachable work spot ' + id);
  }
  const rail = deriveOht(office);
  const ports = new Set(rail.nodes.map((n) => n.port));
  for (const [room, r] of Object.entries(office.world.rooms)) {
    if (r.kind !== 'cleanroom') continue;
    const ids = Object.entries(office.world.items)
      .filter(([, i]) => i.oht && (i.room === room || office.world.rooms[i.room]?.parent === room))
      .map(([id]) => id);
    if (
      ids.some((id) => !ports.has(id)) ||
      (ids.length > 1 &&
        rail.links.filter(([a, b]) => ids.includes(a) && ids.includes(b)).length < ids.length - 1)
    )
      fail('disconnected OHT in ' + room);
  }
  verifiedWorld = revision;
}
export function assertOfficeShape(value: unknown): asserts value is Office {
  if (!validate(value)) fail(ajv.errorsText(validate.errors));
}
export function assertOffice(value: unknown): asserts value is Office {
  assertOfficeShape(value);
  const { rooms, walls, bays, items } = value.world;
  const room = (id: string) => Object.hasOwn(rooms, id) || fail('unknown room ' + id);
  checkParents(rooms, (id) => rooms[id].parent);
  checkParents(items, (id) => items[id].processFrom);
  const owners = new Set<string>();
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
      if (o.width <= 0 || o.at - o.width / 2 < 0 || o.at + o.width / 2 > length) fail(id + ' opening');
    }
  }
  for (const [id, item] of Object.entries(items)) {
    room(item.room);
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
