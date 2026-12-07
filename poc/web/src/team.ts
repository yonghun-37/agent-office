import type { Manifest, Station, StepEvent, TeamMember } from './types';

type TeamConfig = Pick<Partial<Manifest>, 'team' | 'stations' | 'default_station' | 'tool_routing' | 'legacy_tool_routing'>;

const defaultLeader: TeamMember = {
  id: 'leader', label: '리더', badge: '리더', color: '#f3bb69', desk: [-7, 0, -0.5],
};

export function isToolCall(event: StepEvent) {
  return event.step_type === 'tool' ||
    (event.step_type === 'retrieval' && Boolean(event.tool_name || event.tool_kind));
}

export function nameRouter(routes: Record<string, string>) {
  const patterns = Object.entries(routes)
    .filter(([pattern]) => pattern.includes('*'))
    .map(([pattern, zone]) => {
      const escaped = pattern.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      return { pattern: new RegExp(`^${escaped.join('.*')}$`), zone };
    });
  return (name: string) => Object.hasOwn(routes, name) ? routes[name] :
    patterns.find(({ pattern }) => pattern.test(name))?.zone;
}

export function memberRouter(manifest: TeamConfig) {
  const configured = manifest.team?.members ?? [];
  const leader = configured.find((member) => member.id === 'leader') ?? defaultLeader;
  const members = [leader, ...configured.filter((member) => member.id !== leader.id)];
  const patterns = nameRouter(Object.fromEntries(members.flatMap((member) =>
    (member.tool_name_patterns ?? []).map((pattern) => [pattern, member.id]))));
  const ids = new Map(members.map((member) => [member.id, member]));
  const stations = manifest.stations ?? [];
  const byId = new Map(stations.map(station => [station.id, station]));
  const explicitNames = nameRouter(Object.fromEntries(stations.flatMap(station =>
    station.tool_name_patterns.map(pattern => [pattern, station.id]))));
  const overrides = nameRouter(manifest.tool_routing ?? {});
  const legacy = nameRouter(manifest.legacy_tool_routing ?? {});
  function stationFor(event: StepEvent, allowFallback = true): Station | undefined {
    if (!isToolCall(event) ||
        event.tool_kind === 'handoff' || event.tool_name === 'handoff_to_engineer') return;
    const name = event.tool_name;
    const explicit = name ? byId.get(explicitNames(name) ?? overrides(name) ?? '') : undefined;
    const byKind = stations.find(station => event.tool_kind && station.tool_kinds.includes(event.tool_kind));
    const byLegacyName = name ? byId.get(legacy(name) ?? '') : undefined;
    return explicit ?? byKind ?? byLegacyName ??
      (allowFallback ? byId.get(manifest.default_station ?? '') : undefined);
  }
  return {
    leader, members, stationFor,
    resolve(event: StepEvent): TeamMember {
      const station = stationFor(event);
      if (station) return ids.get(station.member) ?? leader;
      const byKind = members.find((member) => event.tool_kind && member.tool_kinds?.includes(event.tool_kind));
      if (event.tool_kind === 'sql') return byKind ?? leader;
      return (event.tool_name ? ids.get(patterns(event.tool_name) ?? '') : undefined) ?? byKind ?? leader;
    },
  };
}

export interface Assignment {
  id: string;
  member: TeamMember;
  title: string;
  zone: string;
  station?: Station;
  status: 'waiting' | 'progress' | 'done' | 'failed' | 'cancelled';
  event: StepEvent;
  result: StepEvent;
}

export function requiresCleanroom(task: Assignment) {
  return task.station?.requires_cleanroom ?? task.zone === 'terminal';
}

export const isFinished = (task: Assignment) => task.status === 'done' || task.status === 'failed' || task.status === 'cancelled';

export const ASSIGN_MS = 1100;
const COMPRESSED_ASSIGN_MS = 240;

export interface AssignmentFrame {
  task: Assignment;
  phase: 'dispatch' | 'work' | 'report';
  elapsed: number;
  compressed: boolean;
  queued: number;
}

interface Cue {
  task: Assignment;
  start?: number;
  report?: number;
  compressed: boolean;
}

export class AssignmentQueue {
  private queues = new Map<string, Cue[]>();
  private seen = new Map<string, Cue>();

  sync(tasks: Assignment[], now: number, restore: boolean, newTaskId?: string) {
    if (restore) {
      this.queues.clear();
      this.seen.clear();
    }
    for (const task of tasks) {
      const cue = this.seen.get(task.id);
      if (cue?.task.member.id === task.member.id && !(isFinished(cue.task) && !isFinished(task))) {
        cue.task = task;
        continue;
      }
      if (cue) {
        const previous = this.queues.get(cue.task.member.id);
        if (previous) this.queues.set(cue.task.member.id, previous.filter((item) => item !== cue));
      }
      const restored = restore && task.id !== newTaskId && !isFinished(task);
      const queue = this.queues.get(task.member.id) ?? [];
      const next = { task, compressed: restored, start: queue.length ? undefined : restored ? now - 1850 : now };
      this.seen.set(task.id, next);
      if (restore && isFinished(task)) continue;
      queue.push(next);
      if (queue.length >= 3) {
        for (const pending of queue) pending.compressed = true;
      }
      this.queues.set(task.member.id, queue);
    }
  }

  keepCurrent() {
    for (const queue of this.queues.values()) queue.splice(1);
  }

  frames(now: number, reduced: boolean, performed = (_task: Assignment) => true): AssignmentFrame[] {
    const frames: AssignmentFrame[] = [];
    for (const queue of this.queues.values()) {
      while (queue.length) {
        const cue = queue[0];
        cue.start ??= now;
        const elapsed = now - cue.start;
        const queued = queue.length - 1;
        const compressed = cue.compressed;
        const finished = isFinished(cue.task);
        if (finished && (reduced || performed(cue.task) && elapsed >= (compressed ? 380 : 1850))) cue.report ??= now;
        // An earlier open call can share a member with later calls. Keep the
        // pending cards in the board and render the next cue once this one ends.
        if (cue.report != null && now - cue.report >= (compressed ? 400 : 1750)) {
          queue.shift();
          continue;
        }
        const phase = cue.report != null ? 'report' :
          elapsed < (compressed ? COMPRESSED_ASSIGN_MS : reduced ? 600 : ASSIGN_MS) ? 'dispatch' : 'work';
        frames.push({ task: cue.task, phase, elapsed: phase === 'report' ? now - cue.report! : elapsed,
          compressed, queued });
        break;
      }
    }
    return frames;
  }
}
