import type { Bounds } from '../office-layout';
import type { Manifest, Position } from '../types';
import { planFabRails, railObstacles } from '../fab-rails.ts';
import type { ProcessEquipmentType } from '../props/catalog';
import { validLabel } from '../display-settings.ts';
import { signPlaces } from './scene-labels.ts';
import { inventory, itemSpotId } from './catalog.ts';
import type { CatalogEntry, Template } from './catalog';
import { contains, inside, overlaps, patchNavigation, relocateBounds, relocatePoint } from './navigation.ts';
import { fitMeetingFurniture } from './meeting-room.ts';
import { floorBounds, mergeRooms, perimeterRoom } from './rooms.ts';
import type { Zone } from './catalog';

export { catalog, itemSpotId } from './catalog.ts';
export { floorBounds } from './rooms.ts';
export type { Bounds, CatalogEntry, Zone };
export type ItemEdit = {
  label?: string;
  type?: string;
  x?: number;
  z?: number;
  yaw?: number;
  color?: string;
  accent?: string;
  linked_instrument?: string;
  visitable?: boolean;
  station?: string;
  desk_owner?: string;
};
export type Overlay = {
  version: 1;
  signs?: Record<string, string>;
  items: Record<string, ItemEdit | null>;
  sizes?: Partial<Record<Zone, { width: number; depth: number }>>;
  rooms?: Record<string, Manifest['office']['layout']['rooms'][string] | null>;
};
export interface PlacedItem extends CatalogEntry {
  customLabel?: string;
  id: string;
  x: number;
  z: number;
  yaw: number;
  bounds: Bounds;
  color: string;
  accent: string;
  spot: string;
  linked_instrument?: string;
  instrumentId?: string;
  visitable?: boolean;
  station?: string;
  desk_owner?: string;
  boundStation?: string;
  movable: boolean;
  rotatable: boolean;
  deletable: boolean;
}
export const emptyOverlay = (): Overlay => ({ version: 1, items: {} });
/** Transfer an explicit assignment in one undoable overlay edit. */
export function setDeskOwner(overlay: Overlay, id: string, owner: string): Overlay {
  const items = { ...overlay.items };
  for (const [key, edit] of Object.entries(items)) {
    if (!edit?.desk_owner || (key !== id && edit.desk_owner !== owner)) continue;
    const { desk_owner, ...rest } = edit;
    if (Object.keys(rest).length) items[key] = rest;
    else delete items[key];
  }
  if (owner) items[id] = { ...items[id], desk_owner: owner };
  return { ...overlay, items };
}

const degrees = (r: number) => (r * 180) / Math.PI;
const radians = (d: number) => (d * Math.PI) / 180;
const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-z][a-z0-9-]{0,95}$/.test(id) && id !== 'constructor' && id !== 'prototype';
const dict = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const only = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every((k) => keys.includes(k));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const snapped = (v: unknown, scale: number) => finite(v) && Math.abs(Math.round(v * scale) - v * scale) < 1e-7;

// Keep existing BG room names readable and editable. A new/imported name still
// needs to meet the 40-character limit, including when reusing a room ID.
const savedRoomNames = new WeakMap<Manifest, Map<string,string>>();
export function rememberSavedRoomNames(base: Manifest, overlay: Overlay) {
  const legacy = new Map<string,string>();
  for (const [id,room] of Object.entries(overlay.rooms ?? {})) {
    const name = room?.label;
    if (typeof name !== 'string') continue;
    const length = Array.from(name).length;
    if (length > 40 && length <= 128 && name.trim() && !/\p{C}/u.test(name)) legacy.set(id,name);
  }
  savedRoomNames.set(base,legacy);
}

function checkOverlay(base: Manifest, value: unknown): asserts value is Overlay {
  if (
    !dict(value) ||
    value.version !== 1 ||
    !dict(value.items) ||
    !only(value, ['version', 'items', 'sizes', 'rooms', 'signs'])
  )
    throw Error('지원하지 않는 배치 오버레이 형식입니다.');
  if ('signs' in value) {
    const known = signPlaces(base);
    if (!dict(value.signs) || !Object.entries(value.signs).every(([key,name]) => known.has(key) && validLabel(name)))
      throw Error('현장 표지판 이름을 확인하세요.');
  }
  const { sources, choices } = inventory(base);
  const availableIds = new Set([
    ...sources.keys(),
    ...base.office.navigation.obstacles.map((o) => o.id),
    ...Object.keys(base.office.navigation.nodes),
    ...base.stations.map((s) => s.id),
    ...(base.cleanroom.instruments ?? []).map((i) => i.id),
    ...Object.keys(base.office.zones),
  ]);
  const owners = new Set<string>();
  for (const [id, edit] of Object.entries(value.items)) {
    const source = sources.get(id);
    if (!validId(id)) throw Error('올바르지 않은 배치 ID · ' + id);
    if (edit === null) {
      if (!source?.deletable) throw Error('기존 작업에 필요한 배치이거나 없는 배치입니다 · ' + id);
      continue;
    }
    if (
      !dict(edit) ||
      !only(edit, ['label', 'type', 'x', 'z', 'yaw', 'color', 'accent', 'linked_instrument', 'visitable', 'station', 'desk_owner'])
    )
      throw Error('배치 속성 오류 · ' + id);
    if ('label' in edit && !validLabel(edit.label)) throw Error('배치 이름을 확인하세요 · ' + id);
    const choice = typeof edit.type === 'string' ? choices.get(edit.type) : undefined;
    if (
      source
        ? 'type' in edit && edit.type !== source.type
        : !choice?.addable || !('x' in edit && 'z' in edit) || availableIds.has(id)
    )
      throw Error('배치할 수 없는 유형 또는 ID · ' + id);
    for (const axis of ['x', 'z'])
      if (axis in edit && !finite(edit[axis])) throw Error('유한한 좌표를 입력하세요 · ' + id);
    if (
      'yaw' in edit &&
      (!finite(edit.yaw) || edit.yaw < 0 || edit.yaw >= 360 || source?.rotatable === false)
    )
      throw Error('회전값을 확인하세요 · ' + id);
    for (const k of ['color', 'accent'])
      if (k in edit && (typeof edit[k] !== 'string' || !/^#[0-9a-f]{6}$/i.test(edit[k] as string)))
        throw Error('색상 형식을 확인하세요 · ' + id);
    const group = (source ?? choice)!.group;
    if ('desk_owner' in edit) {
      const owner = edit.desk_owner;
      if (group !== 'desk' || typeof owner !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,127}$/.test(owner) || owners.has(owner))
        throw Error('책상 한 개에만 자리 주인을 지정하세요 · ' + id);
      owners.add(owner);
    }
    if ('linked_instrument' in edit && (group !== 'pkg' || !validId(edit.linked_instrument)))
      throw Error('장비 연결을 확인하세요 · ' + id);
    if (
      'visitable' in edit &&
      (typeof edit.visitable !== 'boolean' || (group !== 'pkg' && group !== 'instrument'))
    )
      throw Error('방문 속성 오류 · ' + id);
    if ('station' in edit && !base.stations.some((s) => s.id === edit.station))
      throw Error('연결할 스테이션이 없습니다 · ' + id);
  }
  if ('sizes' in value) {
    if (!dict(value.sizes) || !only(value.sizes, ['office', 'cleanroom'])) throw Error('층 크기를 확인하세요.');
    for (const [zone, size] of Object.entries(value.sizes)) {
      const b = floorBounds(base, emptyOverlay(), zone as Zone);
      if (
        !dict(size) ||
        !only(size, ['width', 'depth']) ||
        !finite(size.width) ||
        !finite(size.depth) ||
        size.width <= 0 ||
        size.depth <= 0 ||
        size.width > 500 ||
        size.depth > 500 ||
        (!snapped(size.width, 2) && Math.abs(size.width - (b[2] - b[0])) > 0.00001) ||
        (!snapped(size.depth, 2) && Math.abs(size.depth - (b[3] - b[1])) > 0.00001)
      )
        throw Error('층 크기는 0.5m 단위로 설정하세요 (최대 500m).');
    }
  }
  if ('rooms' in value) {
    if (!dict(value.rooms)) throw Error('방 목록 형식이 올바르지 않습니다.');
    for (const [id, room] of Object.entries(value.rooms)) {
      const old = base.office.layout.rooms[id];
      const initialFloor = floorBounds(base, emptyOverlay(), 'office');
      const resized =
        old && perimeterRoom(old.bounds, initialFloor, floorBounds(base, value as Overlay, 'office'));
      if (!validId(id) || (room === null && !old)) throw Error('올바르지 않은 방 ID · ' + id);
      if (room === null) continue;
      if (
        !dict(room) ||
        (!only(room, ['label', 'bounds', 'finish', 'scaleTable']) || ('scaleTable' in room && (id !== 'meeting' || typeof room.scaleTable !== 'boolean'))) ||
        (!validLabel(room.label) && !(typeof room.label === 'string' && savedRoomNames.get(base)?.get(id) === room.label)) ||
        !['carpet', 'wood', 'tile'].includes(String(room.finish)) ||
        !Array.isArray(room.bounds) ||
        room.bounds.length !== 4 ||
        !room.bounds.every((v, i) => finite(v) && (v === old?.bounds[i] || v === resized?.[i] || snapped(v, 2))) ||
        room.bounds[0] >= room.bounds[2] ||
        room.bounds[1] >= room.bounds[3]
      )
        throw Error('방 이름·경계·바닥재를 확인하세요 · ' + id);
    }
  }
}

interface Placement {
  item: PlacedItem;
  template: Template;
  source?: Template;
  edit?: ItemEdit;
  pos: Position;
  delta: number;
}
function placements(base: Manifest, overlay: Overlay) {
  const { sources, choices } = inventory(base);
  const rows: Placement[] = [];
  for (const id of new Set([...sources.keys(), ...Object.keys(overlay.items)])) {
    const source = sources.get(id),
      edit = overlay.items[id];
    if (edit === null) continue;
    const t = source ?? choices.get(edit?.type ?? '');
    if (!t) throw Error('알 수 없는 배치 유형 · ' + id);
    const pos: Position = [edit?.x ?? t.position[0], t.position[1], edit?.z ?? t.position[2]];
    const angle = edit?.yaw !== undefined ? radians(edit.yaw) : (source?.radians ?? 0);
    const delta = angle - t.radians;
    const bounds = relocateBounds(t.bounds, t.position, pos, delta);
    const spot = source?.spot ?? itemSpotId(id);
    const {
      type,
      label,
      group,
      zone,
      width,
      depth,
      bodyColor,
      accentColor,
      defaultMotion,
      addable,
      movable,
      rotatable,
    } = t;
    const item: PlacedItem = {
      id,
      type,
      label: edit?.label ?? t.prop.params?.label ?? label,
      customLabel: edit?.label,
      group,
      zone,
      width,
      depth,
      bodyColor,
      accentColor,
      defaultMotion,
      addable,
      movable,
      rotatable,
      asset: t.asset,
      tag: t.tag,
      oht: t.oht,
      yaw: degrees(angle),
      x: pos[0],
      z: pos[2],
      spot,
      bounds,
      color: edit?.color ?? t.prop.params?.colors?.[bodyColor] ?? bodyColor,
      accent: edit?.accent ?? t.prop.params?.accent ?? accentColor,
      linked_instrument: edit?.linked_instrument ?? t.linked_instrument,
      visitable: edit?.visitable ?? t.visitable,
      station: edit?.station ?? source?.station,
      boundStation: edit?.station,
      desk_owner: edit?.desk_owner,
      deletable: source?.deletable ?? true,
      instrumentId: group === 'instrument' ? (source?.key ?? id) : undefined,
    };
    rows.push({ template: t, source, item, edit, pos, delta });
  }
  return rows;
}
export function placedItems(base: Manifest, overlay: Overlay): PlacedItem[] {
  return placements(fitMeetingFurniture(base,overlay), overlay).map((row) => row.item);
}

function belongs(t: Template, id: string) {
  if (id === t.id) return true;
  if (t.group === 'desk' || t.source === 'station')
    return id === t.spot + '-chair-back' || id === t.key + '-reading-ledge';
  if (t.source === 'instrument') return id.startsWith(t.id + '-') && id.endsWith('-foot');
  return t.id === 'meeting-table' && id.startsWith('meeting-rear-chair-');
}

function mergeItems(
  base: Manifest,
  m: Manifest,
  overlay: Overlay,
  rows: Placement[],
  changed: Set<string>,
  seatOwners: Map<string, Set<string>>,
) {
  const { navigation: nav, layout } = m.office;
  const { sources } = inventory(base);
  const original = base.office.navigation;
  for (const [id, edit] of Object.entries(overlay.items)) {
    if (edit !== null) continue;
    const t = sources.get(id)!;
    if (t.source === 'furniture') layout.furniture = layout.furniture.filter((f) => f.id !== t.key);
    if (t.source === 'pkg') m.cleanroom.equipment = m.cleanroom.equipment?.filter((f) => f.id !== t.key);
    if (t.source === 'instrument')
      m.cleanroom.instruments = m.cleanroom.instruments?.filter((f) => f.id !== t.key);
    nav.obstacles = nav.obstacles.filter((o) => !belongs(t, o.id));
    delete nav.nodes[t.spot];
    delete nav.facing[t.spot];
    for (const s of m.stations) {
      if (s.fab_route) s.fab_route = s.fab_route.filter((k) => k !== t.key);
      if (s.fab_pool) s.fab_pool = s.fab_pool.filter((k) => k !== t.key);
    }
    for (const e of m.cleanroom.equipment ?? []) if (e.process_from === t.key) delete e.process_from;
  }
  for (const { item, source: t, template, edit: patch, pos, delta } of rows) {
    const missingSeat = item.group === 'desk' && !original.nodes[template.spot];
    const edit = patch ?? (missingSeat ? {} : undefined);
    const { id, spot } = item,
      key = t?.key ?? id,
      angle = edit?.yaw === undefined ? (t?.radians ?? 0) : radians(edit.yaw);
    const seated =
      item.group === 'desk' || ['kiosk', 'catalogShelf', 'libraryShelf'].includes(item.type);
    if (seated) seatOwners.set(spot, new Set([id, spot + '-chair-back', key + '-reading-ledge']));
    if (!edit) continue;
    const geo = missingSeat || !t || edit.x !== undefined || edit.z !== undefined || edit.yaw !== undefined;
    const prop = structuredClone(template.prop);
    if (edit.label !== undefined) (prop.params ??= {}).label = edit.label;
    if (edit.color || edit.accent) {
      prop.params ??= {};
      prop.params.colors = {
        ...prop.params.colors,
        ...(edit.color && { [template.bodyColor]: edit.color }),
        ...(edit.accent && { [template.accentColor]: edit.accent }),
      };
      if (edit.accent) prop.params.accent = edit.accent;
    }
    const transform = (p: Position) => relocatePoint(p, template.position, pos, delta);
    if (geo) {
      const owned = original.obstacles.filter((o) => belongs(template, o.id));
      for (const o of owned) {
        const name =
          o.id === template.id
            ? id
            : o.id === template.spot + '-chair-back'
              ? spot + '-chair-back'
              : o.id.replace(template.key, key);
        if (!t && name !== id && template.id === 'meeting-table') continue;
        const replacement = { id: name, bounds: relocateBounds(o.bounds, template.position, pos, delta) };
        nav.obstacles = nav.obstacles.filter((other) => other.id !== name);
        nav.obstacles.push(replacement);
        changed.add(name);
      }
      if (!owned.some((o) => o.id === template.id)) {
        nav.obstacles.push({ id, bounds: item.bounds });
        changed.add(id);
      }
      if (original.nodes[template.spot]) {
        nav.nodes[spot] = transform(original.nodes[template.spot]);
        nav.facing[spot] = (original.facing[template.spot] ?? Math.PI) + delta;
      }
      if (missingSeat) {
        const origin: Position = [0, 0, 0],
          back = spot + '-chair-back';
        nav.nodes[spot] = relocatePoint([0, 0, 1.06], origin, pos, angle);
        nav.facing[spot] = Math.PI + angle;
        nav.obstacles.push({ id: back, bounds: relocateBounds([-0.52, 1.465, 0.52, 1.605], origin, pos, angle) });
        changed.add(back);
      }
      if (t?.id === 'meeting-table') {
        for (const member of base.team?.members ?? []) {
          const node = 'meeting-' + member.id;
          if (original.nodes[node]) {
            nav.nodes[node] = transform(original.nodes[node]);
            nav.facing[node] = (original.facing[node] ?? 0) + delta;
          }
        }
      }
      if (t?.id === 'work-copier' && original.nodes['print-pickup'])
        nav.nodes['print-pickup'] = transform(original.nodes['print-pickup']);
    }

    if (t?.source === 'member') {
      const member = m.team!.members.find((s) => s.id === key)!;
      if (edit.desk_owner) member.desk_owner = edit.desk_owner;
      member.desk = pos;
      member.desk_prop = prop;
      layout.deskYaw[key] = angle;
      if (member.id === 'leader' && m.office.zones.other) m.office.zones.other.position = pos;
    } else if (t?.source === 'zone') {
      Object.assign(m.office.zones[key], { label: item.label, position: pos, prop, yaw: angle });
    } else if (item.group === 'station') {
      let station = t && m.stations.find((s) => s.id === key);
      if (!station) {
        station = {
          id: key,
          label: item.label,
          member: m.stations.find((s) => s.id === m.default_station)!.member,
          zone: key,
          prop,
          spot,
          requires_cleanroom: false,
          tool_kinds: [],
          tool_name_patterns: [],
        };
        m.stations.push(station);
        m.office.zones[key] = { label: item.label, position: pos };
      } else if (m.office.zones[station.zone]) m.office.zones[station.zone].position = pos;
      if (edit.label && station.zone === station.id && m.office.zones[station.zone])
        m.office.zones[station.zone].label = edit.label;
      Object.assign(station, { label: item.label, position: pos, prop, yaw: angle, spot });
    } else if (item.group === 'instrument' || item.group === 'pkg') {
      const fields = {
        id: key,
        label: item.label,
        position: pos,
        prop,
        yaw: angle,
        spot,
        visitable: item.visitable,
      };
      if (item.group === 'pkg') {
        const machines = (m.cleanroom.equipment ??= []);
        const machine = {
          ...fields,
          oht_port: item.oht,
          linked_instrument: item.linked_instrument!,
          prop: { ...prop, type: prop.type as ProcessEquipmentType },
        };
        const old = machines.find((e) => e.id === key);
        if (old) Object.assign(old, machine);
        else machines.push(machine);
      } else {
        const instruments = (m.cleanroom.instruments ??= []);
        const old = instruments.find((e) => e.id === key);
        if (old) Object.assign(old, fields);
        else instruments.push(fields);
        const station = m.stations.find((s) => s.spot === spot);
        if (station) Object.assign(station, { ...(edit.label && {label:edit.label}), position: pos, yaw: angle, prop });
        if (item.type === 'queryTool') {
          m.cleanroom.query_tool.position = pos;
          if (geo && m.cleanroom.oht_path) {
            const path = m.cleanroom.oht_path;
            path[path.length - 1] = transform(path.at(-1)!);
          }
        }
        if (item.type === 'stocker') {
          const stocker = m.cleanroom.stocker;
          if (edit.label) stocker.label = edit.label;
          stocker.position = pos;
          stocker.prop = prop;
          Object.assign(stocker, { yaw: angle });
          if (geo) {
            stocker.generic_position = transform(stocker.generic_position);
            for (const slot of stocker.slots) slot.position = transform(slot.position);
            const path = m.cleanroom.oht_path;
            if (path) for (let i = 0; i < 2; i++) path[i] = transform(path[i]);
          }
        }
      }
    } else {
      const record = { id: key, position: pos, prop, yaw: angle, ...(edit.desk_owner && {desk_owner: edit.desk_owner}) };
      const previous = t && layout.furniture.find((f) => f.id === key);
      if (previous) Object.assign(previous, record);
      else layout.furniture.push(record);
    }
  }
  const instruments = new Set(m.cleanroom.instruments?.map((i) => i.id));
  for (const e of m.cleanroom.equipment ?? [])
    if (!instruments.has(e.linked_instrument)) throw Error('연결된 분석 장비를 확인하세요 · ' + e.id);
}

function roomLimit(base: Manifest, overlay: Overlay, placement: Placement): Bounds | undefined {
  for (const [id, room] of Object.entries(overlay.rooms ?? {})) {
    const old = base.office.layout.rooms[id];
    if (
      placement.source &&
      old &&
      room &&
      placement.item.zone === 'office' &&
      contains(old.bounds, placement.item.bounds) &&
      old.bounds.some((v, i) => v !== room.bounds[i])
    )
      return room.bounds;
  }
}

export function mergeLayout(base: Manifest, overlay: Overlay): Manifest {
  checkOverlay(base, overlay);
  const original = base;
  base = fitMeetingFurniture(base,overlay);
  const m = structuredClone(base),
    changed = new Set<string>(),
    seated = new Map<string, Set<string>>();
  const office = floorBounds(base, overlay, 'office'),
    fab = floorBounds(base, overlay, 'cleanroom');
  const [ax, , az] = base.airlock.position;
  const gate: Bounds = [ax - 2.2, az - 1.84, ax + 2.2, az + 1.84];
  if (
    office[0] > gate[0] ||
    fab[2] < gate[2] ||
    Math.max(office[1], fab[1]) > gate[1] ||
    Math.min(office[3], fab[3]) < gate[3]
  )
    throw Error('에어락 통로를 바닥 안에 유지하세요.');
  const rows = placements(base, overlay);
  mergeRooms(base, overlay, m, changed);
  if (base !== original) {
    const oldBounds = new Map(original.office.navigation.obstacles.map(o=>[o.id,o.bounds]));
    for (const obstacle of base.office.navigation.obstacles) {
      if (obstacle.bounds.some((value,i)=>value !== oldBounds.get(obstacle.id)?.[i])) changed.add(obstacle.id);
    }
  }
  mergeItems(base, m, overlay, rows, changed, seated);
  if (overlay.signs) {
    const signs = signPlaces(m);
    for (const [key, name] of Object.entries(overlay.signs)) signs.get(key)!.label = name;
  }
  const nav = m.office.navigation;
  const owners = new Map<string, string>();
  for (const row of rows) {
    const { item, source } = row;
    if (!contains(item.zone === 'office' ? office : fab, item.bounds))
      throw Error('바닥 경계를 벗어난 배치 · ' + item.id);
    const room = roomLimit(base, overlay, row);
    if (room && !contains(room, item.bounds)) throw Error('방 경계를 벗어난 배치 · ' + item.id);
    if (source) for (const o of nav.obstacles) if (belongs(source, o.id)) owners.set(o.id, item.id);
    owners.set(item.id, item.id);
  }
  const walls = new Set(m.office.layout.walls.map((w) => w.id));
  for (const o of nav.obstacles) {
    if (!changed.has(o.id)) continue;
    if (!contains(o.bounds[0] < office[2] ? office : fab, o.bounds) || overlaps(gate, o.bounds))
      throw Error('경계 또는 에어락과 겹칩니다 · ' + o.id);
    for (const p of nav.obstacles) {
      if (
        o === p ||
        (owners.has(o.id) && owners.get(o.id) === owners.get(p.id)) ||
        (walls.has(o.id) && walls.has(p.id))
      )
        continue;
      if (overlaps(o.bounds, p.bounds)) throw Error('가구·설비 또는 벽과 겹칩니다 · ' + o.id + ' / ' + p.id);
    }
  }
  // Rails are overhead. Check vehicle routes against the new equipment and bounds,
  // without reserving the previous rail projection as a floor obstacle.
  if (m.cleanroom.oht_path && !m.cleanroom.oht_auto) {
    if (m.cleanroom.oht_path.some(p => !inside(fab, p))) throw Error('OHT 레일이 팹 경계를 벗어납니다.');
  } else if (overlay.sizes?.cleanroom || Object.keys(overlay.items).some(id =>
    (inventory(base).sources.get(id) ?? inventory(base).choices.get(overlay.items[id]?.type ?? ''))?.zone === 'cleanroom')) {
    const terminal = m.stations.find(s => s.prop.type === 'queryTool')!;
    planFabRails(m.cleanroom, terminal, railObstacles(m));
  }
  const required = new Set(['airlock-entry', ...rows.map((r) => r.item.spot)]);
  for (const id of ['fab-entry', 'meeting-door', 'entry-junction'])
    if (base.office.navigation.nodes[id]) required.add(id);
  for (const member of m.team?.members ?? []) {
    required.add('home-' + member.id);
    for (const key of ['meeting-', 'lounge-'])
      if (base.office.navigation.nodes[key + member.id]) required.add(key + member.id);
  }
  for (const spare of m.spare_members ?? []) {
    required.add(spare.home);
    required.add(spare.lounge);
  }
  for (const station of m.stations) if (typeof station.spot === 'string') required.add(station.spot);
  for (const [id, room] of Object.entries(overlay.rooms ?? {})) {
    const old = base.office.layout.rooms[id];
    if (!room || !old) continue;
    for (const name of required) {
      const p = nav.nodes[name],
        prev = base.office.navigation.nodes[name];
      if (p && prev && inside(old.bounds, prev) && inside(old.bounds, p) && !inside(room.bounds, p))
        throw Error('방 경계가 작업 지점을 벗어납니다 · ' + room.label + ' / ' + name);
    }
  }
  patchNavigation(
    nav,
    original.office.navigation,
    office,
    fab,
    changed,
    required,
    seated,
    rows.map((r) => r.item),
  );
  return m;
}

export function checkLayout(base: Manifest, overlay: unknown): { manifest: Manifest; reason: null } | { manifest: null; reason: string } {
  try {
    return { manifest: mergeLayout(base, overlay as Overlay), reason: null };
  } catch (error) {
    if (!(error instanceof Error)) return {manifest:null,reason:'배치를 적용할 수 없습니다.'};
    const [reason, details] = error.message.split(' · ');
    if (!details) return {manifest:null,reason};
    const { sources } = inventory(base);
    const labels = details.split(' / ').map((id) => {
      const entry = sources.get(id) ?? [...sources.values()].find((s) => s.spot === id);
      return entry && entry.label !== id ? entry.label + ' (' + id + ')' : id;
    });
    return {manifest:null,reason:reason + ' · ' + labels.join(' / ')};
  }
}

export function validateLayout(base: Manifest, overlay: unknown): string | null {
  return checkLayout(base,overlay).reason;
}

export function relocateOverflow(base: Manifest, overlay: Overlay): Overlay | null {
  try {
    checkOverlay(base, overlay);
  } catch {
    return null;
  }
  const draft = structuredClone(overlay);
  const rows = placements(base, overlay);
  const shell = structuredClone(base),
    changedWalls = new Set<string>();
  try {
    mergeRooms(base, overlay, shell, changedWalls);
  } catch {
    return null;
  }
  const fixed = shell.office.navigation.obstacles.filter(
    (o) => !rows.some((r) => r.source && belongs(r.source, o.id)),
  );
  const newWalls = shell.office.layout.walls.filter((w) => changedWalls.has(w.id));
  const overflow = rows.filter((row) => {
    const limit = roomLimit(base, overlay, row) ?? floorBounds(base, overlay, row.item.zone);
    return !contains(limit, row.item.bounds) || newWalls.some((w) => overlaps(w.bounds, row.item.bounds));
  });
  for (const [index, row] of overflow.entries()) {
    const { item } = row,
      floor = floorBounds(base, overlay, item.zone);
    const target = roomLimit(base, overlay, row) ?? floor;
    const [l, n, r, s] = item.bounds;
    const minX = Math.ceil((target[0] + item.x - l + 0.02) * 4) / 4,
      maxX = Math.floor((target[2] + item.x - r - 0.02) * 4) / 4;
    const minZ = Math.ceil((target[1] + item.z - n + 0.02) * 4) / 4,
      maxZ = Math.floor((target[3] + item.z - s - 0.02) * 4) / 4;
    const pivotX = Math.max(minX, Math.min(maxX, Math.round(item.x * 4) / 4)),
      pivotZ = Math.max(minZ, Math.min(maxZ, Math.round(item.z * 4) / 4));
    if (minX > maxX || minZ > maxZ) return null;
    let placed = false,
      rejected = 0;
    const others = rows.filter((other) => other !== row).map((other) => other.item.bounds);
    // Nearest rings on the editor grid. Stop once a legal footprint is found.
    for (let radius = 0; radius <= 4 * Math.max(maxX - minX, maxZ - minZ) + 2 && !placed; radius++) {
      for (let dx = -radius; dx <= radius && !placed; dx++) {
        for (const dz of new Set([-(radius - Math.abs(dx)), radius - Math.abs(dx)])) {
          const x = pivotX + dx / 4,
            z = pivotZ + dz / 4;
          if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
          const bounds = relocateBounds(item.bounds, [item.x, 0, item.z], [x, 0, z], 0);
          if (others.some((b) => overlaps(bounds, b)) || fixed.some((o) => overlaps(bounds, o.bounds))) continue;
          const before = draft.items[item.id];
          draft.items[item.id] = { ...before, x, z };
          // A floor-sized last move must have both an operator spur and an open path.
          const last = index === overflow.length - 1;
          if (last && validateLayout(base, draft)) {
            if (before === undefined) delete draft.items[item.id];
            else draft.items[item.id] = before;
            // This is an optional relocation suggestion. Bound the graph searches
            // when other required destinations make the proposed floor impractical.
            if (++rejected >= 32) return null;
            continue;
          }
          item.x = x;
          item.z = z;
          item.bounds = bounds;
          placed = true;
          break;
        }
      }
    }
    if (!placed) return null;
  }
  return validateLayout(base, draft) === null ? draft : null;
}
