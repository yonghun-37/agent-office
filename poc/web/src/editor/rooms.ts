import { officeFloor, originalFabFloor } from '../office-layout.ts';
import type { Bounds } from '../office-layout';
import type { Manifest } from '../types';
import type { Overlay } from './model';
import type { Zone } from './catalog';
import { contains, overlaps } from './navigation.ts';

const precise = (value: number) => Math.round(value * 1e6) / 1e6;
export function floorBounds(base: Manifest, overlay: Overlay, zone: Zone): Bounds {
  const initial =
    zone === 'office' ? (base.office.bounds ?? officeFloor) : (base.cleanroom.bounds ?? originalFabFloor);
  const size = overlay.sizes?.[zone];
  if (!size) return [...initial];
  const centerZ = (initial[1] + initial[3]) / 2;
  return [
    zone === 'office' ? precise(initial[2] - size.width) : initial[0],
    precise(centerZ - size.depth / 2),
    zone === 'office' ? initial[2] : precise(initial[0] + size.width),
    precise(centerZ + size.depth / 2),
  ];
}

export function perimeterRoom(b: Bounds, original: Bounds, office: Bounds): Bounds {
  return b.map((v, i) => (Math.abs(v - original[i]) < 0.5 ? precise(v + office[i] - original[i]) : v)) as Bounds;
}

export function resizeFloor(
  base: Manifest,
  overlay: Overlay,
  zone: Zone,
  size: { width: number; depth: number },
): Overlay {
  const next = structuredClone(overlay);
  (next.sizes ??= {})[zone] = size;
  if (zone === 'office') {
    const initial = base.office.bounds ?? officeFloor;
    const before = floorBounds(base, overlay, zone);
    const after = floorBounds(base, next, zone);
    for (const [id, edit] of Object.entries(next.rooms ?? {})) {
      const room = base.office.layout.rooms[id];
      if (!edit || !room) continue;
      const previous = perimeterRoom(room.bounds, initial, before);
      const resized = perimeterRoom(room.bounds, initial, after);
      edit.bounds = edit.bounds.map((v, i) => (v === previous[i] ? resized[i] : v)) as Bounds;
    }
  }
  return next;
}

export function mergeRooms(base: Manifest, overlay: Overlay, m: Manifest, changed: Set<string>) {
  const { layout, navigation } = m.office;
  const office = floorBounds(base, overlay, 'office');
  const original = base.office.bounds ?? officeFloor;
  if (overlay.sizes?.office) {
    m.office.bounds = office;
    // The north and west perimeter follow the floor. Keep their inset and wall thickness.
    const dx = office[0] - original[0],
      dn = office[1] - original[1],
      ds = office[3] - original[3];
    for (const wall of layout.walls) {
      const b = wall.bounds;
      if (wall.id === 'north-windows') {
        b[0] += dx;
        b[1] += dn;
        b[3] += dn;
      } else if (wall.id === 'west-windows' || wall.id === 'west-lounge') {
        b[0] += dx;
        b[2] += dx;
        if (wall.id === 'west-windows') b[1] += dn;
        else b[3] += ds;
      } else {
        wall.bounds = perimeterRoom(b, original, office);
        if (wall.bounds.every((v, i) => v === b[i])) continue;
      }
      changed.add(wall.id);
    }
    for (const room of Object.values(layout.rooms)) {
      room.bounds = perimeterRoom(room.bounds, original, office);
    }
  }
  if (overlay.sizes?.cleanroom) m.cleanroom.bounds = floorBounds(base, overlay, 'cleanroom');
  for (const [id, room] of Object.entries(overlay.rooms ?? {})) {
    const old = layout.rooms[id];
    if (
      room &&
      (!contains(office, room.bounds) ||
        room.bounds[2] - room.bounds[0] < 2.5 ||
        room.bounds[3] - room.bounds[1] < 2.5)
    )
      throw Error('방이 바닥 안에 들어가고 출입구 너비가 확보되어야 합니다 · ' + id);
    if (room) layout.rooms[id] = structuredClone(room);
    else delete layout.rooms[id];
    if (old && room && old.bounds.every((v, i) => v === room.bounds[i])) continue;
    const authored = layout.walls.filter((w) => w.id.startsWith(id + '-') && !w.id.startsWith('room-'));
    if (!room) {
      layout.walls = layout.walls.filter((w) => !authored.includes(w));
      for (const w of authored) changed.add(w.id);
      continue;
    }
    const add = (suffix: string, bounds: Bounds) => {
      const name = 'room-' + id + '-' + suffix;
      if (layout.walls.some((w) => w.id === name)) throw Error('겹치는 벽 ID · ' + name);
      layout.walls.push({ id: name, kind: 'glass', bounds });
      changed.add(name);
    };
    const [l, n, r, s] = room.bounds,
      middle = (l + r) / 2,
      cut = Math.min(1.3, (r - l) / 3);
    if (old) {
      const project = (value: number, i: 0 | 1) =>
        room.bounds[i] +
        ((value - old.bounds[i]) * (room.bounds[i + 2] - room.bounds[i])) / (old.bounds[i + 2] - old.bounds[i]);
      for (const wall of authored) {
        wall.bounds = wall.bounds.map((v, i) => project(v, (i % 2) as 0 | 1)) as Bounds;
        changed.add(wall.id);
      }
      const door = navigation.nodes[id + '-door'];
      if (door) navigation.nodes[id + '-door'] = [project(door[0], 0), door[1], project(door[2], 1)];
      // Some base rooms meet across open floor finishes. A newly dragged edge
      // defines a real partition there, with an opening wide enough for staff.
      for (const [i, side] of ['west', 'north', 'east', 'south'].entries()) {
        const edge = room.bounds[i],
          vertical = i % 2 === 0;
        if (
          edge === old.bounds[i] ||
          authored.some((w) => {
            const b = w.bounds;
            return (
              Math.abs((vertical ? (b[0] + b[2]) / 2 : (b[1] + b[3]) / 2) - edge) < 0.3 &&
              (vertical ? b[2] - b[0] < b[3] - b[1] : b[3] - b[1] < b[2] - b[0])
            );
          })
        )
          continue;
        const start = vertical ? n : l,
          end = vertical ? s : r,
          mid = (start + end) / 2,
          gap = Math.min(1.3, (end - start) / 3);
        const low = i < 2 ? edge : edge - 0.12,
          high = i < 2 ? edge + 0.12 : edge;
        for (const [suffix, a, b] of [
          ['a', start, mid - gap],
          ['b', mid + gap, end],
        ] as const) {
          add(side + '-' + suffix, vertical ? [low, a, high, b] : [a, low, b, high]);
        }
      }
      continue;
    }
    add('north', [l, n, r, n + 0.12]);
    add('west', [l, n + 0.12, l + 0.12, s - 0.12]);
    add('east', [r - 0.12, n + 0.12, r, s - 0.12]);
    add('door-left', [l, s - 0.12, middle - cut, s]);
    add('door-right', [middle + cut, s - 0.12, r, s]);
    navigation.nodes['room-' + id + '-door'] = [middle, 0, s];
  }
  const enclosed = Object.entries(layout.rooms).filter(
    ([id]) =>
      !base.office.layout.rooms[id] ||
      layout.walls.some((w) => w.id.startsWith(id + '-') && !w.id.startsWith('room-')),
  );
  for (const [index, [id, room]] of enclosed.entries()) {
    for (const [otherId, other] of enclosed.slice(index + 1)) {
      if ((overlay.rooms?.[id] || overlay.rooms?.[otherId]) && overlaps(room.bounds, other.bounds))
        throw Error('방 경계가 겹칩니다 · ' + room.label + ' / ' + other.label);
    }
  }
  for (const room of Object.values(layout.rooms)) {
    if (!contains(office, room.bounds) || room.bounds[0] >= room.bounds[2] || room.bounds[1] >= room.bounds[3]) {
      throw Error('방 경계가 바닥 밖에 있습니다 · ' + room.label);
    }
  }
  navigation.obstacles = navigation.obstacles.filter((o) => !changed.has(o.id));
  for (const wall of layout.walls)
    if (changed.has(wall.id)) navigation.obstacles.push({ id: wall.id, bounds: [...wall.bounds] });
}

/** Keep the connector fixed. The office grows west and equally north/south. */
export function resizeRoom(base: Manifest, overlay: Overlay, id: string, room: Manifest['office']['layout']['rooms'][string]) {
  let next = structuredClone(overlay);
  const floor = floorBounds(base, overlay, 'office');
  const original = base.office.bounds ?? officeFloor;
  const authored = base.office.layout.rooms[id]?.bounds;
  const bounds: Bounds = [...room.bounds];
  const inset = (edge: number) => authored && Math.abs(authored[edge]-original[edge]) < .5
    ? Math.abs(authored[edge]-original[edge]) : .2;
  const width = floor[2] - floor[0], depth = floor[3] - floor[1];
  const growWest = Math.max(0, floor[0] - bounds[0] + inset(0));
  const growDepth = Math.max(0, floor[1] - bounds[1] + inset(1), bounds[3] - floor[3] + inset(3));
  if (growWest > 1e-6 || growDepth > 1e-6) {
    next = resizeFloor(base, next, 'office', {
      width: growWest > 1e-6 ? Math.ceil((width + growWest)*2)/2 : width,
      depth: growDepth > 1e-6 ? Math.ceil((depth + 2*growDepth)*2)/2 : depth,
    });
    if (authored) {
      const after = perimeterRoom(authored, original, floorBounds(base,next,'office'));
      if (growWest > 1e-6 && Math.abs(authored[0]-original[0])<.5) bounds[0] = after[0];
      if (growDepth > 1e-6 && Math.abs(authored[1]-original[1])<.5 && bounds[1] < floor[1]+inset(1)) bounds[1] = after[1];
      if (growDepth > 1e-6 && Math.abs(authored[3]-original[3])<.5 && bounds[3] > floor[3]-inset(3)) bounds[3] = after[3];
    }
  }
  (next.rooms ??= {})[id] = {...room,bounds};
  return next;
}

/** A connector fixes one side of each floor. Its north and south walls move equally. */
export function dragBounds(original: Bounds, edges: readonly number[], dx: number, dz: number, zone?: Zone): Bounds {
  const next: Bounds = [...original];
  const halfMetre = (value: number) => Math.round(value * 2) / 2;
  for (const edge of edges) {
    const delta = edge % 2 ? dz : dx;
    if (Math.abs(delta) < 0.12) continue;
    if (!zone) {
      next[edge] = halfMetre(original[edge] + delta);
    } else if (edge % 2) {
      const center = (original[1] + original[3]) / 2;
      const depth = halfMetre(original[3] - original[1] + (edge === 1 ? -2 : 2) * delta);
      next[1] = precise(center - depth / 2);
      next[3] = precise(center + depth / 2);
    } else if (edge === (zone === 'office' ? 0 : 2)) {
      const width = halfMetre(original[2] - original[0] + (edge === 0 ? -delta : delta));
      next[edge] = precise(edge === 0 ? original[2] - width : original[0] + width);
    }
  }
  return next;
}
