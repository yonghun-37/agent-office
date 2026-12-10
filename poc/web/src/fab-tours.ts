import { AnalystPassage, phaseLabel } from './analyst-passage.ts';
import type { Airlock } from './airlock';
import type { TeamCharacter } from './models';
import type { OfficePaths, Walker } from './office-motion';
import { hash, isFinished, requiresCleanroom } from './team.ts';
import type { Assignment } from './team';
import type { Manifest, Position, Station } from './types';
import { tableFor } from './data-tables.ts';
import type { PropType } from './props/catalog';

interface Stop {
  id: string;
  spot: Station['spot'];
  prop: Station['prop'];
  yaw?: number;
  visitable?: boolean;
}

interface Job {
  task: Assignment;
  main: Stop;
  candidates: Stop[];
  tourLength: number;
  table?: string;
  recalled: boolean;
}

interface Visit {
  job: Job;
  passage: AnalystPassage;
  stop: Stop;
  remaining: Stop[];
  main: Stop;
  worked: boolean;
  leaving: boolean;
  dwell: number;
  wrap: number;
  delivered: boolean;
}

function instrumentPose(type: PropType, seconds: number, waiting: boolean) {
  if (type === 'stocker' || type === 'sampler' && seconds < 1) return 'carry_box';
  if (waiting || seconds % 8 > 5.8) return 'wait_tap_foot';
  if (type === 'queryTool') return seconds % 6 < 3.5 ? 'typing_fast' : 'read_screen';
  if (type === 'validation' || type === 'correlation') return seconds % 5 < 3 ? 'take_notes' : 'think';
  if (type === 'visualization') return seconds % 5 < 2.8 ? 'present' : 'point';
  if (type === 'anomaly' || type === 'histogram') return seconds % 5 < 2.2 ? 'think' : 'point';
  return seconds % 5 < 2 ? 'point' : 'think';
}

/** Operators share the aisles and shower. A moving operator owns the walk to
 * their reserved spur, while colleagues continue their instrument work. */
export class FabTours {
  readonly visits = new Map<string, Visit>();
  private jobs = new Map<string, Job>();
  private seen = new Set<string>();
  private instruments: Map<string, Stop>;
  private allocations = new Map<string, number>();
  private tables: string[];
  private manifest: Manifest;
  private paths: OfficePaths;
  private gate: Airlock;
  private appointment?: Pick<Visit, 'job' | 'main' | 'stop' | 'remaining'>;
  get admission() { return this.appointment?.job.task.member.id; }

  constructor(manifest: Manifest, paths: OfficePaths, gate: Airlock) {
    this.manifest = manifest;
    this.gate = gate;
    this.paths = paths;
    this.instruments = new Map();
    for (const item of manifest.cleanroom.instruments ?? []) {
      if (item.spot) this.instruments.set(item.id, { ...item, spot: item.spot });
    }
    this.tables = manifest.cleanroom.stocker.slots.map(slot => slot.table);
  }

  reset() {
    this.jobs.clear();
    this.visits.clear();
    this.seen.clear();
    this.allocations.clear();
    this.appointment = undefined;
  }

  pending(id: string) { return this.jobs.has(id); }

  sync(tasks: Assignment[], restore: boolean, recall: boolean, settled = false) {
    for (const task of tasks.filter(requiresCleanroom)) {
      let job = this.jobs.get(task.id);
      if (!job && !this.seen.has(task.id)) {
        this.seen.add(task.id);
        // Rebuild the same preferences from the run snapshot, even for calls
        // whose completed animations must never be replayed.
        job = this.allocate(task);
        if (recall || settled || restore && isFinished(task) || task.status === 'cancelled') continue;
        this.jobs.set(task.id, job);
      }
      if (!job) continue;
      job.task = task;
      job.table = tableFor(task.event.artifact, this.tables) ?? job.table;
      // A turn can close immediately after the result. Finish the operator's
      // accepted visit, but do not replay a backlog of unassigned calls.
      const accepted = this.visits.get(task.member.id)?.job === job || this.appointment?.job === job;
      if (task.status === 'cancelled' || recall || settled && !(accepted && isFinished(task))) job.recalled = true;
      if (!accepted && isFinished(task) && [...this.jobs.values()].some(other =>
        other !== job && other.task.member.id === task.member.id && !other.recalled)) {
        this.jobs.delete(task.id);
      }
      if (job.recalled && this.visits.get(task.member.id)?.job !== job) this.jobs.delete(task.id);
    }
  }

  private coordinates(from: string, to: string) {
    return this.paths.route(from, to).map(id => this.paths.nodes[id]);
  }

  private fromGate(stop: Stop): Position[] {
    if (typeof stop.spot === 'string') return [this.paths.nodes['fab-entry'], ...this.coordinates('fab-entry', stop.spot)];
    const path = this.manifest.cleanroom.operator_path;
    return path.at(-1)!.every((v, i) => v === stop.spot[i]) ? path : [...path, stop.spot];
  }

  private allocate(task: Assignment): Job {
    const station = task.station!;
    const main = [...this.instruments.values()].find(stop => stop.spot === station.spot) ?? station;
    const seed = task.event.run_id + '/' + task.id;
    const pool = [...this.instruments.values()].filter(stop => stop.id !== main.id && stop.visitable !== false &&
      (!station.fab_pool || station.fab_pool.includes(stop.id)));
    let candidates: Stop[], length: number;
    if (station.fab_route || typeof main.spot !== 'string') {
      candidates = (station.fab_route ?? [main.id]).flatMap(id =>
        id === main.id ? [main] : pool.filter(item => item.id === id));
      length = candidates.length;
    } else {
      const usage = (stop: Stop) => this.allocations.get(stop.id) ?? 0;
      candidates = pool.sort((a, b) => usage(a) - usage(b) || hash(seed + '/' + a.id) - hash(seed + '/' + b.id));
      // Favor longer tours to share the three optional slots across the fab.
      const draw = hash(seed) % 16;
      length = Math.min(1 + pool.length, draw === 0 ? 2 : draw < 3 ? 3 : 4);
    }
    const preferred = station.fab_route ? candidates : [main, ...candidates.slice(0, length - 1)];
    for (const stop of preferred) this.allocations.set(stop.id, (this.allocations.get(stop.id) ?? 0) + 1);
    return { task, main, candidates, tourLength: length, recalled: false };
  }

  private plan(job: Job, reduced: boolean, compressed: boolean) {
    const { main, candidates, tourLength } = job;
    const available = (item: Stop) => !this.occupied(item) && !this.reservedMain(item);
    let stops = [main];
    if (!reduced && typeof main.spot === 'string') {
      if (job.task.station!.fab_route) {
        stops = candidates.filter(item => item === main || available(item));
        if (compressed && stops.length > 2) {
          const extra = stops.findLast(item => item !== main);
          stops = stops.filter(item => item === main || item === extra);
        }
      } else {
        const count = Math.min(compressed ? 2 : 4, tourLength) - 1;
        stops = [...candidates.filter(available).slice(0, count), main];
      }
    }
    const stop = stops.find(item => !this.occupied(item));
    if (stop) return { job, main, stop, remaining: stops.filter(item => item !== stop) };
  }

  private reservedMain(stop: Stop) {
    return [...this.visits.values()].some(v => !v.worked && v.main.id === stop.id) ||
      this.appointment?.main.id === stop.id;
  }

  private occupied(stop: Stop) {
    return this.appointment?.stop.id === stop.id || [...this.visits.values()].some(visit => visit.stop.id === stop.id);
  }

  tick(actors: ReadonlyMap<string, { asset: TeamCharacter; walker: Walker }>, time: number, dt: number,
    reduced: boolean, compressed: boolean) {
    // Admission gets priority at the next free aisle. A second worker waits at
    // their desk while the single shower is occupied.
    let transit = [...this.visits.values()].some(v => v.leaving || v.passage.phase !== 'data');
    if (this.appointment && !this.jobs.has(this.appointment.job.task.id)) this.appointment = undefined;
    if (!transit) {
      if (!this.appointment) {
        for (const job of this.jobs.values()) {
          if (!this.visits.has(job.task.member.id)) this.appointment = this.plan(job, reduced, compressed);
          if (this.appointment) break;
        }
      }
      if (this.appointment) {
        const plan = this.appointment;
        const id = plan.job.task.member.id;
        const actor = actors.get(id);
        const mainReady = plan.stop === plan.main || !this.occupied(plan.main);
        if (actor?.walker.at('airlock-entry') && (!reduced || mainReady)) {
          if (reduced) {
            plan.stop = plan.main;
            plan.remaining = [];
          }
          const passage = new AnalystPassage(this.gate, this.fromGate(plan.stop));
          passage.place(actor.asset, reduced, plan.stop.prop.type, undefined, plan.stop.yaw,
            !plan.job.task.station?.fab_route && Array.isArray(plan.stop.spot));
          this.visits.set(id, { ...plan, passage, worked: false, dwell: 0, wrap: 0, leaving: false, delivered: false });
          this.appointment = undefined;
          transit = true;
        }
      }
    }
    if (![...this.visits.values()].some(v => phaseLabel[v.passage.phase])) this.gate.update('office', 0, time, reduced);
    for (const [id, visit] of this.visits) {
      const { passage, job } = visit;
      const actor = actors.get(id)!.asset;
      if (reduced && visit.stop === visit.main) visit.remaining = [];
      if (reduced && !visit.leaving && visit.stop !== visit.main && !this.occupied(visit.main)) {
        const main = visit.main;
        passage.stationary(actor, this.fromGate(main), main.prop.type, main.yaw ?? 0);
        visit.stop = main;
        visit.remaining = [];
        visit.dwell = 0;
      }
      const stop = visit.stop;
      const finished = isFinished(job.task);
      if (passage.phase === 'data') {
        visit.dwell += dt;
        if (stop === visit.main) visit.worked = true;
        const minimum = reduced ? 0 : compressed ? 1.65 : 2.5;
        if (!transit && visit.dwell >= minimum && visit.remaining.length) {
          visit.remaining = visit.remaining.filter(item => item === visit.main ||
            !this.occupied(item) && !this.reservedMain(item));
        }
        const last = !visit.remaining.length && visit.worked;
        if (last && finished && visit.dwell >= minimum) visit.wrap += dt;
        if (!transit && (job.recalled || last && finished && visit.wrap >= (reduced ? .35 : .8))) {
          visit.leaving = true;
          transit = true;
        } else if (!transit && !job.recalled && !reduced && visit.dwell >= minimum) {
          const next = visit.remaining.find(item => !this.occupied(item));
          if (next && typeof stop.spot === 'string' && typeof next.spot === 'string') {
            passage.visit(this.coordinates(stop.spot, next.spot), this.fromGate(next), next.prop.type,
              next.yaw ?? 0, stop.prop.type === 'stocker' || stop.prop.type === 'sampler');
            visit.stop = next;
            visit.remaining = visit.remaining.filter(item => item !== next);
            visit.dwell = 0;
            transit = true;
          }
        }
      }
      // A cancellation during an aisle crossing reverses that very crossing.
      if (job.recalled && passage.phase !== 'data') visit.leaving = true;
      const wrap = visit.wrap > 0 ? job.task.status === 'failed' ? job.task.motions?.error ?? 'error_shock' :
        job.task.status === 'done' ? job.task.motions?.success ?? 'cheer' : undefined : undefined;
      const working = job.task.caller && visit.stop === visit.main && job.task.status !== 'waiting' ? job.task.motions?.working : undefined;
      passage.update(actor, !visit.leaving, true, time, dt, reduced,
        working ?? instrumentPose(visit.stop.prop.type, visit.dwell, job.task.status === 'waiting'), wrap, compressed || visit.leaving);
      if (passage.phase === 'office') {
        this.visits.delete(id);
        this.jobs.delete(job.task.id);
      }
    }
  }
}
