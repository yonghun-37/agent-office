import type { AnalysisReport, Handoff, Lot, Manifest, Role, Routing, Snapshot, Status, StepEvent } from './types';

const terminal = new Set<Status>(['succeeded', 'failed', 'cancelled']);

interface Run {
  lastSeq: number;
  parallelTools: boolean;
  steps: Map<string, StepEvent>;
  role?: Role;
  parentRunId?: string;
  zone?: string;
  finding?: StepEvent;
}

function toolRouter(routing: Routing) {
  const patterns = Object.entries(routing.tool_routing)
    .filter(([pattern]) => pattern.includes('*'))
    .map(([pattern, zone]) => {
      const escaped = pattern.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      return { pattern: new RegExp(`^${escaped.join('.*')}$`), zone };
    });
  return (event: StepEvent) => {
    const name = event.tool_name;
    if (event.step_type === 'tool' && name) {
      if (Object.hasOwn(routing.tool_routing, name)) return routing.tool_routing[name];
      const match = patterns.find(({ pattern }) => pattern.test(name));
      if (match) return match.zone;
    }
    return routing.step_routing[event.step_type];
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
  if (previous && event.step_type === 'handoff') {
    event = { ...event, target_zone: event.target_zone ?? previous.target_zone };
  }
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
  private routing: Routing & Pick<Partial<Manifest>, 'roles' | 'zones'>;
  private runs = new Map<string, Run>();
  private lineRoute: ReturnType<typeof toolRouter>;
  private analystRoute?: ReturnType<typeof toolRouter>;
  recent: StepEvent[] = [];

  constructor(routing: Routing & Pick<Partial<Manifest>, 'roles' | 'zones'>) {
    this.routing = routing;
    this.lineRoute = toolRouter(routing);
    if (routing.roles?.analyst) this.analystRoute = toolRouter(routing.roles.analyst);
  }

  reset(snapshot: Snapshot) {
    this.runs.clear();
    for (const source of snapshot.runs) {
      const run: Run = {
        lastSeq: 0, steps: new Map(), parallelTools: source.parallel_tools,
        role: source.role, parentRunId: source.parent_run_id, zone: source.target_zone, finding: source.finding,
      };
      // Snapshot steps retain creation order. The captured finding carries its own event sequence.
      for (const event of source.steps) storeStep(run, event);
      this.runs.set(source.run_id, run);
    }
    this.recent = snapshot.recent.slice(-16);
  }

  apply(event: StepEvent): boolean {
    const run: Run = this.runs.get(event.run_id) ?? { lastSeq: 0, parallelTools: false, steps: new Map() };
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
    if (role === 'engineer') {
      const source = this.routing.roles?.engineer?.station ?? 'target_zone';
      return event[source] ?? run?.zone ?? 'receiving';
    }
    if (role === 'analyst' && this.analystRoute) return this.analystRoute(event) ?? 'desk';
    if (event.step_type === 'turn' && event.status === 'succeeded') return 'shipping';
    return this.lineRoute(event) ?? 'receiving';
  }

  private projectLots(engineers: boolean): Lot[] {
    const lots: Lot[] = [];
    for (const [runId, run] of this.runs) {
      if ((run.role === 'engineer') !== engineers) continue;
      if (engineers && !this.validZone(run.zone)) continue;
      const { focus, closed } = projectRun(run);
      if (!focus) continue;
      const batchAtEquipment = !closed && run.parallelTools && !run.role;
      const lot: Lot = {
        runId,
        agentId: focus.agent_id,
        zone: batchAtEquipment ? this.routing.step_routing.tool ?? 'equip' : this.route(focus),
        status: focus.status,
        active: !closed,
        complete: closed?.status === 'succeeded',
      };
      if (run.role) Object.assign(lot, { role: run.role, focus });
      if (run.parentRunId) lot.parentRunId = run.parentRunId;
      lots.push(lot);
    }
    return lots;
  }

  lots() {
    return this.projectLots(false);
  }

  engineers() {
    return this.projectLots(true);
  }

  finding(runId: string) {
    return this.runs.get(runId)?.finding;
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
    return Boolean(zone && (!this.routing.zones || Object.hasOwn(this.routing.zones, zone)));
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
