import type { Lot, Manifest, Snapshot, Status, StepEvent } from './types';

const terminal = new Set<Status>(['succeeded', 'failed', 'cancelled']);

interface Run {
  lastSeq: number;
  parallelTools: boolean;
  steps: Map<string, StepEvent>;
}

export class OfficeState {
  private routing: Pick<Manifest, 'tool_routing' | 'step_routing'>;
  private runs = new Map<string, Run>();
  private toolPatterns: { pattern: RegExp; zone: string }[];
  recent: StepEvent[] = [];

  constructor(routing: Pick<Manifest, 'tool_routing' | 'step_routing'>) {
    this.routing = routing;
    this.toolPatterns = Object.entries(routing.tool_routing)
      .filter(([pattern]) => pattern.includes('*'))
      .map(([pattern, zone]) => {
        const escaped = pattern.split('*')
          .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        return { pattern: new RegExp(`^${escaped.join('.*')}$`), zone };
      });
  }

  reset(snapshot: Snapshot) {
    this.runs.clear();
    for (const run of snapshot.runs) {
      const steps = new Map<string, StepEvent>();
      let lastSeq = 0;
      for (const event of run.steps) {
        steps.set(event.step_id, event);
        lastSeq = Math.max(lastSeq, event.seq);
      }
      this.runs.set(run.run_id, { lastSeq, steps, parallelTools: run.parallel_tools });
    }
    this.recent = snapshot.recent.slice(-16);
  }

  apply(event: StepEvent): boolean {
    const run: Run = this.runs.get(event.run_id) ?? { lastSeq: 0, parallelTools: false, steps: new Map() };
    if (event.seq <= run.lastSeq) return false;
    run.lastSeq = event.seq;
    run.steps.set(event.step_id, event);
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
    if (event.step_type === 'turn' && event.status === 'succeeded') return 'shipping';
    const toolName = event.tool_name;
    if (event.step_type === 'tool' && toolName) {
      if (Object.hasOwn(this.routing.tool_routing, toolName)) return this.routing.tool_routing[toolName];
      const match = this.toolPatterns.find(({ pattern }) => pattern.test(toolName));
      if (match) return match.zone;
    }
    return this.routing.step_routing[event.step_type] ?? 'receiving';
  }

  lots(): Lot[] {
    const lots: Lot[] = [];
    for (const [runId, run] of this.runs) {
      // Map insertion order is the order in which steps were introduced.
      const steps = [...run.steps.values()];
      const turn = steps.findLast((event) => event.step_type === 'turn');
      const closed = turn !== undefined && terminal.has(turn.status);
      const tools = steps.filter((event) => event.step_type === 'tool' && !terminal.has(event.status));
      const runningTool = tools.findLast((event) => event.status !== 'waiting') ?? tools.at(-1);
      const focus = closed ? turn : runningTool ??
        steps.findLast((event) => event.step_type !== 'turn') ?? turn;
      if (!focus) continue;
      lots.push({
        runId,
        agentId: focus.agent_id,
        zone: closed || !run.parallelTools ? this.route(focus) : this.routing.step_routing.tool ?? 'equip',
        status: focus.status,
        active: !closed,
        complete: closed && turn.status === 'succeeded',
      });
    }
    return lots;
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
