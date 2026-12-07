import { memberRouter, nameRouter } from './team.ts';
import { tableFor } from './data-tables.ts';
import type { Assignment } from './team.ts';
import type { AnalysisReport, Handoff, Lot, Manifest, Role, Routing, Snapshot, Status, StepEvent, ToolKind } from './types';

const terminal = new Set<Status>(['succeeded', 'failed', 'cancelled']);
const toolStages: Record<ToolKind, number> = {
  glossary: 1, catalog: 2, sql: 3, rag: 4, structure: 5, handoff: 7,
};
const legacyStage = { glossary: 1, catalog: 2, terminal: 3, library: 4, structure: 5 };

interface Run {
  lastSeq: number;
  parallelTools: boolean;
  steps: Map<string, StepEvent>;
  openings: Map<string, StepEvent>;
  role?: Role;
  parentRunId?: string;
  zone?: string;
  finding?: StepEvent;
}

export function stageOf(event: StepEvent, zone?: string): number | undefined {
  if (event.stage != null) return event.stage;
  if (event.tool_kind) return toolStages[event.tool_kind];
  switch (event.step_type) {
    case 'turn': return event.status === 'succeeded' ? 8 : !terminal.has(event.status) ? 1 : undefined;
    case 'retrieval': return 4;
    case 'thinking': return 6;
    case 'handoff': return 7;
    case 'report':
    case 'answer': return 8;
    case 'user_input': return 1;
    case 'verify': return 6;
    case 'tool': return zone && Object.hasOwn(legacyStage, zone)
      ? legacyStage[zone as keyof typeof legacyStage] : undefined;
  }
}

export function displayRun(runId: string, parent?: string | null, bay?: string) {
  const root = parent ?? runId;
  const short = /^LOT-[\w-]{5,}$/i.test(root) ? root.slice(0, 8) :
    root.length > 13 ? `${root.slice(0, 8)}…${root.slice(-3)}` : root;
  return parent && bay ? `${short} › ${bay}` : short;
}

function toolRouter(routing: Routing) {
  const override = nameRouter(routing.tool_routing);
  const legacy = nameRouter(routing.legacy_tool_routing ?? {});
  return (event: StepEvent) => {
    const name = ['tool', 'retrieval', 'handoff'].includes(event.step_type) ? event.tool_name : null;
    return (name ? override(name) : undefined) ??
      (event.tool_kind ? routing.tool_kind_routing?.[event.tool_kind] : undefined) ??
      (name ? legacy(name) : undefined) ?? routing.step_routing[event.step_type];
  };
}

function storeStep(run: Run, event: StepEvent) {
  run.lastSeq = Math.max(run.lastSeq, event.seq);
  const hasFinding = Boolean(event.summary) && (event.step_type === 'thinking' || event.step_type === 'answer');
  run.role = event.role ?? run.role ?? (hasFinding || event.step_type === 'handoff' ? 'analyst' : undefined);
  run.parentRunId = event.parent_run_id ?? run.parentRunId;
  if (run.role === 'engineer') run.zone = event.target_zone ?? run.zone;
  if (run.role === 'analyst' && hasFinding &&
      event.seq > (run.finding?.seq ?? 0)) {
    run.finding = event;
  }
  const previous = run.steps.get(event.step_id);
  if (!previous) run.openings.set(event.step_id, event);
  if (previous) event = {
    ...event,
    tool_name: event.tool_name ?? previous.tool_name,
    tool_kind: event.tool_kind ?? previous.tool_kind,
    artifact: event.artifact ?? previous.artifact,
    stage: event.stage ?? previous.stage,
    label: event.label ?? previous.label,
    target_zone: event.target_zone ?? previous.target_zone,
    tool_call_id: event.tool_call_id ?? previous.tool_call_id,
  };
  if (previous && event.step_type === 'report') {
    event = { ...event, summary: event.summary ?? previous.summary, label: event.label ?? previous.label };
  }
  run.steps.set(event.step_id, event);
}

function projectRun(run: Run) {
  const steps = [...run.steps.values()];
  const turn = steps.findLast((event) => event.step_type === 'turn');
  const report = run.role === 'engineer' && steps.findLast((event) =>
    event.step_type === 'report' && terminal.has(event.status));
  const tools = steps.filter((event) => event.step_type === 'tool' && !terminal.has(event.status));
  const runningTool = tools.findLast((event) => event.status !== 'waiting') ?? tools.at(-1);
  const closed = turn && terminal.has(turn.status) ? turn : report || undefined;
  const focus = closed ?? runningTool ??
    steps.findLast((event) => event.step_type !== 'turn') ?? turn;
  return { closed, focus };
}

export class OfficeState {
  private routing: Routing & Pick<Partial<Manifest>, 'roles' | 'zones' | 'team' | 'cleanroom'>;
  private runs = new Map<string, Run>();
  readonly team: ReturnType<typeof memberRouter>;
  private lineRoute: ReturnType<typeof toolRouter>;
  private analystRoute?: ReturnType<typeof toolRouter>;
  recent: StepEvent[] = [];

  constructor(routing: Routing & Pick<Partial<Manifest>, 'roles' | 'zones' | 'team' | 'cleanroom'>) {
    this.routing = routing;
    this.team = memberRouter(routing);
    this.lineRoute = toolRouter(routing);
    if (routing.roles?.analyst) this.analystRoute = toolRouter(routing.roles.analyst);
  }

  reset(snapshot: Snapshot) {
    const previous = this.runs;
    this.runs = new Map();
    for (const source of snapshot.runs) {
      const run: Run = {
        lastSeq: 0, steps: new Map(), openings: new Map(), parallelTools: source.parallel_tools,
        role: source.role, parentRunId: source.parent_run_id, zone: source.target_zone, finding: source.finding,
      };
      // Snapshot steps retain creation order. The captured finding carries its own event sequence.
      for (const event of source.steps) {
        storeStep(run, event);
        const known = previous.get(source.run_id)?.openings.get(event.step_id);
        if (known?.status === 'started' && known.session_id === event.session_id &&
            known.seq <= event.seq) run.openings.set(event.step_id, known);
      }
      for (const event of snapshot.recent) {
        if (event.run_id === source.run_id && event.status === 'started' && run.steps.has(event.step_id)) {
          run.openings.set(event.step_id, event);
        }
      }
      this.runs.set(source.run_id, run);
    }
    this.recent = snapshot.recent.slice(-16);
  }

  apply(event: StepEvent): boolean {
    const run: Run = this.runs.get(event.run_id) ?? { lastSeq: 0, parallelTools: false, steps: new Map(), openings: new Map() };
    if (event.seq <= run.lastSeq) return false;
    storeStep(run, event);
    if (event.step_type === 'tool') {
      const open = [...run.steps.values()].filter((step) =>
        step.step_type === 'tool' && !terminal.has(step.status)).length;
      run.parallelTools = open > 0 && (run.parallelTools || open > 1);
    }
    this.runs.set(event.run_id, run);
    this.recent = [...this.recent.slice(-15), event];
    return true;
  }

  route(event: StepEvent): string {
    const run = this.runs.get(event.run_id);
    const role = event.role ?? run?.role;
    if (event.tool_kind === 'sql') return 'terminal';
    if (event.target_zone && this.team.engineers.has(event.target_zone) && (event.step_type === 'handoff' ||
        event.tool_kind === 'handoff' || event.tool_name === 'handoff_to_engineer')) return event.target_zone;
    if (role === 'engineer') {
      if (event.step_type === 'tool' && this.lineRoute(event) === 'terminal') return 'terminal';
      const source = this.routing.roles?.engineer?.station ?? 'target_zone';
      return event[source] ?? run?.zone ?? 'receiving';
    }
    if (role === 'analyst' && this.analystRoute) return this.analystRoute(event) ?? this.lineRoute(event) ?? 'desk';
    if (!this.routing.tool_kind_routing && event.step_type === 'turn' && event.status === 'succeeded') return 'shipping';
    return this.lineRoute(event) ?? 'receiving';
  }

  private projectLots(engineers: boolean): Lot[] {
    const lots: Lot[] = [];
    for (const [runId, run] of this.runs) {
      if ((run.role === 'engineer') !== engineers) continue;
      if (engineers && !this.validZone(run.zone)) continue;
      const { focus, closed } = projectRun(run);
      if (!focus) continue;
      const batchAtEquipment = !closed && run.parallelTools && !run.role && !this.routing.tool_kind_routing;
      const priorAction = !engineers && !closed && focus.step_type === 'thinking' && !focus.summary
        ? [...run.steps.values()].findLast((step) => step.step_type !== 'thinking' && step.step_type !== 'turn')
        : undefined;
      const keepInside = priorAction && this.route(priorAction) === 'terminal';
      const lot: Lot = {
        runId,
        agentId: focus.agent_id,
        zone: batchAtEquipment ? this.routing.step_routing.tool ?? 'equip' :
          keepInside ? 'terminal' : this.route(focus),
        status: focus.status,
        active: !closed,
        complete: closed?.status === 'succeeded',
      };
      Object.assign(lot, { role: run.role, focus });
      if (run.parentRunId) lot.parentRunId = run.parentRunId;
      lots.push(lot);
    }
    return lots;
  }

  lots() {
    return this.projectLots(false);
  }

  displayLot(): Lot | undefined {
    const lots = this.lots();
    return lots.findLast((lot) => lot.active) ?? lots.reduce<Lot | undefined>((latest, lot) => {
      if (!latest || Date.parse(lot.focus!.occurred_at) >= Date.parse(latest.focus!.occurred_at)) return lot;
      return latest;
    }, undefined);
  }

  engineers() {
    return this.projectLots(true);
  }

  finding(runId: string) {
    return this.runs.get(runId)?.finding;
  }

  question(runId?: string) {
    const run = runId ? this.runs.get(runId) : undefined;
    if (!run) return undefined;
    return [...run.openings.values()].find((event) => event.step_type === 'turn' &&
      !terminal.has(event.status) && event.label)?.label ?? undefined;
  }

  engineerQueries(runId?: string): Assignment[] {
    if (!runId) return [];
    const tasks: Assignment[] = [];
    const parent = this.runs.get(runId);
    const parentClosed = parent && projectRun(parent).closed;
    for (const [id, run] of this.runs) {
      if (run.role !== 'engineer' || run.parentRunId !== runId || !run.zone) continue;
      const member = this.team.engineers.get(run.zone);
      if (!member) continue;
      const closed = parentClosed || projectRun(run).closed;
      for (const step of run.steps.values()) {
        if (step.step_type !== 'tool' || this.route(step) !== 'terminal') continue;
        const opening = run.openings.get(step.step_id) ?? step;
        const status = step.status === 'succeeded' ? 'done' : step.status === 'failed' ? 'failed' :
          step.status === 'cancelled' || closed ? 'cancelled' : step.status === 'waiting' ? 'waiting' : 'progress';
        tasks.push({ id: JSON.stringify([id, step.step_id]), member, zone: 'terminal', status,
          title: opening.label ?? opening.artifact?.title ?? '공정 데이터 조회', event: step, result: step });
      }
    }
    return tasks;
  }

  staleTables(runId?: string) {
    const held = new Set<string>();
    if (!runId || !this.routing.cleanroom) return held;
    const tables = this.routing.cleanroom.stocker.slots.map((slot) => slot.table);
    const samples = [...this.runs.entries()]
      .filter(([id, run]) => id === runId || run.parentRunId === runId)
      .flatMap(([, run]) => [...run.steps.values()])
      .filter((event) => event.status === 'succeeded' && event.artifact?.kind === 'catalog')
      .sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at) || a.seq - b.seq);
    for (const event of samples) {
      const table = tableFor(event.artifact, tables);
      const age = event.artifact?.metrics?.freshness_hours;
      if (!table || age == null) continue;
      if (age > 24) held.add(table);
      else held.delete(table);
    }
    return held;
  }

  leaderStep(runId?: string) {
    const run = runId ? this.runs.get(runId) : undefined;
    if (!run) return undefined;
    const { closed } = projectRun(run);
    return closed ?? [...run.steps.values()].filter((event) =>
      event.step_type === 'turn' || event.step_type === 'thinking' || event.step_type === 'answer' ||
      event.step_type === 'user_input' || event.step_type === 'verify')
      .reduce<StepEvent | undefined>((latest, event) => !latest || event.seq > latest.seq ? event : latest, undefined);
  }

  assignments(runId?: string): Assignment[] {
    const run = runId ? this.runs.get(runId) : undefined;
    if (!run || run.role === 'engineer') return [];
    const steps = [...run.steps.values()];
    const isHandoffTool = (step: StepEvent) => step.step_type === 'tool' &&
      (step.tool_kind === 'handoff' || step.tool_name === 'handoff_to_engineer');
    const handoffs = steps.filter((step) => step.step_type === 'handoff');
    const paired = new Set<StepEvent>();
    const transferFor = new Map<StepEvent, StepEvent>();
    const opening = (step: StepEvent) => run.openings.get(step.step_id) ?? step;
    const order = new Map(steps.map((step, index) => [step, index]));
    for (const tool of steps.filter(isHandoffTool)) {
      const transfer = handoffs.find((step) => !paired.has(step) &&
        (tool.target_zone ? tool.target_zone === step.target_zone :
          Math.abs(opening(tool).seq - opening(step).seq) === 1));
      if (transfer) {
        paired.add(transfer);
        transferFor.set(tool, transfer);
      }
    }
    const closed = projectRun(run).closed;
    const transfers = steps.filter((step) => (step.step_type === 'handoff' && !paired.has(step)) ||
      (isHandoffTool(step) && (step.target_zone || transferFor.has(step))));
    const firstOf = (step: StepEvent) => {
      const transfer = transferFor.get(step);
      return transfer && order.get(transfer)! < order.get(step)! ? transfer : step;
    };
    return steps.flatMap((step): Assignment[] => {
      if (step.step_type !== 'tool' && (step.step_type !== 'handoff' || paired.has(step))) return [];
      const transfer = transferFor.get(step);
      const destination = transfer?.target_zone ?? step.target_zone;
      const bay = (transfer || step.step_type === 'handoff' || isHandoffTool(step)) &&
        this.validZone(destination) ? destination : undefined;
      const first = opening(firstOf(step));
      const peers = bay ? transfers.filter((other) => (transferFor.get(other)?.target_zone ?? other.target_zone) === bay) : [];
      const next = peers.find((other) => order.get(firstOf(other))! > order.get(firstOf(step))!);
      const since = Date.parse(opening(transfer ?? step).occurred_at);
      const until = next ? Date.parse(opening(transferFor.get(next) ?? next).occurred_at) : Infinity;
      const child = bay ? [...this.runs.values()].findLast((item) => {
        if (item.parentRunId !== runId || item.zone !== bay) return false;
        // Without the opening event, use the earliest available child step.
        const childStart = [...item.openings.values()].reduce((earliest, event) =>
          Math.min(earliest, Date.parse(event.occurred_at)), Infinity);
        return peers.length === 1 || (childStart >= since && childStart < until);
      }) : undefined;
      const report = child && [...child.steps.values()].findLast((event) =>
        event.step_type === 'report' && terminal.has(event.status));
      const childEnd = child && projectRun(child).closed;
      const failed = step.status === 'failed' || transfer?.status === 'failed' ||
        (!report && childEnd?.status === 'failed');
      const cancelled = step.status === 'cancelled' || transfer?.status === 'cancelled' ||
        (!report && childEnd?.status === 'cancelled');
      const done = Boolean(report || childEnd) ||
        ((!bay || closed) && (step.status === 'succeeded' || transfer?.status === 'succeeded'));
      const status = failed ? 'failed' : cancelled ? 'cancelled' : done ? 'done' : closed ? 'cancelled' :
        step.status === 'waiting' ? 'waiting' : 'progress';
      const member = this.team.resolve({ ...step, target_zone: bay });
      const destinationZone = this.route(step);
      const zone = bay ?? (member.id === this.team.leader.id && destinationZone !== 'terminal' ? 'command' : destinationZone);
      return [{
        id: first.step_id, member, zone, event: step,
        title: first.label ?? first.artifact?.title ?? first.tool_name ?? '도구 실행',
        status, result: report ?? (failed && transfer && terminal.has(transfer.status) &&
          !terminal.has(step.status) ? transfer : step),
      }];
    });
  }

  evidence(runId: string) {
    const steps = [...(this.runs.get(runId)?.steps.values() ?? [])];
    return steps.filter((step) => step.artifact).sort((a, b) => b.seq - a.seq);
  }

  routeCard(runId?: string) {
    const visits = Array<number>(8).fill(0);
    const run = runId ? this.runs.get(runId) : undefined;
    let previous: number | undefined;
    let current: number | undefined;
    if (run) {
      const { focus, closed } = projectRun(run);
      const steps = [...run.steps.values()];
      const stages = steps.map((step) => step.step_type === 'turn' ? 1 : stageOf(step, this.route(step)));
      const finalStage = closed?.step_type === 'turn' ? stageOf(closed) : undefined;
      if (finalStage === 8) stages.push(finalStage);
      for (const stage of stages) if (stage !== undefined && stage !== previous) {
        visits[stage - 1]++;
        previous = stage;
      }
      if (!closed && focus) current = stageOf(focus, this.route(focus));
    }
    return visits.map((count, index) => ({ stage: index + 1, visits: count, current: current === index + 1 }));
  }

  metrics(runId?: string) {
    const result = { calls: 0, entries: 0, investigated: 0, confirmed: 0, dataIssue: 0 };
    if (!runId) return result;
    for (const [id, run] of this.runs) {
      const parent = id === runId;
      if (!parent && run.parentRunId !== runId) continue;
      const calls = new Set<string>();
      const steps = [...run.steps.values()];
      // A cold snapshot retains step creation order, but may have discarded the
      // opening event. Bound its start using the next step as well as its result.
      const starts = steps.map((step) => (run.openings.get(step.step_id) ?? step).seq);
      for (let i = starts.length - 2; i >= 0; i--) starts[i] = Math.min(starts[i], starts[i + 1] - 1);
      let inside = false;
      let sqlThrough = 0;
      for (const [i, step] of steps.entries()) {
        if (step.step_type === 'tool' || (step.step_type === 'handoff' && step.tool_name)) {
          calls.add(step.tool_call_id ?? step.step_id);
        }
        if (step.step_type === 'tool' || step.step_type === 'retrieval' ||
            step.step_type === 'handoff' || step.step_type === 'answer') {
          if (this.route(step) === 'terminal') {
            if (!inside) result.entries++;
            inside = true;
            sqlThrough = Math.max(sqlThrough, terminal.has(step.status) ? step.seq : Infinity);
          } else if (starts[i] > sqlThrough) inside = false;
        }
        if (parent && step.artifact?.kind === 'verdict' &&
            step.artifact.title === '데이터 이상' && step.status === 'succeeded') result.dataIssue = 1;
      }
      result.calls += calls.size;
    }
    result.investigated = new Set(this.handoffs().filter((handoff) => handoff.runId === runId)
      .map((handoff) => handoff.zone)).size;
    result.confirmed = new Set(this.reports().filter((report) => report.runId === runId && report.confirmed)
      .map((report) => report.zone)).size;
    return result;
  }

  handoffs(): Handoff[] {
    const transfers: Handoff[] = [];
    const children = new Map<string, Map<string, Run>>();
    for (const run of this.runs.values()) {
      if (run.role !== 'engineer' || !run.parentRunId || !run.zone) continue;
      const stations = children.get(run.parentRunId) ?? new Map<string, Run>();
      stations.set(run.zone, run);
      children.set(run.parentRunId, stations);
    }
    for (const [runId, run] of this.runs) {
      const stations = children.get(runId);
      const parentClosed = projectRun(run).closed;
      for (const step of run.steps.values()) {
        const zone = step.target_zone;
        if (step.step_type !== 'handoff' || !this.validZone(zone) ||
            step.status === 'failed' || step.status === 'cancelled') continue;
        const child = stations?.get(zone);
        const closed = parentClosed || (child && projectRun(child).closed);
        transfers.push({
          id: JSON.stringify([runId, step.step_id]), runId, zone,
          stage: closed ? 'closed' : child || step.status === 'succeeded' ? 'arrived' : 'transfer',
        });
      }
    }
    return transfers;
  }

  reports(): AnalysisReport[] {
    const reports: AnalysisReport[] = [];
    for (const [runId, run] of this.runs) {
      if (run.role !== 'engineer' || !this.validZone(run.zone)) continue;
      for (const step of run.steps.values()) {
        if (step.step_type !== 'report' || (step.status !== 'succeeded' && step.status !== 'failed')) continue;
        const confirmed = step.status === 'succeeded';
        reports.push({
          id: JSON.stringify([runId, step.step_id]), runId: run.parentRunId ?? runId, zone: run.zone,
          title: step.label ?? (confirmed ? '이상 확인' : '이상 없음'),
          summary: step.summary ?? undefined, confirmed, time: Date.parse(step.occurred_at),
        });
      }
    }
    return reports.reverse().sort((a, b) => b.time - a.time);
  }

  private validZone(zone: string | null | undefined): zone is string {
    if (!zone) return false;
    if (this.team.engineers.size) return this.team.engineers.has(zone);
    return !this.routing.zones || Object.hasOwn(this.routing.zones, zone);
  }

  yield(): { passed: number; executed: number } {
    let passed = 0;
    let executed = 0;
    for (const run of this.runs.values()) {
      for (const step of run.steps.values()) {
        if (step.step_type !== 'verify') continue;
        if (step.status === 'succeeded') passed += 1;
        if (step.status === 'succeeded' || step.status === 'failed') executed += 1;
      }
    }
    return { passed, executed };
  }
}
