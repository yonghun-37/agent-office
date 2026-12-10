import { isDelegation, isToolCall, memberRouter, nameRouter } from './team.ts';
import { tableFor } from './data-tables.ts';
import type { Assignment } from './team.ts';
import type { OfficeConfig } from './office-config';
import type { Lot, Manifest, Role, Routing, Snapshot, Status, StepEvent, TeamRoster, ToolKind } from './types';

type StateConfig = Routing & Pick<Partial<Manifest>, 'office' | 'mcp_servers' | 'subagents' | 'spare_members' | 'roles' | 'team' | 'cleanroom' | 'stations' | 'default_station'>;

const terminal = new Set<Status>(['succeeded', 'failed', 'cancelled']);
export const stageLabels = ['질문 해석', '데이터 탐색', '조회', '맥락 확인', '구조 연결', '판정', '보고'];
const toolStages: Partial<Record<ToolKind, number>> = {
  glossary: 1, catalog: 2, sql: 3, rag: 4, structure: 5,
};
const legacyStage = { glossary: 1, catalog: 2, terminal: 3, library: 4, structure: 5 };

interface Run {
  lastSeq: number;
  parallelTools: boolean;
  steps: Map<string, StepEvent>;
  openings: Map<string, StepEvent>;
  role?: Role;
  parentRunId?: string;
  finding?: StepEvent;
}

export function isLegacyEvent(event: StepEvent) {
  return Boolean(event.parent_run_id) || event.role === 'engineer' ||
    event.step_type === 'handoff' || event.step_type === 'report' ||
    event.tool_kind === 'handoff' || event.tool_name === 'handoff_to_engineer';
}

function isChild(run: Run) {
  return Boolean(run.parentRunId) || run.role === 'engineer';
}

function workSteps(run: Run) {
  return isChild(run) ? [] : [...run.steps.values()].filter(event => event.step_type !== 'speech' && !isLegacyEvent(event));
}

export function stageOf(event: StepEvent, zone?: string): number | undefined {
  if (isLegacyEvent(event)) return undefined;
  if (event.stage === 8) return 7;
  if (event.stage != null) return event.stage;
  if (event.tool_kind) return toolStages[event.tool_kind];
  switch (event.step_type) {
    case 'turn': return event.status === 'succeeded' ? 7 : !terminal.has(event.status) ? 1 : undefined;
    case 'retrieval': return 4;
    case 'thinking': return 6;
    case 'answer': return 7;
    case 'user_input': return 1;
    case 'verify': return 6;
    case 'tool': return zone && Object.hasOwn(legacyStage, zone)
      ? legacyStage[zone as keyof typeof legacyStage] : undefined;
  }
}

function toolRouter(routing: Routing) {
  const override = nameRouter(routing.tool_routing ?? {});
  const legacy = nameRouter(routing.legacy_tool_routing ?? {});
  return (event: StepEvent) => {
    const name = ['tool', 'retrieval'].includes(event.step_type) ? event.tool_name : null;
    return (name ? override(name) : undefined) ??
      (event.tool_kind ? routing.tool_kind_routing?.[event.tool_kind] : undefined) ??
      (name ? legacy(name) : undefined) ?? routing.step_routing[event.step_type];
  };
}

function storeStep(run: Run, event: StepEvent) {
  run.lastSeq = Math.max(run.lastSeq, event.seq);
  const hasFinding = Boolean(event.summary) && (event.step_type === 'thinking' || event.step_type === 'answer');
  run.role = event.role ?? run.role ?? (hasFinding ? 'analyst' : undefined);
  run.parentRunId = event.parent_run_id ?? run.parentRunId;
  if (!isChild(run) && !isLegacyEvent(event) && hasFinding &&
      event.seq > (run.finding?.seq ?? 0)) {
    run.finding = event;
  }
  const previous = run.steps.get(event.step_id);
  if (!previous) run.openings.set(event.step_id, event);
  if (previous) event = {
    ...event,
    tool_name: event.tool_name ?? previous.tool_name,
    tool_kind: event.tool_kind ?? previous.tool_kind,
    first_seq: event.first_seq ?? previous.first_seq,
    first_index: event.first_index ?? previous.first_index,
    mcp_server: event.mcp_server ?? previous.mcp_server,
    subagent_type: event.subagent_type ?? previous.subagent_type,
    parent_step_id: event.parent_step_id ?? previous.parent_step_id,
    artifact: event.artifact ?? previous.artifact,
    stage: event.stage ?? previous.stage,
    label: event.label ?? previous.label,
    summary: event.summary ?? previous.summary,
    tool_call_id: event.tool_call_id ?? previous.tool_call_id,
  };
  run.steps.set(event.step_id, event);
}

function projectRun(run: Run) {
  const steps = workSteps(run);
  const turn = steps.findLast((event) => event.step_type === 'turn');
  const tools = steps.filter((event) => isToolCall(event) && !terminal.has(event.status));
  const runningTool = tools.findLast((event) => event.status !== 'waiting') ?? tools.at(-1);
  const closed = turn && terminal.has(turn.status) ? turn : undefined;
  const focus = closed ?? runningTool ??
    steps.findLast((event) => event.step_type !== 'turn') ?? turn;
  return { closed, focus };
}

export class OfficeState {
  private routing: StateConfig;
  private runs = new Map<string, Run>();
  team: ReturnType<typeof memberRouter>;
  private lineRoute: ReturnType<typeof toolRouter>;
  private analystRoute?: ReturnType<typeof toolRouter>;
  recent: StepEvent[] = [];

  constructor(routing: StateConfig, roster?: TeamRoster, config?: OfficeConfig) {
    this.routing = routing;
    this.team = memberRouter(routing, roster, config);
    this.lineRoute = toolRouter(routing);
    if (routing.roles?.analyst) this.analystRoute = toolRouter(routing.roles.analyst);
  }

  configure(roster: TeamRoster | undefined, config?: OfficeConfig, manifest?: StateConfig) {
    if (manifest) this.routing = manifest;
    this.team = memberRouter(this.routing, roster, config);
    this.indexCast();
  }

  reset(snapshot: Snapshot) {
    const previous = this.runs;
    this.runs = new Map();
    for (const source of snapshot.runs) {
      const run: Run = {
        lastSeq: 0, steps: new Map(), openings: new Map(), parallelTools: source.parallel_tools,
        role: source.role, parentRunId: source.parent_run_id, finding: source.finding,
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
    this.indexCast();
    this.recent = snapshot.recent.slice(-16);
  }

  apply(event: StepEvent): boolean {
    const run: Run = this.runs.get(event.run_id) ?? { lastSeq: 0, parallelTools: false, steps: new Map(), openings: new Map() };
    if (event.seq <= run.lastSeq) return false;
    storeStep(run, event);
    if (isToolCall(run.steps.get(event.step_id)!) && !isLegacyEvent(event)) {
      const open = workSteps(run).filter((step) =>
        isToolCall(step) && !terminal.has(step.status)).length;
      run.parallelTools = open > 0 && (run.parallelTools || open > 1);
    }
    this.runs.set(event.run_id, run);
    if (event.agent_id === 'opencode' && isToolCall(event)) this.indexCast();
    this.recent = [...this.recent.slice(-15), event];
    return true;
  }

  private indexCast() {
    this.team.indexRuns([...this.runs.values()].map(run => run.steps.values()));
  }

  route(event: StepEvent): string {
    const station = this.team.stationFor(event);
    if (station) return station.id;
    const run = this.runs.get(event.run_id);
    const role = event.role ?? run?.role;
    if (event.tool_kind === 'sql') return 'terminal';
    if (role === 'analyst' && this.analystRoute) return this.analystRoute(event) ?? this.lineRoute(event) ?? 'desk';
    if (!this.routing.stations && !this.routing.tool_kind_routing &&
        event.step_type === 'turn' && event.status === 'succeeded') return 'shipping';
    return this.lineRoute(event) ?? 'receiving';
  }

  private entersCleanroom(event: StepEvent) {
    return this.team.stationFor(event)?.requires_cleanroom ?? this.route(event) === 'terminal';
  }

  lots(): Lot[] {
    const lots: Lot[] = [];
    for (const [runId, run] of this.runs) {
      const { focus, closed } = projectRun(run);
      if (!focus) continue;
      const batchAtEquipment = !closed && run.parallelTools && !run.role &&
        !this.routing.stations && !this.routing.tool_kind_routing;
      const priorAction = !closed && focus.step_type === 'thinking' && !focus.summary
        ? workSteps(run).findLast((step) => step.step_type !== 'thinking' && step.step_type !== 'turn')
        : undefined;
      const keepInside = priorAction && this.entersCleanroom(priorAction);
      const lot: Lot = {
        runId,
        agentId: focus.agent_id,
        zone: batchAtEquipment ? this.routing.step_routing.tool ?? 'equip' :
          keepInside ? this.route(priorAction) : this.route(focus),
        status: focus.status,
        active: !closed,
        complete: closed?.status === 'succeeded',
      };
      Object.assign(lot, { role: run.role, focus });
      lots.push(lot);
    }
    return lots;
  }

  displayLot(): Lot | undefined {
    const lots = this.lots();
    return lots.findLast((lot) => lot.active) ?? lots.reduce<Lot | undefined>((latest, lot) => {
      if (!latest || Date.parse(lot.focus!.occurred_at) >= Date.parse(latest.focus!.occurred_at)) return lot;
      return latest;
    }, undefined);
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

  staleTables(runId?: string) {
    const held = new Set<string>();
    if (!runId || !this.routing.cleanroom) return held;
    const tables = this.routing.cleanroom.stocker.slots.map((slot) => slot.table);
    const run = this.runs.get(runId);
    if (!run) return held;
    const samples = workSteps(run)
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
    return closed ?? workSteps(run).filter((event) =>
      event.step_type === 'turn' || event.step_type === 'thinking' || event.step_type === 'answer' ||
      event.step_type === 'user_input' || event.step_type === 'verify')
      .reduce<StepEvent | undefined>((latest, event) => !latest || event.seq > latest.seq ? event : latest, undefined);
  }

  assignments(runId?: string): Assignment[] {
    const run = runId ? this.runs.get(runId) : undefined;
    if (!run) return [];
    const closed = projectRun(run).closed;
    return workSteps(run).filter(isToolCall).map((step) => {
      const first = run.openings.get(step.step_id) ?? step;
      const status = step.status === 'failed' ? 'failed' : step.status === 'succeeded' ? 'done' :
        step.status === 'cancelled' || closed ? 'cancelled' : step.status === 'waiting' ? 'waiting' : 'progress';
      const member = this.team.resolve(step);
      const destination = this.route(step);
      const station = this.team.stationFor(step);
      const parentTask = this.team.parentTask(step);
      const activity = this.team.activityFor(step);
      const caller = this.team.delegator(step);
      const atOwnDesk = !activity && isDelegation(step) || !station?.requires_cleanroom &&
        (!activity && parentTask && !step.mcp_server ||
          (activity || step.agent_id === 'opencode') && station?.id === this.routing.default_station);
      const zone = !station && member.id === this.team.leader.id && destination !== 'terminal' ? 'command' : destination;
      return {
        id: first.step_id, member, zone, station, event: step, result: step, status,
        parentTask, caller: activity ? caller : undefined,
        delegator: (isDelegation(step) || activity) && caller.id !== member.id ? caller : undefined,
        workSpot: atOwnDesk ? member.home ?? 'home-' + member.id : undefined,
        motions: activity?.motions ?? this.team.serverFor(step)?.motions,
        title: activity?.label ?? first.label ?? first.artifact?.title ?? first.tool_name ?? '도구 실행',
      };
    });
  }

  verdict(runId?: string) {
    const run = runId ? this.runs.get(runId) : undefined;
    if (!run) return undefined;
    const verdicts = workSteps(run).filter((step) => step.status === 'succeeded' && step.artifact?.kind === 'verdict');
    return verdicts.findLast((step) => step.step_type === 'answer') ??
      verdicts.findLast((step) => step.step_type === 'turn');
  }

  evidence(runId: string) {
    return [...this.runs.entries()].filter(([id, run]) => id === runId || run.parentRunId === runId)
      .flatMap(([, run]) => [...run.steps.values()].filter((step) => step.artifact))
      .sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at) || b.seq - a.seq);
  }

  routeCard(runId?: string) {
    const visits = Array<number>(stageLabels.length).fill(0);
    const run = runId ? this.runs.get(runId) : undefined;
    let previous: number | undefined;
    let current: number | undefined;
    if (run) {
      const { focus, closed } = projectRun(run);
      const steps = workSteps(run);
      const stages = steps.map((step) => step.step_type === 'turn' ? 1 : stageOf(step, this.route(step)));
      const finalStage = closed?.step_type === 'turn' ? stageOf(closed) : undefined;
      if (finalStage === 7) stages.push(finalStage);
      for (const stage of stages) if (stage !== undefined && stage !== previous) {
        visits[stage - 1]++;
        previous = stage;
      }
      if (!closed && focus) current = stageOf(focus, this.route(focus));
    }
    return visits.map((count, index) => ({ stage: index + 1, visits: count, current: current === index + 1 }));
  }

  metrics(runId?: string) {
    const result = { calls: 0, entries: 0 };
    const run = runId ? this.runs.get(runId) : undefined;
    if (!run) return result;
    const calls = new Set<string>();
    const steps = workSteps(run);
    // A cold snapshot retains step creation order, but may have discarded the
    // opening event. Bound its start using the next step as well as its result.
    const starts = steps.map((step) => (run.openings.get(step.step_id) ?? step).seq);
    for (let i = starts.length - 2; i >= 0; i--) starts[i] = Math.min(starts[i], starts[i + 1] - 1);
    let inside: string | undefined;
    let sqlThrough = 0;
    for (const [i, step] of steps.entries()) {
      if (isToolCall(step)) calls.add(step.tool_call_id ?? step.step_id);
      if (step.step_type === 'tool' || step.step_type === 'retrieval' || step.step_type === 'answer') {
        if (this.entersCleanroom(step)) {
          const destination = JSON.stringify([this.team.resolve(step).id, this.route(step)]);
          if (inside !== destination) result.entries++;
          inside = destination;
          sqlThrough = Math.max(sqlThrough, terminal.has(step.status) ? step.seq : Infinity);
        } else if (starts[i] > sqlThrough) inside = undefined;
      }
    }
    result.calls = calls.size;
    return result;
  }

  yield(): { passed: number; executed: number } {
    let passed = 0;
    let executed = 0;
    for (const run of this.runs.values()) {
      for (const step of workSteps(run)) {
        if (step.step_type !== 'verify') continue;
        if (step.status === 'succeeded') passed += 1;
        if (step.status === 'succeeded' || step.status === 'failed') executed += 1;
      }
    }
    return { passed, executed };
  }
}
