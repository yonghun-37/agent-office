import type { Bounds, Position } from './types.js';
import { selectProcessRails } from './oht-optimize.js';
import { shortenAisles } from './oht-optimize-grid.js';
export const OHT_HEIGHT = 5.15;
export const OHT_CLEARANCE = 0.8;

export interface OhtPort {
  id: string;
  position: Position;
  approach: Position;
}

export interface OhtNetwork {
  nodes: { position: Position; port?: string }[];
  edges: [number, number][];
  polylines: Position[][];
  /** Permitted motion arcs for a process tour. Bridges allow return travel. */
  directedEdges?: [number, number][];
  tours?: string[][];
  /** Undirected neighbouring dock pairs on the minimum spanning forest. */
  links: [string, string][];
}

type Obstacle = { id: string; bounds: Bounds };

function inside([x, , z]: Position, [west, north, east, south]: Bounds) {
  return x >= west && x <= east && z >= north && z <= south;
}

// Sample lanes on both sides of each obstacle. In a narrow aisle the two lanes
// meet at its center, leaving even a skinny passage available to the search.
function laneCoordinates(axis: 0 | 2, ports: OhtPort[], bounds: Bounds, obstacles: Obstacle[]) {
  const low = axis === 0 ? 0 : 1,
    high = low + 2;
  const sides = new Set([bounds[low], bounds[high]]);
  for (const obstacle of obstacles) {
    for (const side of [obstacle.bounds[low], obstacle.bounds[high]]) {
      if (side > bounds[low] && side < bounds[high]) sides.add(side);
    }
  }
  const sorted = [...sides].sort((a, b) => a - b);
  const coords = new Set(ports.flatMap((port) => [port.position[axis], port.approach[axis]]));
  for (let i = 1; i < sorted.length; i++) {
    const left = sorted[i - 1],
      right = sorted[i];
    const gap = Math.min(0.35, (right - left) / 2);
    coords.add(left + gap);
    coords.add(right - gap);
  }
  return [...coords].sort((a, b) => a - b);
}

function clear(a: Position, b: Position, obstacles: Obstacle[], ownPort?: string) {
  return obstacles.every(
    ({ id, bounds: [west, north, east, south] }) =>
      id === ownPort ||
      Math.max(a[0], b[0]) < west ||
      Math.min(a[0], b[0]) > east ||
      Math.max(a[2], b[2]) < north ||
      Math.min(a[2], b[2]) > south,
  );
}

type Dock = { id: string; approach: number; accessLength: number };

// One step of Prim's algorithm. A multi-source Dijkstra search finds the
// cheapest dock-to-dock route crossing from the tree into the remaining docks.
// Each private access contributes its length, but cannot serve as an aisle.
function nextLink(
  tree: Set<Dock>,
  remaining: Set<Dock>,
  positions: Position[],
  steps: number[],
  open: Uint8Array,
) {
  const costs = new Float64Array(positions.length * 2).fill(Infinity);
  const turns = new Int32Array(costs.length);
  const previous = new Int32Array(costs.length).fill(-1);
  const origins = new Map<number, Dock>();
  const pending: number[] = [];
  // Indexed min-heap; preserve insertion order on exact ties as the original
  // aisle planner did. A cheaper path only ever moves a pending state up.
  const indices = new Int32Array(costs.length).fill(-1);
  const order = new Uint32Array(costs.length);
  let sequence = 0;
  const earlier = (a: number, b: number) =>
    costs[a] < costs[b] ||
    (costs[a] === costs[b] && (turns[a] < turns[b] || (turns[a] === turns[b] && order[a] < order[b])));
  function enqueue(state: number) {
    let i = indices[state];
    if (i < 0) {
      i = pending.length;
      order[state] = ++sequence;
      pending.push(state);
    }
    while (i > 0) {
      const parent = (i - 1) >>> 1;
      if (!earlier(state, pending[parent])) break;
      pending[i] = pending[parent];
      indices[pending[i]] = i;
      i = parent;
    }
    indices[state] = i;
    pending[i] = state;
  }
  function take() {
    const first = pending[0],
      last = pending.pop()!;
    indices[first] = -1;
    if (!pending.length) return first;
    let i = 0;
    for (let child = 1; child < pending.length; child = 2 * i + 1) {
      if (child + 1 < pending.length && earlier(pending[child + 1], pending[child])) child++;
      if (!earlier(pending[child], last)) break;
      pending[i] = pending[child];
      indices[pending[i]] = i;
      i = child;
    }
    indices[last] = i;
    pending[i] = last;
    return first;
  }
  for (const dock of tree) {
    for (const state of [2 * dock.approach, 2 * dock.approach + 1]) {
      if (dock.accessLength >= costs[state]) continue;
      costs[state] = dock.accessLength;
      origins.set(state, dock);
      enqueue(state);
    }
  }
  const targets = new Map<number, Dock[]>();
  for (const dock of remaining) {
    const docks = targets.get(dock.approach) ?? [];
    docks.push(dock);
    targets.set(dock.approach, docks);
  }

  let destination: Dock | undefined,
    end = -1,
    length = Infinity;
  while (pending.length) {
    const current = take();
    if (costs[current] > length) break;
    const node = Math.floor(current / 2);
    for (const target of targets.get(node) ?? []) {
      const total = costs[current] + target.accessLength;
      if (total < length || (total === length && turns[current] < turns[end])) {
        destination = target;
        length = total;
        end = current;
      }
    }
    for (let axis = 0; axis < 2; axis++) {
      const step = steps[axis];
      for (let sign = -1; sign <= 1; sign += 2) {
        const next = node + step * sign;
        const rail = Math.min(node, next) * 2 + axis;
        if (!open[rail]) continue;
        const distance = Math.abs(positions[next][axis * 2] - positions[node][axis * 2]);
        const cost = costs[current] + distance;
        const bends = turns[current] + Number(axis !== current % 2);
        const state = next * 2 + axis;
        if (cost < costs[state] || (cost === costs[state] && bends < turns[state])) {
          costs[state] = cost;
          turns[state] = bends;
          previous[state] = current;
          enqueue(state);
        }
      }
    }
  }
  if (!destination) return;
  const path: number[] = [];
  let state = end;
  while (previous[state] >= 0) {
    path.push(Math.floor(state / 2));
    state = previous[state];
  }
  path.push(Math.floor(state / 2));
  return { from: origins.get(state)!, to: destination, path };
}

export function buildOhtNetwork(
  input: OhtPort[],
  room: Bounds,
  footprints: Obstacle[],
  optimizeIn?: Bounds[],
  processLinks: [string, string][] = [],
  demand = processLinks,
): OhtNetwork {
  const c = OHT_CLEARANCE;
  const bounds: Bounds = [room[0] + c, room[1] + c, room[2] - c, room[3] - c];
  const obstacles: Obstacle[] = [];
  for (const {
    id,
    bounds: [west, north, east, south],
  } of footprints) {
    if (east + c < bounds[0] || west - c > bounds[2] || south + c < bounds[1] || north - c > bounds[3])
      continue;
    obstacles.push({ id, bounds: [west - c, north - c, east + c, south + c] });
  }
  const ports = input
    .filter(
      (port) =>
        (!optimizeIn?.length || port.position[1] + OHT_CLEARANCE < OHT_HEIGHT) &&
        inside(port.position, bounds) &&
        inside(port.approach, bounds),
    )
    .sort(
      (a, b) =>
        a.approach[2] - b.approach[2] ||
        a.approach[0] - b.approach[0] ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  if (!ports.length) return { nodes: [], edges: [], polylines: [], links: [] };
  const xs = laneCoordinates(0, ports, bounds, obstacles),
    zs = laneCoordinates(2, ports, bounds, obstacles);
  const steps = [1, xs.length]; // Axis 0 is east, axis 1 is south.
  const positions: Position[] = zs.flatMap((z) => xs.map((x): Position => [x, OHT_HEIGHT, z]));
  const point = (p: Position) => zs.indexOf(p[2]) * xs.length + xs.indexOf(p[0]);
  const open = new Uint8Array(positions.length * 2);
  for (let i = 0; i < positions.length; i++) {
    if ((i + 1) % xs.length && clear(positions[i], positions[i + 1], obstacles)) open[2 * i] = 1;
    const south = i + xs.length;
    if (south < positions.length && clear(positions[i], positions[south], obstacles)) open[2 * i + 1] = 1;
  }

  const rails = new Set<number>(),
    remaining = new Set<Dock>();
  const fixed = new Set<number>();
  const dockIds = new Map<number, string>();
  function lay(a: number, b: number) {
    const axis = positions[a][2] === positions[b][2] ? 0 : 1;
    for (let i = Math.min(a, b); i < Math.max(a, b); i += steps[axis]) rails.add(i * 2 + axis);
  }
  for (const port of ports) {
    const p = port.position,
      q = port.approach;
    const dock = point(p),
      start = point(q);
    if (!optimizeIn?.length) dockIds.set(dock, port.id);
    fixed.add(dock);
    // Arbitrary machine yaw can require an elbow on the private approach.
    // Only these final segments may pass over this machine's own footprint.
    const elbows: Position[] = [
      [p[0], OHT_HEIGHT, q[2]],
      [q[0], OHT_HEIGHT, p[2]],
    ];
    const elbow = elbows.find((e) => clear(p, e, obstacles, port.id) && clear(e, q, obstacles, port.id));
    if (!elbow || !clear(q, q, obstacles)) continue;
    dockIds.set(dock, port.id);
    fixed.add(start);
    fixed.add(point(elbow));
    lay(dock, point(elbow));
    lay(point(elbow), start);
    remaining.add({
      id: port.id,
      approach: start,
      accessLength: Math.abs(p[0] - q[0]) + Math.abs(p[2] - q[2]),
    });
  }
  const dockById = new Map([...remaining].map((dock) => [dock.id, dock]));
  const privateRails = new Set(rails);
  const baselineLinks: { from: Dock; to: Dock; path: number[] }[] = [];
  const tree = new Set<Dock>();
  while (remaining.size) {
    const link = tree.size ? nextLink(tree, remaining, positions, steps, open) : undefined;
    if (link) {
      baselineLinks.push(link);
      for (let i = 1; i < link.path.length; i++) lay(link.path[i - 1], link.path[i]);
      tree.add(link.to);
      remaining.delete(link.to);
    } else {
      // No reachable dock left in this component. Start a new tree.
      const first = remaining.values().next().value!;
      tree.clear();
      tree.add(first);
      remaining.delete(first);
    }
  }

  function render(rails: Set<number>): OhtNetwork {
    const graph: OhtNetwork = {
      nodes: [],
      edges: [],
      polylines: [],
      links: baselineLinks.map(({ from, to }) => [from.id, to.id]),
    };
    const graphNodes = new Map<number, number>();
    function graphNode(i: number) {
      const existing = graphNodes.get(i);
      if (existing !== undefined) return existing;
      graphNodes.set(i, graph.nodes.length);
      return graph.nodes.push({ position: positions[i] }) - 1;
    }
    for (const [dock, id] of dockIds) graph.nodes[graphNode(dock)].port = id;
    // The motion graph splits at ports, corners and junctions. Rendering can
    // span straight through a junction using one collinear beam.
    for (const rail of rails) {
      const axis = rail % 2,
        step = steps[axis],
        first = Math.floor(rail / 2);
      if (rails.has((first - step) * 2 + axis)) continue;
      let i = first,
        last = graphNode(first);
      do {
        i += step;
        const other = 1 - axis;
        if (
          !rails.has(i * 2 + axis) ||
          graphNodes.has(i) ||
          rails.has(i * 2 + other) ||
          rails.has((i - steps[other]) * 2 + other)
        ) {
          const next = graphNode(i);
          graph.edges.push([last, next]);
          last = next;
        }
      } while (rails.has(i * 2 + axis));
      graph.polylines.push([positions[first], positions[i]]);
    }
    return graph;
  }
  const baseline = render(rails);
  if (!optimizeIn?.length) return baseline;
  shortenAisles(rails, open, steps, positions, fixed, optimizeIn);
  const candidates = [render(rails)];
  const select = () => selectProcessRails(baseline, candidates, demand, optimizeIn, input.map((p) => p.id));
  if (!processLinks.length) return select();

  // Keep the existing links outside the scope, including inter-bay trunks.
  // Use true travel distance when routing each productive transfer inside the bay.
  const processRails = privateRails;
  const owner = new Map<Dock, Dock>();
  function root(dock: Dock) {
    while (owner.has(dock)) dock = owner.get(dock)!;
    return dock;
  }
  const inScope = (point: number) => optimizeIn.some((b) => inside(positions[point], b));
  function install(link: { from: Dock; to: Dock; path: number[] }) {
    for (let i = 1; i < link.path.length; i++) {
      const a = link.path[i],
        b = link.path[i - 1];
      processRails.add(Math.min(a, b) * 2 + Number(positions[a][2] !== positions[b][2]));
    }
    const from = root(link.from),
      to = root(link.to);
    if (from !== to) owner.set(to, from);
  }
  for (const link of baselineLinks) if (!link.path.every(inScope)) install(link);
  const scopedOpen = open.slice();
  for (let rail = 0; rail < scopedOpen.length; rail++) {
    if (!scopedOpen[rail]) continue;
    const n = Math.floor(rail / 2);
    if (!inScope(n) || !inScope(n + steps[rail % 2])) scopedOpen[rail] = 0;
  }
  for (const [a, b] of processLinks) {
    const from = dockById.get(a),
      to = dockById.get(b);
    if (!from || !to) continue;
    const link = nextLink(new Set([from]), new Set([to]), positions, steps, scopedOpen);
    if (link) install(link);
  }
  for (const link of baselineLinks) if (root(link.from) !== root(link.to)) install(link);
  candidates.push(render(processRails));
  shortenAisles(processRails, open, steps, positions, fixed, optimizeIn);
  candidates.push(render(processRails));
  return select();
}
