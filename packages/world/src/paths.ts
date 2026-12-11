import { seasonalEntry } from './seasonal-items.js';
import { siteAccess, wallPieces } from './access.js';
import { contains, corners, gateApproach, itemBounds, transform, zoneOf } from './geometry.js';
import type { Bounds, Office, Position, Zone } from './types.js';

type Block = { id: string; box: Bounds };
type Node = { id: string; position: Position; owner?: string };
const radius = 0.18;
function interval(a: Position, b: Position, box: Bounds): [number, number] | undefined {
  let enter = 0,
    exit = 1;
  for (const axis of [0, 2] as const) {
    const low = axis === 0 ? box[0] : box[1],
      high = axis === 0 ? box[2] : box[3],
      d = b[axis] - a[axis];
    if (Math.abs(d) < 1e-9) {
      if (a[axis] < low || a[axis] > high) return;
      continue;
    }
    const u = (low - a[axis]) / d,
      v = (high - a[axis]) / d;
    enter = Math.max(enter, Math.min(u, v));
    exit = Math.min(exit, Math.max(u, v));
    if (enter > exit) return;
  }
  return [enter, exit];
}
export function deriveNavigation(office: Office) {
  const { nodes, edges, route } = navigationGraph(office, ['office', 'cleanroom'], []);
  return { nodes, edges, route };
}

export function officeWalkingComponents(office: Office, approaches: Node[]) {
  return navigationGraph(office, ['office'], approaches).components();
}

function navigationGraph(office: Office, zones: Zone[], approaches: Node[]) {
  const nodes: Record<string, Position> = Object.create(null),
    edges: [string, string][] = [];
  const membership = { office: new Set<string>(), cleanroom: new Set<string>() };
  const links = new Map<string, { id: string; distance: number; zone?: Zone }[]>();
  const edge = (a: string, b: string, zone?: Zone) => {
    const from = nodes[a],
      to = nodes[b],
      distance = Math.hypot(from[0] - to[0], from[2] - to[2]);
    edges.push([a, b]);
    links.get(a)!.push({ id: b, distance, zone });
    links.get(b)!.push({ id: a, distance, zone });
  };
  const { entrance, barriers } = siteAccess(office);
  const airlocks = Object.entries(office.world.items).filter(([, i]) => i.capabilities.includes('gown'));
  const gates = new Map(Object.values(office.world.items).filter(i => i.gateFor && i.gateSide)
    .map(i => [i.gateFor + '/' + i.gateSide, i]))
  for (const zone of zones) {
    const floors = Object.entries(office.world.rooms)
      .filter(([id]) => zoneOf(office, id) === zone)
      .map(([, r]) => r.bounds);
    const points: Node[] = [],
      blocks: Block[] = [];
    function point(id: string, p: Position, owner?: string) {
      if (!floors.some((b) => contains(b, p[0], p[2]))) return;
      membership[zone].add(id);
      points.push({ id, position: p, owner });
      nodes[id] = p;
      if (!links.has(id)) links.set(id, []);
    }
    function obstacle(id: string, box: Bounds) {
      const [l, n, r, s] = box;
      blocks.push({ id, box: [l - radius, n - radius, r + radius, s + radius] });
    }
    barriers.forEach((box, i) => obstacle('separator/' + zone + '/' + i, box));
    if (entrance && zone === 'office') point('entrance/inside', entrance.inside);
    for (const approach of approaches) point(approach.id, approach.position);
    for (const [id, w] of Object.entries(office.world.walls))
      if (zoneOf(office, w.room) === zone) wallPieces(w).forEach((box, i) => obstacle(id + '/' + i, box));
    for (const [id, i] of Object.entries(office.world.items)) {
      if (i.capabilities.includes('gown')) {
        const spot = i.workSpots.find((s) => s.use === (zone === 'office' ? 'entry' : 'exit'));
        const gate = spot && gates.get(id + '/' + spot.use);
        if (spot) point(id + '/' + spot.id, gate ? gateApproach(gate) : transform(spot.offset, i.pose, i.scale));
        continue;
      }
      if (zoneOf(office, i.room) !== zone) continue;
      if (i.gateFor) {
        // Ordinary same-floor walks cannot cut through a closed wing. The
        // reserved airlock edge below authorizes travel between its two readers.
        obstacle(id + '/wing', itemBounds({ ...i, footprint: [-0.68, -0.02, 0.68, 0.02] }));
        for (const side of [-0.84, 0.84]) {
          const box = itemBounds({ ...i, footprint: [side - 0.16, -0.72, side + 0.16, 0.72] });
          obstacle(id + '/' + side, box);
        }
        continue;
      }
      const box = itemBounds(i);
      const decoration = seasonalEntry(i);
      if (decoration && (i.type.endsWith('-rug') || decoration.mount === 'wall' || (decoration.mount === 'table' && i.pose[1] > .3))) continue;
      if (i.footprint) obstacle(id, box);
      if (i.visitable === false) continue;
      if (i.workSpots.length)
        for (const s of i.workSpots) point(id + '/' + s.id, transform(s.offset, i.pose, i.scale), id);
      else point(id + '/work', [i.pose[0], i.pose[1], box[3] + radius + 0.03], id);
    }
    for (const block of blocks) {
      const [l, n, r, s] = block.box;
      corners([l - 0.02, n - 0.02, r + 0.02, s + 0.02]).forEach((p, i) => {
        if (!blocks.some((other) => contains(other.box, p[0], p[2])))
          point('corner/' + block.id + '/' + i, p);
      });
    }
    function visible(a: Node, b: Node) {
      for (const block of blocks) {
        // A work point inside its own padded seat/cabinet is a terminal
        // spur. Permit its approach only on the nearest side of that pad.
        const [l, n, r, s] = block.box;
        const onApproach = (node: Node) =>
          node.owner &&
          contains(block.box, node.position[0], node.position[2]) &&
          (node.owner === block.id ||
            !contains([l + radius, n + radius, r - radius, s - radius], node.position[0], node.position[2]));
        const start = onApproach(a),
          end = onApproach(b);
        if (start || end) {
          const p = (start ? a : b).position,
            q = (start ? b : a).position;
          const nearest = Math.min(p[0] - l, p[2] - n, r - p[0], s - p[2]);
          if (
            (nearest === p[0] - l && q[0] <= l) ||
            (nearest === p[2] - n && q[2] <= n) ||
            (nearest === r - p[0] && q[0] >= r) ||
            (nearest === s - p[2] && q[2] >= s)
          )
            continue;
        }
        if (interval(a.position, b.position, block.box)) return false;
      }
      const ranges = floors
        .flatMap((f) => {
          const span = interval(a.position, b.position, f);
          return span ? [span] : [];
        })
        .sort((l, r) => l[0] - r[0]);
      let covered = 0;
      for (const [start, end] of ranges) {
        if (start > covered + 0.00001) break;
        covered = Math.max(covered, end);
      }
      return covered >= 0.99999;
    }
    for (let i = 0; i < points.length; i++)
      for (let j = i + 1; j < points.length; j++)
        if (visible(points[i], points[j])) edge(points[i].id, points[j].id, zone);
  }
  if (entrance && nodes['entrance/inside']) {
    nodes['entrance/outside'] = entrance.outside;
    membership.office.add('entrance/outside');
    links.set('entrance/outside', []);
    edge('entrance/outside', 'entrance/inside', 'office');
  }
  for (const [id, item] of airlocks) {
    const a = id + '/' + item.workSpots.find((s) => s.use === 'entry')?.id,
      b = id + '/' + item.workSpots.find((s) => s.use === 'exit')?.id;
    if (nodes[a] && nodes[b]) edge(a, b);
  }
  // Weighted shortest walk, as in v1 OfficePaths.route. Unreachable
  // destinations have an empty path, and cannot teleport an actor.
  function route(from: string, to: string, canUseAirlocks = true): string[] {
    if (!nodes[from] || !nodes[to] || from === to) return [];
    // A shorter path through a second shower must not send an office errand into the fab.
    const sameZone =
      !canUseAirlocks &&
      (['office', 'cleanroom'] as const).find((zone) => membership[zone].has(from) && membership[zone].has(to));
    if (!canUseAirlocks && !sameZone) return [];
    const pending = new Set([from]),
      costs = new Map([[from, 0]]),
      previous = new Map<string, string>();
    while (pending.size) {
      let current = from,
        best = Infinity;
      for (const n of pending) {
        const cost = costs.get(n)!;
        if (cost < best) {
          current = n;
          best = cost;
        }
      }
      if (current === to) {
        const path = [];
        while (current !== from) {
          path.push(current);
          current = previous.get(current)!;
        }
        return path.reverse();
      }
      pending.delete(current);
      for (const next of links.get(current) ?? []) {
        if (sameZone && next.zone !== sameZone) continue;
        const cost = best + next.distance;
        if (cost >= (costs.get(next.id) ?? Infinity)) continue;
        costs.set(next.id, cost);
        previous.set(next.id, current);
        pending.add(next.id);
      }
    }
    return [];
  }
  function components() {
    const group = new Map<string, string>();
    for (const id of links.keys()) {
      if (group.has(id)) continue;
      const queue = [id];
      group.set(id, id);
      for (const node of queue) {
        for (const next of links.get(node)!) {
          if (group.has(next.id)) continue;
          group.set(next.id, id);
          queue.push(next.id);
        }
      }
    }
    return group;
  }
  return { nodes, edges, route, components };
}

export function unreachableWorkSpot(office: Office) {
  const required = Object.entries(office.world.items).flatMap(([id, item]) =>
    item.visitable === false ? [] : item.workSpots.map((spot) => id + '/' + spot.id),
  );
  if (!required.length) return;
  const components = navigationGraph(office, ['office', 'cleanroom'], []).components();
  const start = components.get(required[0]);
  return required.find(id => !components.has(id) || components.get(id) !== start);
}
