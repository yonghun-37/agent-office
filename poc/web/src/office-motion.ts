import type { Position, StepEvent } from './types';
import type { Assignment } from './team';
import { isToolCall } from './team.ts';

interface Graph {
  nodes: Record<string, Position>;
  edges: [string, string][];
}

const distance = (a: Position, b: Position) => Math.hypot(b[0] - a[0], b[2] - a[2]);

export class OfficePaths {
  readonly nodes: Graph['nodes'];
  private neighbors = new Map<string, string[]>();

  constructor(graph: Graph) {
    this.nodes = { ...graph.nodes };
    for (const id of Object.keys(graph.nodes)) this.neighbors.set(id, []);
    for (const [a, b] of graph.edges) {
      this.neighbors.get(a)!.push(b);
      this.neighbors.get(b)!.push(a);
    }
  }

  hasEdge(a: string, b: string) { return this.neighbors.get(a)?.includes(b) ?? false; }

  /** Meet just short of an occupied seat, on its existing unobstructed approach. */
  reportingSpot(home: string, slot = 0): string {
    const id = 'report-' + home + '-' + slot;
    if (this.nodes[id]) return id;
    const approach = this.neighbors.get(home)![0];
    if (!approach) return home;
    const point = this.nodes[home], from = this.nodes[approach];
    const fraction = Math.min(1, (1.1 + .85 * slot) / distance(point, from));
    this.nodes[id] = [point[0] + (from[0] - point[0]) * fraction, point[1],
      point[2] + (from[2] - point[2]) * fraction];
    this.neighbors.set(id, [approach, home]);
    this.neighbors.get(approach)!.push(id);
    this.neighbors.get(home)!.push(id);
    return id;
  }

  /** Weighted by walking distance so a long aisle does not beat a short doorway. */
  route(from: string, to: string): string[] {
    const pending = new Set([from]);
    const costs = new Map([[from, 0]]);
    const previous = new Map<string, string>();
    while (pending.size) {
      let best = Infinity;
      let current = from;
      for (const id of pending) {
        const cost = costs.get(id)!;
        if (cost < best) { best = cost; current = id; }
      }
      if (current === to) {
        const route: string[] = [];
        while (current !== from) {
          route.push(current);
          current = previous.get(current)!;
        }
        return route.reverse();
      }
      pending.delete(current);
      for (const next of this.neighbors.get(current)!) {
        const cost = best + distance(this.nodes[current], this.nodes[next]);
        if (cost >= (costs.get(next) ?? Infinity)) continue;
        costs.set(next, cost);
        previous.set(next, current);
        pending.add(next);
      }
    }
    throw new Error(`연결되지 않은 사무실 경로: ${from} → ${to}`);
  }
}

export class Walker {
  readonly position: Position;
  private paths: OfficePaths;
  private node: string;
  private destination: string;
  private route: string[] = [];

  constructor(paths: OfficePaths, start: string) {
    this.paths = paths;
    this.node = this.destination = start;
    this.position = [...paths.nodes[start]];
  }

  rebind(paths: OfficePaths, fallback: string) {
    // Palette edits and distant furniture moves usually leave the walk intact.
    const route = [this.node, ...this.route];
    if (route.every((id, i) => paths.nodes[id] && distance(paths.nodes[id], this.paths.nodes[id]) < .00001 &&
        (!i || paths.hasEdge(route[i - 1], id)))) {
      this.paths = paths;
      return;
    }
    // Keep the last reached waypoint if an edit invalidated the current edge.
    const node = Object.hasOwn(paths.nodes, this.node) ? this.node : fallback;
    this.paths = paths;
    this.node = this.destination = node;
    this.route = [];
    Object.assign(this.position, paths.nodes[node]);
  }

  at(id: string) { return this.node === id && this.route.length === 0; }

  advance(destination: string, meters: number, reduced: boolean, occupied?: ReadonlySet<string>) {
    if (this.at(destination)) return;
    if (reduced) {
      Object.assign(this.position, this.paths.nodes[destination]);
      this.node = this.destination = destination;
      this.route.length = 0;
      return;
    }
    if (destination !== this.destination) {
      // A new assignment can arrive halfway along an edge. Finish that edge
      // before turning so the next route cannot cut across a wall or a desk.
      let next = this.route[0];
      // Turn back along this edge when a live task claims the old errand's endpoint.
      if (next === this.destination && occupied?.has(next)) next = this.node;
      this.route = next ? [next, ...this.paths.route(next, destination)] : this.paths.route(this.node, destination);
      this.destination = destination;
    }
    while (meters > 0 && this.route.length) {
      const next = this.route[0];
      const point = this.paths.nodes[next];
      const left = distance(this.position, point);
      if (meters < left) {
        const fraction = meters / left;
        this.position[0] += (point[0] - this.position[0]) * fraction;
        this.position[2] += (point[2] - this.position[2]) * fraction;
        break;
      }
      Object.assign(this.position, point);
      meters -= left;
      this.route.shift();
      this.node = next;
    }
  }
}

/** One visible run at a time, driven solely by its actual review and answer events. */
export class Meeting {
  readonly members = new Set<string>();
  private complete = false;
  private leaveAt?: number;

  observe(leader: string, tasks: Assignment[], event?: StepEvent) {
    if (!event) return;
    const review = event.step_type === 'verify' || event.step_type === 'answer' ||
      (event.step_type === 'thinking' && event.stage === 6);
    if (review && (event.status === 'started' || event.status === 'running')) {
      this.members.add(leader);
      for (const task of tasks) {
        if (task.status === 'done' || task.status === 'failed') this.members.add(task.member.id);
      }
    }
    if (!this.members.size) return;
    const interrupted = (event.step_type === 'turn' || review) &&
      (event.status === 'failed' || event.status === 'cancelled');
    const reportDelivered = event.agent_id === 'opencode' && event.step_type === 'turn' && event.status === 'succeeded';
    if (reportDelivered || interrupted || (isToolCall(event) && event.status === 'started')) {
      this.reset();
    } else if ((event.step_type === 'turn' || event.step_type === 'answer') && event.status === 'succeeded') {
      this.complete = true;
    }
  }

  tick(now: number, gathered: boolean) {
    if (!this.complete || !gathered) return;
    this.leaveAt ??= now + 10000;
    if (now >= this.leaveAt) this.reset();
  }

  reset() {
    this.members.clear();
    this.complete = false;
    this.leaveAt = undefined;
  }
}
