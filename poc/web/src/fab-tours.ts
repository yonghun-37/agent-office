import { AnalystPassage, phaseLabel } from './analyst-passage.ts';
import type { Airlock } from './airlock';
import type { TeamCharacter } from './models';
import type { OfficePaths, Walker } from './office-motion';
import { isFinished, requiresCleanroom } from './team.ts';
import type { Assignment } from './team';
import type { Manifest, Position, Station } from './types';
import { tableFor } from './data-tables.ts';
import type { PropType } from './props/catalog';

interface Stop {
  id: string;
  spot: Station['spot'];
  prop: Station['prop'];
  yaw?: number;
}

interface Job {
  task: Assignment;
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
    this.instruments = new Map(manifest.cleanroom.instruments?.map(item => [item.id, item]));
    this.tables = manifest.cleanroom.stocker.slots.map(slot => slot.table);
  }

  reset() {
    this.jobs.clear();
    this.visits.clear();
    this.seen.clear();
    this.appointment = undefined;
  }

  pending(id: string) { return this.jobs.has(id); }

  sync(tasks: Assignment[], restore: boolean, recall: boolean) {
    for (const task of tasks.filter(requiresCleanroom)) {
      let job = this.jobs.get(task.id);
      if (!job && !this.seen.has(task.id)) {
        this.seen.add(task.id);
        if (recall || restore && isFinished(task) || task.status === 'cancelled') continue;
        job = { task, recalled: false };
        this.jobs.set(task.id, job);
      }
      if (!job) continue;
      job.task = task;
      job.table = tableFor(task.event.artifact, this.tables) ?? job.table;
      // A turn can close immediately after the result. Finish the operator's
      // accepted visit, but do not replay a backlog of unassigned calls.
      const accepted = this.visits.get(task.member.id)?.job === job || this.appointment?.job === job;
      if (task.status === 'cancelled' || recall && !(accepted && isFinished(task))) job.recalled = true;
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

  private plan(job: Job, reduced: boolean, compressed: boolean) {
    const station = job.task.station!;
    const main = [...this.instruments.values()].find(stop => stop.spot === station.spot) ?? station;
    const route = station.fab_route?.map(id => this.instruments.get(id)!) ?? [main];
    const stops = reduced || isFinished(job.task) ? [main] :
      compressed && route.length > 2 ? [main, route.at(-1)!].filter((item, i) => !i || item !== main) : [...route];
    const stop = stops.find(item => !this.occupied(item));
    if (stop) return { job, main, stop, remaining: stops.slice(stops.indexOf(stop) + 1) };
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
        if (actor?.walker.at('airlock-entry')) {
          if ((reduced || isFinished(plan.job.task)) && plan.stop !== plan.main && !this.occupied(plan.main)) {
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
        if (stop.id === visit.main.id) visit.worked = true;
        if (finished && visit.worked) visit.wrap += dt;
        const wrapped = finished && visit.worked && visit.wrap >= (reduced ? .35 : 1.35);
        const cancel = job.recalled && (!visit.worked || job.task.status === 'cancelled');
        if (!transit && !this.appointment && (cancel || wrapped || job.recalled && !finished)) {
          visit.leaving = true;
          transit = true;
        } else if (!transit && !job.recalled && !reduced && (!finished || !visit.worked) &&
            visit.dwell >= (stop.prop.type === 'stocker' ? 1.0 : compressed ? 1.65 : 3.2)) {
          const candidates = finished ? [visit.main] : visit.remaining;
          const next = candidates.find(item => item.id !== stop.id && !this.occupied(item));
          if (next && typeof stop.spot === 'string' && typeof next.spot === 'string') {
            passage.visit(this.coordinates(stop.spot, next.spot), this.fromGate(next), next.prop.type,
              next.yaw ?? 0, stop.prop.type === 'stocker' || stop.prop.type === 'sampler');
            visit.stop = next;
            visit.remaining = visit.remaining.slice(visit.remaining.indexOf(next) + 1);
            visit.dwell = 0;
            transit = true;
          }
        }
      }
      // A cancellation during an aisle crossing reverses that very crossing.
      if (job.recalled && passage.phase !== 'data') visit.leaving = true;
      const wrap = finished && visit.worked ? job.task.status === 'failed' ? job.task.motions?.error ?? 'error_shock' :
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
