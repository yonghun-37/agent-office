import type {Manifest} from '../types';
import {inventory} from './catalog.ts';
import {newId} from './dom.ts';
import {floorBounds, mergeLayout, placedItems, validateLayout} from './model.ts';
import type {Bounds, ItemEdit, Overlay, PlacedItem} from './model';
import {contains, overlaps, relocatePoint, WALK_CLEARANCE} from './navigation.ts';

export interface Point {x: number; z: number}

export function toggleSelection(ids: readonly string[], id: string, extend: boolean): string[] {
  if (!extend) return id ? [id] : [];
  return ids.includes(id) ? ids.filter(old => old !== id) : extendSelection(ids, [id]);
}

export function extendSelection(ids: readonly string[], hits: readonly string[]): string[] {
  return [...new Set([...ids, ...hits].filter(Boolean))];
}

export function snapCoordinate(value: number, free = false): number {
  return free ? value : Math.round(value * 4) / 4;
}

export function selectionCenter(rows: readonly Point[]): Point {
  if (!rows.length) throw Error('배치 항목을 선택하세요.');
  const sum = rows.reduce((p, row) => ({x: p.x + row.x, z: p.z + row.z}), {x: 0, z: 0});
  return {x: sum.x / rows.length, z: sum.z / rows.length};
}

export function moveSelection(overlay: Overlay, rows: readonly PlacedItem[], dx: number, dz: number): Overlay {
  const items = {...overlay.items};
  for (const row of rows) {
    if (!row.movable) throw Error('이동할 수 없는 항목입니다 · ' + row.label);
    items[row.id] = {...items[row.id], x: row.x + dx, z: row.z + dz};
  }
  return {...overlay, items};
}

const normalizeYaw = (yaw: number) => (yaw % 360 + 360) % 360;

export function rotateSelection(overlay: Overlay, rows: readonly PlacedItem[], degrees: number): Overlay {
  const items = {...overlay.items};
  const center = selectionCenter(rows);
  const radians = degrees * Math.PI / 180, sin = Math.sin(radians), cos = Math.cos(radians);
  for (const row of rows) {
    if (!row.rotatable || (rows.length > 1 && !row.movable))
      throw Error('회전할 수 없는 항목입니다 · ' + row.label);
    const x = row.x - center.x, z = row.z - center.z;
    items[row.id] = {
      ...items[row.id], yaw: normalizeYaw(row.yaw + degrees),
      ...(rows.length > 1 && {x: center.x + x*cos + z*sin, z: center.z - x*sin + z*cos}),
    };
  }
  return {...overlay, items};
}

type Occupied = {has(id: string): boolean};

export function deletionReason(item: PlacedItem | 'airlock', occupied?: Occupied): string | null {
  if (item === 'airlock') return '에어락은 사무실과 팹을 연결하는 필수 통로입니다.';
  if (item.type === 'stocker') return '스토커는 OHT 반송에 필요한 설비입니다.';
  if (occupied?.has(item.id) || item.desk_owner || (item.group === 'desk' && !item.deletable))
    return '팀원이 사용하거나 배정받은 책상입니다 · ' + item.label;
  if (!item.deletable) return '작업에 필요한 스테이션입니다 · ' + item.label;
  return null;
}

export function deleteSelection(base: Manifest, overlay: Overlay, ids: readonly string[], occupied?: Occupied): Overlay {
  const rows = new Map(placedItems(base, overlay).map(row => [row.id, row]));
  const {sources} = inventory(base);
  const items = {...overlay.items};
  for (const id of ids) {
    const row = id === 'airlock' ? 'airlock' : rows.get(id);
    if (!row) throw Error('배치 항목을 찾을 수 없습니다 · ' + id);
    const reason = deletionReason(row, occupied);
    if (reason) throw Error(reason);
    if (sources.has(id)) items[id] = null;
    else delete items[id];
  }
  const next = {...overlay, items};
  const reason = validateLayout(base, next);
  if (reason) throw Error(reason);
  return next;
}

export function copySelection(rows: readonly PlacedItem[]): PlacedItem[] {
  if (!rows.length) throw Error('복사할 항목을 선택하세요.');
  const fixed = rows.find(row => !row.addable);
  if (fixed) throw Error('복제할 수 없는 필수 설비입니다 · ' + fixed.label);
  return structuredClone([...rows]);
}

/** Candidate overlays stay outside the draft history until a validated release. */
export interface DragState {
  start: Point;
  proposal?: Overlay;
  reason: string | null;
  cancelled: boolean;
}

export const beginDrag = (start: Point): DragState => ({start, cancelled: false, reason: null});

export function previewDrag(drag: DragState, proposal: Overlay, reason: string | null): DragState {
  return drag.cancelled ? drag : {...drag, proposal, reason};
}

export const cancelDrag = (drag: DragState): DragState => ({...drag, proposal: undefined, cancelled: true});
export const finishDrag = (drag: DragState): Overlay | null =>
  drag.cancelled || drag.reason !== null ? null : drag.proposal ?? null;

type Key = Pick<KeyboardEvent,'key'> & Partial<Pick<KeyboardEvent,
  'ctrlKey'|'metaKey'|'altKey'|'shiftKey'|'isComposing'|'target'|'defaultPrevented'>>;
type Intent = {type:'rotate'; degrees:number} | {type:'nudge'; dx:number; dz:number} |
  {type:'copy'|'paste'|'duplicate'|'undo'|'redo'|'help'|'delete'|'cancel'};

export function shortcutIntent(event: Key): Intent | null {
  const target = event.target as HTMLElement | null | undefined;
  if (event.isComposing || event.defaultPrevented || target?.isContentEditable ||
      target?.closest?.('input,textarea,select,dialog[open],[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"],[role="textbox"]')) return null;
  const key = event.key.toLowerCase();
  if (key === 'escape') return {type:'cancel'};
  if (event.altKey) return null;
  if (event.ctrlKey || event.metaKey) {
    if (key === 'z') return {type: event.shiftKey ? 'redo' : 'undo'};
    if (event.shiftKey) return null;
    if (key === 'y') return {type:'redo'};
    if (key === 'c') return {type:'copy'};
    if (key === 'v') return {type:'paste'};
    if (key === 'd') return {type:'duplicate'};
    return null;
  }
  if (key === 'r') return {type:'rotate', degrees:event.shiftKey ? -90 : 90};
  if (key === 'backspace' || key === 'delete') return {type:'delete'};
  if (key === '?') return {type:'help'};
  const step = event.shiftKey ? 1 : .25;
  switch (key) {
    case 'arrowleft': return {type:'nudge', dx:-step, dz:0};
    case 'arrowright': return {type:'nudge', dx:step, dz:0};
    case 'arrowup': return {type:'nudge', dx:0, dz:-step};
    case 'arrowdown': return {type:'nudge', dx:0, dz:step};
    default: return null;
  }
}

/** Walk quarter-metre grid points by increasing distance, allocating one thin ring at a time. */
function* nearby(limit: number): Generator<Point> {
  for (let radius = 1; radius <= Math.ceil(limit * 4); radius++) {
    const ring: Point[] = [];
    const outer = radius * radius, inner = (radius - 1) ** 2;
    for (let z = -radius; z <= radius; z++) {
      const first = z*z > inner ? 0 : Math.floor(Math.sqrt(inner - z*z)) + 1;
      const last = Math.floor(Math.sqrt(outer - z*z));
      for (let x = first; x <= last; x++) {
        ring.push({x: x/4, z: z/4});
        if (x) ring.push({x: -x/4, z: z/4});
      }
    }
    ring.sort((a,b) => (a.x*a.x + a.z*a.z) - (b.x*b.x + b.z*b.z));
    yield* ring;
  }
}

/** Duplicate searches local grid points. Pasting to an explicit cursor stays at that location. */
export function pasteSelection(base: Manifest, overlay: Overlay, copied: readonly PlacedItem[], at?: Point):
    {overlay: Overlay; ids: string[]} {
  const rows = copySelection(copied);
  const center = selectionCenter(rows);
  const {sources, choices} = inventory(base);
  const ids: string[] = [];
  const reserved = new Set([...sources.keys(), ...Object.keys(overlay.items), ...Object.keys(base.office.zones),
    ...base.stations.map(s => s.id), ...(base.cleanroom.instruments ?? []).map(i => i.id),
    ...Object.keys(base.office.navigation.nodes), ...base.office.navigation.obstacles.map(b => b.id)]);
  const instrumentCopies = new Map<string,string>();
  for (const row of rows) {
    const slug = row.id.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
    const prefix = /^[a-z]/.test(slug) ? slug : (slug ? 'item-' + slug : 'item');
    let id: string;
    do {
      // Direct activity bindings can outlive a deleted prop. Its next copy needs a fresh identity.
      const suffix = '-' + newId('copy');
      id = prefix.slice(0, 96 - suffix.length) + suffix;
    } while (reserved.has(id));
    ids.push(id);
    reserved.add(id);
    if (row.instrumentId) instrumentCopies.set(row.instrumentId, id);
  }
  const origin = at ?? {x:snapCoordinate(center.x), z:snapCoordinate(center.z)};
  const entries: ItemEdit[] = rows.map(row => ({
    type: row.type, x: origin.x + (row.x - center.x), z: origin.z + (row.z - center.z),
    yaw: normalizeYaw(row.yaw), color: row.color, accent: row.accent,
    ...(row.customLabel && {label: row.customLabel}),
    ...(row.visitable !== undefined && {visitable: row.visitable}),
    ...(row.boundStation && {station: row.boundStation}),
    ...(row.linked_instrument && {linked_instrument: instrumentCopies.get(row.linked_instrument) ?? row.linked_instrument}),
  }));
  function proposal(dx: number, dz: number): Overlay {
    const items = {...overlay.items};
    entries.forEach((edit,i) => { items[ids[i]] = {...edit, x: edit.x! + dx, z: edit.z! + dz}; });
    return {...overlay, items};
  }
  const original = proposal(0,0);
  if (at) {
    const reason = validateLayout(base, original);
    if (reason) throw Error(reason);
    return {overlay: original, ids};
  }
  // Eliminate footprint collisions before deriving walking routes and rebuilding OHT.
  const world = mergeLayout(base, overlay);
  const blocks = world.office.navigation.obstacles.map(b => b.bounds);
  const copies = placedItems(base, original).filter(i => ids.includes(i.id));
  const floors = copies.map(row => floorBounds(base,overlay,row.zone));
  const requiredSpots = placedItems(base,overlay).flatMap(row => base.office.navigation.nodes[row.spot]
    ? [world.office.navigation.nodes[row.spot]] : []);
  const approaches = copies.map(row => {
    const template = choices.get(row.type)!;
    const p = base.office.navigation.nodes[template.spot];
    return p && relocatePoint(p, template.position, [row.x, 0, row.z], row.yaw * Math.PI/180 - template.radians);
  });
  function blocksPoint(bounds: Bounds, x: number, z: number) {
    return x > bounds[0] - WALK_CLEARANCE && x < bounds[2] + WALK_CLEARANCE &&
      z > bounds[1] - WALK_CLEARANCE && z < bounds[3] + WALK_CLEARANCE;
  }
  const availableInstruments = new Set([...(world.cleanroom.instruments ?? []).map(i=>i.id), ...instrumentCopies.values()]);
  if (entries.some(edit=>edit.linked_instrument && !availableInstruments.has(edit.linked_instrument)))
    throw Error('복사한 설비에 연결된 분석 장비를 찾을 수 없습니다.');
  if (copies.some((a,i)=>copies.slice(i+1).some(b=>overlaps(a.bounds,b.bounds))))
    throw Error('복제할 항목의 배치 범위가 서로 겹칩니다.');
  const [left, north, right, south] = floors[0];
  const limit = Math.hypot(Math.max(Math.abs(copies[0].x-left), Math.abs(copies[0].x-right)),
    Math.max(Math.abs(copies[0].z-north), Math.abs(copies[0].z-south)));
  for (const {x, z} of nearby(limit)) {
    const fits = copies.every((row,i) => {
      const b = row.bounds;
      const moved: Bounds = [b[0]+x, b[1]+z, b[2]+x, b[3]+z];
      const approach = approaches[i];
      return contains(floors[i], moved) && !blocks.some(other => overlaps(moved, other)) &&
        !requiredSpots.some(p => p && blocksPoint(moved, p[0], p[2])) &&
        !(approach && blocks.some(b => blocksPoint(b, approach[0]+x, approach[2]+z)));
    });
    if (!fits) continue;
    const candidate = proposal(x,z);
    if (validateLayout(base, candidate) === null) return {overlay:candidate, ids};
  }
  throw Error('모든 선택 항목을 복제할 빈 공간과 통로가 없습니다.');
}
