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

function nameRouter(routes: Record<string, string>) {
  const patterns = Object.entries(routes)
    .filter(([pattern]) => pattern.includes('*'))
    .map(([pattern, zone]) => {
      const escaped = pattern.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      return { pattern: new RegExp(`^${escaped.join('.*')}$`), zone };
    });
  return (name: string) => Object.hasOwn(routes, name) ? routes[name] :
    patterns.find(({ pattern }) => pattern.test(name))?.zone;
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
  if (previous) event = {
    ...event,
    tool_name: event.tool_name ?? previous.tool_name,
    tool_kind: event.tool_kind ?? previous.tool_kind,
    artifact: event.artifact ?? previous.artifact,
    stage: event.stage ?? previous.stage,
    label: event.label ?? previous.label,
  };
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

  engineers() {
    return this.projectLots(true);
  }

  finding(runId: string) {
    return this.runs.get(runId)?.finding;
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
      let inside = false;
      for (const step of run.steps.values()) {
        if (step.step_type === 'tool' || (step.step_type === 'handoff' && step.tool_name)) {
          calls.add(step.tool_call_id ?? step.step_id);
        }
        if (parent && (step.step_type === 'tool' || step.step_type === 'retrieval' ||
            step.step_type === 'handoff' || step.step_type === 'answer')) {
          const sql = this.route(step) === 'terminal';
          if (sql && !inside) result.entries++;
          inside = sql;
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
