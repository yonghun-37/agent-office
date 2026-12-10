import type { OhtNetwork } from './rail-network.js';
import type { Bounds, Item, Office, Position } from './types.js';

export interface OhtMetrics {
  length: number;
  crossings: number;
  /** Directed distances in the fixed process-pair order used by this preview. */
  transferDistances: number[];
  totalTransfer: number;
  averageTransfer: number;
  longestHop: number;
  unreachablePorts: string[];
}
export interface OhtPreview {
  office: Office;
  applicable: boolean;
  reason?: string;
  before: { network: OhtNetwork; metrics: OhtMetrics };
  after: { network: OhtNetwork; metrics: OhtMetrics };
}

function adjacency(network: OhtNetwork, directed = false) {
  const neighbors = network.nodes.map((): number[] => []);
  const arcs = directed && network.directedEdges;
  for (const [a, b] of arcs || network.edges) {
    neighbors[a].push(b);
    if (!arcs) neighbors[b].push(a);
  }
  return neighbors;
}

function distance(a: Position, b: Position) {
  return Math.hypot(a[0] - b[0], a[2] - b[2]);
}

/** Shortest permitted rail path, including both dock positions. */
export function ohtRoute(network: OhtNetwork, from: string, to: string): Position[] {
  const { nodes } = network;
  const start = nodes.findIndex((n) => n.port === from),
    end = nodes.findIndex((n) => n.port === to);
  if (start < 0 || end < 0) return [];
  const neighbors = adjacency(network, true);
  const costs = nodes.map(() => Infinity),
    previous = nodes.map(() => -1);
  const open = new Set([start]);
  costs[start] = 0;
  while (open.size) {
    let current = -1;
    for (const n of open) if (current < 0 || costs[n] < costs[current]) current = n;
    if (current === end) {
      const path: Position[] = [];
      for (let n = end; n >= 0; n = previous[n]) path.push(nodes[n].position);
      return path.reverse();
    }
    open.delete(current);
    for (const next of neighbors[current]) {
      const cost = costs[current] + distance(nodes[current].position, nodes[next].position);
      if (cost >= costs[next]) continue;
      costs[next] = cost;
      previous[next] = current;
      open.add(next);
    }
  }
  return [];
}

function hopLength(network: OhtNetwork, from: string, to: string) {
  const path = ohtRoute(network, from, to);
  if (!path.length) return Infinity;
  let length = 0;
  for (let i = 1; i < path.length; i++) length += distance(path[i - 1], path[i]);
  return length;
}

function railLength(network: OhtNetwork) {
  return network.edges.reduce(
    (sum, [a, b]) => sum + distance(network.nodes[a].position, network.nodes[b].position),
    0,
  );
}

function portComponents(network: OhtNetwork) {
  const near = adjacency(network),
    seen = new Set<number>(),
    groups: string[][] = [];
  for (let start = 0; start < near.length; start++) {
    if (seen.has(start)) continue;
    const queue = [start],
      ports: string[] = [];
    seen.add(start);
    for (let i = 0; i < queue.length; i++) {
      const n = queue[i],
        port = network.nodes[n].port;
      if (port) ports.push(port);
      for (const next of near[n])
        if (!seen.has(next)) {
          queue.push(next);
          seen.add(next);
        }
    }
    if (ports.length) groups.push(ports.sort());
  }
  return groups.sort((a, b) => b.length - a.length || compare(a[0], b[0]));
}
function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function unreachableOhtPorts(network: OhtNetwork, expected: string[]) {
  const reachable = new Set(portComponents(network)[0]);
  return expected.filter((id) => !reachable.has(id)).sort();
}

export function countRailCrossings(network: OhtNetwork) {
  // All intersections are split by the grid planner. A four-way junction has
  // two straight lines crossing. T junctions and corners do not cross.
  return adjacency(network).filter((arms) => arms.length === 4).length;
}

export function ohtMetrics(
  network: OhtNetwork,
  unreachablePorts: string[],
  transfers: [string, string][],
): OhtMetrics {
  const transferDistances = transfers.map(([from, to]) => hopLength(network, from, to));
  const totalTransfer = transferDistances.reduce((sum, length) => sum + length, 0);
  return {
    length: railLength(network),
    crossings: countRailCrossings(network),
    transferDistances,
    totalTransfer,
    averageTransfer: transfers.length ? totalTransfer / transfers.length : 0,
    longestHop: transferDistances.reduce((max, length) => Math.max(max, length), 0),
    unreachablePorts,
  };
}

const epsilon = 1e-7;

// Costs in transfer metres: give the bottleneck four extra trips' weight.
// Crossings and installed rail have smaller weights once service is protected.
function cost(m: OhtMetrics) {
  return m.totalTransfer + 4 * m.longestHop + m.crossings + 0.01 * m.length;
}

export function preservesService(candidate: OhtMetrics, baseline: OhtMetrics) {
  return (
    candidate.totalTransfer <= baseline.totalTransfer + epsilon &&
    candidate.transferDistances.every((length, i) => length <= baseline.transferDistances[i] + epsilon) &&
    candidate.unreachablePorts.every((id) => baseline.unreachablePorts.includes(id))
  );
}

export function lowerCost(candidate: OhtMetrics, current: OhtMetrics) {
  return cost(candidate) < cost(current) - epsilon;
}

// In a depth-first traversal, orient tree edges out and back edges in. An
// ancestor return path makes each loop traversable in one direction. Bridges
// (including each private docking spur) must permit both pickup and return.
function motionArcs(network: OhtNetwork, areas: Bounds[]) {
  const near = adjacency(network),
    time = near.map(() => -1),
    low = near.map(() => 0);
  const arcs: [number, number][] = [];
  let tick = 0;
  function visit(node: number, parent: number) {
    time[node] = tick++;
    low[node] = time[node];
    for (const next of near[node]) {
      if (next === parent) continue;
      if (time[next] < 0) {
        arcs.push([node, next]);
        visit(next, node);
        low[node] = Math.min(low[node], low[next]);
        if (low[next] > time[node]) arcs.push([next, node]);
      } else if (time[next] < time[node]) {
        arcs.push([node, next]);
        low[node] = Math.min(low[node], time[next]);
      }
    }
  }
  for (let n = 0; n < near.length; n++) if (time[n] < 0) visit(n, -1);
  // Edges outside the selected bay retain their existing travel directions.
  const allowed = new Set(arcs.map(([a, b]) => a + '/' + b));
  for (const [a, b] of network.edges) {
    const local = areas.some(([w, n, e, s]) =>
      [a, b].every((id) => {
        const [x, , z] = network.nodes[id].position;
        return w <= x && x <= e && n <= z && z <= s;
      }),
    );
    if (!local) {
      if (!allowed.has(a + '/' + b)) arcs.push([a, b]);
      if (!allowed.has(b + '/' + a)) arcs.push([b, a]);
    }
  }
  return arcs;
}

// A depth-first round trip traverses each link of the port tree in both directions.
export function legacyPortTour(network: OhtNetwork) {
  const neighbors = new Map<string, string[]>();
  for (const [a, b] of network.links) {
    if (!neighbors.has(a)) neighbors.set(a, []);
    if (!neighbors.has(b)) neighbors.set(b, []);
    neighbors.get(a)!.push(b);
    neighbors.get(b)!.push(a);
  }
  const tour: string[] = [];
  const visited = new Set<string>();
  function visit(port: string) {
    visited.add(port);
    for (const next of neighbors.get(port)!.sort()) {
      if (visited.has(next)) continue;
      tour.push(port);
      visit(next);
      tour.push(next);
    }
  }
  const first = [...neighbors.keys()].sort()[0];
  if (first) visit(first);
  return tour;
}

// Use previously serviced neighboring docks for long repositioning legs. The
// productive transfer itself always runs directly to its process successor.
function withReturnStops(network: OhtNetwork, tour: string[], parents: Map<string, string>) {
  const neighbors = new Map<string, string[]>();
  const distances = new Map<string, Map<string, number>>();
  function hop(a: string, b: string) {
    const row = distances.get(a) ?? new Map<string, number>();
    distances.set(a, row);
    if (!row.has(b)) row.set(b, hopLength(network, a, b));
    return row.get(b)!;
  }
  let limit = 0;
  for (const [a, b] of network.links) {
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      const list = neighbors.get(from) ?? [];
      list.push(to);
      neighbors.set(from, list);
      limit = Math.max(limit, hop(from, to));
    }
  }
  const result: string[] = [],
    serviced = new Set<string>();
  for (const [i, from] of tour.entries()) {
    const to = tour[(i + 1) % tour.length];
    result.push(from);
    serviced.add(from);
    if (parents.get(to) === from || hop(from, to) <= limit + 1e-7) continue;
    const queue = [from],
      back = new Map([[from, from]]);
    for (let j = 0; j < queue.length && !back.has(to); j++) {
      for (const next of neighbors.get(queue[j]) ?? []) {
        if (!back.has(next)) {
          back.set(next, queue[j]);
          queue.push(next);
        }
      }
    }
    if (!back.has(to)) continue;
    const path = [to];
    for (let n = back.get(to)!; n !== from; n = back.get(n)!) if (serviced.has(n)) path.push(n);
    path.push(from);
    path.reverse();
    let last = 0;
    while (last < path.length - 1) {
      let next = path.length - 1;
      while (next > last + 1 && hop(path[last], path[next]) > limit + 1e-7) next--;
      if (next < path.length - 1) result.push(path[next]);
      last = next;
    }
  }
  return result;
}

export function scheduleProcessTours(
  network: OhtNetwork,
  items: Record<string, Item>,
  scope: Set<string>,
  transfers: [string, string][],
) {
  network.tours = [];
  for (const ports of portComponents(network)) {
    if (ports.length < 2) continue;
    const available = new Set(ports);
    const parents = new Map(
      transfers.filter(([a, b]) => available.has(a) && available.has(b)).map(([a, b]) => [b, a]),
    );
    const positions = new Map(network.nodes.filter((n) => n.port).map((n) => [n.port!, n.position]));
    const tour: string[] = [];
    // Respect every precedence constraint first. Among ready machines prefer
    // the current bay and its nearest next dock. IDs break geometric ties.
    while (available.size) {
      const previous = tour.at(-1),
        p = previous && positions.get(previous);
      let best: string | undefined,
        bestBay = Infinity,
        bestDistance = Infinity;
      for (const id of available) {
        const parent = parents.get(id);
        if (parent && available.has(parent)) continue;
        const bay = Number(previous !== undefined && items[previous].bay !== items[id].bay);
        const gap = p ? distance(p, positions.get(id)!) : 0;
        if (bay < bestBay || (bay === bestBay && gap < bestDistance)) {
          best = id;
          bestBay = bay;
          bestDistance = gap;
        }
      }
      if (!best) throw Error('Invalid process order');
      tour.push(best);
      available.delete(best);
    }
    const selected = tour.filter((id) => scope.has(id));
    if (selected.length < tour.length) {
      // Preserve each outside stop (including return visits) and its relative
      // order. Insert each selected bay's ordered run at its first baseline stop.
      const baseline = legacyPortTour({
        ...network,
        links: network.links.filter(([id]) => ports.includes(id)),
      });
      const emitted = new Set<string | undefined>();
      const scopedTour = baseline.flatMap((id) => {
        if (!scope.has(id)) return [id];
        const bay = items[id].bay;
        if (emitted.has(bay)) return [];
        emitted.add(bay);
        return selected.filter((port) => items[port].bay === bay);
      });
      network.tours.push(scopedTour);
    } else network.tours.push(withReturnStops(network, tour, parents));
  }
}

// All proposals carry the same production demand. Compare directed routes
// against the original two-way installation, retaining stable order on ties.
export function selectProcessRails(
  baseline: OhtNetwork,
  candidates: OhtNetwork[],
  transfers: [string, string][],
  areas: Bounds[],
  ports: string[],
) {
  const measure = (network: OhtNetwork) => ohtMetrics(network, unreachableOhtPorts(network, ports), transfers);
  const original = measure(baseline);
  let best = baseline;
  let bestMetrics = original;
  for (const graph of candidates) {
    const arcs = motionArcs(graph, areas);
    const reverse = arcs.map(([a, b]): [number, number] => [b, a]);
    for (const directedEdges of [arcs, reverse]) {
      const candidate = { ...graph, directedEdges };
      const metrics = measure(candidate);
      if (preservesService(metrics, original) && lowerCost(metrics, bestMetrics)) {
        best = candidate;
        bestMetrics = metrics;
      }
    }
  }
  return best;
}

export function processTransfers(ids: string[], items: Record<string, Item>): [string, string][] {
  const eligible = new Set(ids),
    pairs: [string, string][] = [];
  for (const id of ids.slice().sort()) {
    const visited = new Set([id]);
    let parent = items[id].processFrom;
    while (parent && !visited.has(parent)) {
      if (eligible.has(parent)) {
        pairs.push([parent, id]);
        break;
      }
      visited.add(parent);
      parent = items[parent]?.processFrom;
    }
  }
  // Install upstream links before their successors, with stable ordering at forks.
  const depth = (id: string) => {
    let d = 0,
      next = items[id]?.processFrom;
    const visited = new Set([id]);
    while (next && !visited.has(next)) {
      d++;
      visited.add(next);
      next = items[next]?.processFrom;
    }
    return d;
  };
  return pairs.sort((a, b) => depth(a[0]) - depth(b[0]) || compare(a[1], b[1]));
}

// Compare the occupied beam intervals outside a bay. A new junction can split
// one long render beam into several pieces without changing its footprint.
export function outsideRailCoverage(network: OhtNetwork, [west, north, east, south]: Bounds) {
  const lines = new Map<string, [number, number][]>();
  const units = (metres: number) => Math.round(metres * 1e7);
  for (const [a, b] of network.edges) {
    const from = network.nodes[a].position,
      to = network.nodes[b].position;
    const horizontal = from[2] === to[2];
    const axis = horizontal ? 0 : 2;
    const fixed = from[2 - axis];
    const key = [axis, units(from[1]), units(fixed)].join('/');
    const start = Math.min(from[axis], to[axis]),
      end = Math.max(from[axis], to[axis]);
    function add(low: number, high: number) {
      const first = units(low),
        last = units(high);
      if (first >= last) return;
      const intervals = lines.get(key) ?? [];
      intervals.push([first, last]);
      lines.set(key, intervals);
    }
    if (horizontal ? fixed < north || fixed > south : fixed < west || fixed > east) add(start, end);
    else {
      add(start, Math.min(end, horizontal ? west : north));
      add(Math.max(start, horizontal ? east : south), end);
    }
  }
  const coverage: [string, number, number][] = [];
  for (const key of [...lines.keys()].sort()) {
    const intervals = lines.get(key)!.sort((a, b) => a[0] - b[0]);
    let [start, end] = intervals[0];
    for (const [low, high] of intervals.slice(1)) {
      if (low > end) {
        coverage.push([key, start, end]);
        start = low;
      }
      end = Math.max(end, high);
    }
    coverage.push([key, start, end]);
  }
  return JSON.stringify(coverage);
}
