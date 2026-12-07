import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { OfficeState } from '../src/state.ts';

const manifest = {
  tool_routing: { 'mcp:*': 'equip' },
  step_routing: { turn: 'receiving', retrieval: 'aoi', tool: 'equip', answer: 'mold', verify: 'test' },
};

function event(seq, step_id, step_type, status, tool_name = null) {
  return {
    schema_version: 1, event_id: String(seq), session_id: 's', run_id: 'r', seq,
    agent_id: 'agent', step_id, parent_step_id: null, step_type, status, tool_name,
    tool_call_id: null, label: null, occurred_at: '2025-01-01T00:00:00Z',
  };
}

test('parallel tools hold the lot at equipment until all tools finish', () => {
  const routing = { ...manifest, tool_routing: { 'mcp:*': 'aoi' } };
  const state = new OfficeState(routing);
  state.apply(event(1, 'turn', 'turn', 'started'));
  state.apply(event(2, 'tool-a', 'tool', 'running', 'mcp:a'));
  state.apply(event(3, 'tool-b', 'tool', 'waiting', 'mcp:b'));
  state.apply(event(4, 'answer', 'answer', 'running'));
  state.apply(event(5, 'tool-a', 'tool', 'succeeded'));
  assert.equal(state.lots()[0].zone, 'equip');
  assert.equal(state.lots()[0].status, 'waiting');
  state.apply(event(6, 'tool-b', 'tool', 'succeeded'));
  assert.equal(state.lots()[0].zone, 'mold');
  assert.equal(state.route(event(7, 'tool-c', 'tool', 'running', 'constructor')), 'equip');
  assert.equal(state.route(event(8, 'tool-d', 'tool', 'running', 'mcp:single')), 'aoi');
});

test('snapshots retain a parallel batch until the remaining tool ends', () => {
  const state = new OfficeState({ ...manifest, tool_routing: { 'mcp:*': 'aoi' } });
  const steps = [
    event(3, 'tool-a', 'tool', 'succeeded', 'mcp:a'),
    event(2, 'tool-b', 'tool', 'running', 'mcp:b'),
  ];
  state.reset({ runs: [{ run_id: 'r', agent_id: 'agent', parallel_tools: true, steps }], recent: [] });
  assert.equal(state.lots()[0].zone, 'equip');
});

test('snapshots and replay preserve yield and a shipped lot', () => {
  const state = new OfficeState(manifest);
  const steps = [
    event(1, 'bad', 'verify', 'failed'), event(2, 'good', 'verify', 'succeeded'),
    event(3, 'turn', 'turn', 'succeeded'),
  ];
  state.reset({ runs: [{ run_id: 'r', agent_id: 'agent', parallel_tools: false, steps }], recent: steps });
  state.apply(event(1, 'bad', 'verify', 'running'));
  assert.deepEqual(state.yield(), { passed: 1, executed: 2 });
  assert.equal(state.lots()[0].zone, 'shipping');
  assert.equal(state.lots()[0].complete, true);
});

const analysisManifest = {
  ...manifest,
  roles: {
    analyst: {
      step_routing: { turn: 'desk', tool: 'desk', thinking: 'whiteboard', handoff: 'whiteboard', answer: 'desk' },
      tool_routing: { 'mcp:fdc_*': 'data_wall', 'mcp:mes_*': 'desk' },
    },
  },
  zones: { wire_bond: {}, mold: {} },
};

function analyst(seq, step, type, status, details) {
  return { ...event(seq, step, type, status), role: 'analyst', ...details };
}

function engineer(seq, zone, step, type, status, details) {
  return {
    ...event(seq, step, type, status), role: 'engineer', run_id: `r-${zone}`,
    parent_run_id: 'r', target_zone: zone, agent_id: `eng-${zone}`, ...details,
  };
}

test('routes explicit analysts by tool and keeps child activity out of the office', () => {
  const state = new OfficeState(analysisManifest);
  assert.equal(state.route(event(1, 'fdc', 'tool', 'started', 'mcp:fdc_alarm_history')), 'equip');
  const fdc = analyst(1, 'fdc', 'tool', 'running', { tool_name: 'mcp:fdc_alarm_history' });
  state.apply(fdc);
  state.apply(analyst(2, 'mes', 'tool', 'waiting', { tool_name: 'mcp:mes_lot_history' }));
  assert.equal(state.lots()[0].zone, 'data_wall');
  state.apply(engineer(1, 'wire_bond', 'tool-a', 'tool', 'running', { tool_name: 'mcp:equipment_log' }));
  state.apply(engineer(2, 'wire_bond', 'tool-b', 'tool', 'started', { tool_name: 'mcp:recipe_diff' }));
  assert.equal(state.lots().length, 1);
  assert.equal(state.assignments('r').length, 2);
  assert.equal(state.recent.at(-1).run_id, 'r-wire_bond');
});

test('an omitted role defaults to analyst for a finding and preserves legacy routing otherwise', () => {
  const state = new OfficeState(analysisManifest);
  assert.equal(state.route(event(1, 'thought', 'thinking', 'succeeded')), 'receiving');
  const finding = { ...event(1, 'rank', 'thinking', 'succeeded'), summary: '1. MOLD 54%' };
  state.apply(finding);
  assert.equal(state.lots()[0].zone, 'whiteboard');
  assert.equal(state.finding('r').summary, '1. MOLD 54%');
});

test('legacy handoff and child reports survive snapshots without changing the lot or metrics', () => {
  const state = new OfficeState(analysisManifest);
  const finding = analyst(2, 'think', 'thinking', 'succeeded', { stage: 6, summary: 'WIRE BOND' });
  const steps = [
    analyst(1, 'turn', 'turn', 'started'), finding,
    analyst(3, 'assignment', 'tool', 'started', { tool_name: 'handoff_to_engineer', stage: 7 }),
    analyst(4, 'handoff', 'handoff', 'succeeded', { target_zone: 'wire_bond', stage: 7 }),
  ];
  const report = engineer(1, 'wire_bond', 'report', 'report', 'succeeded', {
    summary: '센서 편차', artifact: { kind: 'report', title: '과거 보고' }, stage: 8,
  });
  const untypedChild = { ...event(1, 'child-tool', 'tool', 'started'),
    run_id: 'untyped-child', parent_run_id: 'r', tool_kind: 'sql' };
  for (const update of [...steps, report, untypedChild]) state.apply(update);
  const check = () => {
    assert.equal(state.lots().length, 1);
    assert.equal(state.lots()[0].focus.step_id, 'think');
    assert.equal(state.finding('r').summary, 'WIRE BOND');
    assert.deepEqual(state.assignments('r'), []);
    assert.deepEqual(state.routeCard('r').map(({ visits }) => visits), [1, 0, 0, 0, 0, 1, 0]);
    assert.deepEqual(state.metrics('r'), { calls: 0, entries: 0 });
    assert.ok(state.evidence('r').includes(report));
    assert.ok(state.recent.includes(untypedChild));
  };
  check();
  state.reset({ runs: [
    { run_id: 'r', parallel_tools: false, steps },
    { run_id: 'r-wire_bond', parallel_tools: false, steps: [report] },
    { run_id: 'untyped-child', parallel_tools: false, parent_run_id: 'r', steps: [untypedChild] },
  ], recent: [...steps, report, untypedChild] });
  check();
});

const worldManifest = {
  ...manifest,
  step_routing: { turn: 'board', tool: 'glossary', retrieval: 'library', answer: 'board' },
  tool_routing: { 'catalog_api:legacy_*': 'catalog', 'explicit:desk': 'board' },
  legacy_tool_routing: { 'catalog_*': 'catalog' },
  tool_kind_routing: {
    glossary: 'glossary', catalog: 'catalog', sql: 'terminal',
    rag: 'library', structure: 'structure', handoff: 'board',
  },
  zones: { wire_bond: {}, mold: {} },
};

test('routes SQL to the data fab ahead of name overrides', () => {
  const state = new OfficeState(worldManifest);
  assert.equal(state.route({ ...event(1, 'sql', 'tool', 'started', 'arbitrary'), tool_kind: 'sql' }), 'terminal');
  assert.equal(state.route({ ...event(1, 'sql', 'tool', 'started', 'catalog_api'), tool_kind: 'sql' }), 'terminal');
  assert.equal(state.route(event(1, 'schema', 'tool', 'started', 'catalog_api')), 'catalog');
  assert.equal(state.route({ ...event(1, 'sql', 'tool', 'started', 'explicit:desk'), tool_kind: 'sql' }), 'terminal');
  assert.equal(state.route(event(1, 'catalog', 'tool', 'started', 'catalog_api:legacy_schema')), 'catalog');
  assert.equal(state.route(event(1, 'misc', 'tool', 'started', 'constructor')), 'glossary');
  state.apply({ ...event(1, 'catalog', 'tool', 'started'), tool_kind: 'catalog' });
  state.apply({ ...event(2, 'sql', 'tool', 'started'), tool_kind: 'sql' });
  assert.equal(state.lots()[0].zone, 'terminal');
});

test('infers route stamps, honors explicit stages, and counts distinct analyst airlock entries', () => {
  const state = new OfficeState(worldManifest);
  const steps = [
    analyst(1, 'turn', 'turn', 'started'),
    analyst(2, 'terms', 'tool', 'succeeded', { tool_kind: 'glossary' }),
    analyst(3, 'search', 'tool', 'succeeded', { tool_kind: 'catalog' }),
    analyst(4, 'schema', 'tool', 'succeeded', { tool_kind: 'catalog' }),
    analyst(5, 'first', 'tool', 'failed', { tool_kind: 'sql' }),
    analyst(6, 'recheck', 'tool', 'succeeded', { tool_kind: 'catalog' }),
    analyst(7, 'retry', 'tool', 'succeeded', { tool_kind: 'sql' }),
    analyst(8, 'next', 'tool', 'succeeded', { tool_kind: 'sql' }),
    analyst(9, 'context', 'tool', 'started', { tool_kind: 'rag', stage: 5 }),
  ];
  for (const next of steps) state.apply(next);
  assert.deepEqual(state.routeCard('r').map(({ stage, visits, current }) => [stage, visits, current]), [
    [1, 1, false], [2, 2, false], [3, 2, false], [4, 0, false],
    [5, 1, true], [6, 0, false], [7, 0, false],
  ]);
  assert.deepEqual(state.metrics('r'), { calls: 8, entries: 2 });
  state.apply(analyst(10, 'context', 'tool', 'succeeded'));
  assert.equal(state.lots()[0].zone, 'library');
  state.apply(analyst(11, 'report', 'answer', 'succeeded', {
    stage: 8, artifact: { kind: 'verdict', title: '데이터 이상' },
  }));
  state.apply(analyst(12, 'turn', 'turn', 'succeeded'));
  assert.equal(state.verdict('r').artifact.title, '데이터 이상');
  assert.equal(state.routeCard('r').at(-1).visits, 1);
  assert.equal(state.routeCard('r').at(-1).current, false);
});

test('snapshot reconstructs skipped stages and repeats before final turn', () => {
  const state = new OfficeState(worldManifest);
  state.reset({
    runs: [{
      run_id: 'r', parallel_tools: false, steps: [
        analyst(7, 'turn', 'turn', 'succeeded'),
        analyst(2, 'catalog-a', 'tool', 'succeeded', { tool_kind: 'catalog' }),
        analyst(3, 'sql-a', 'tool', 'failed', { tool_kind: 'sql' }),
        analyst(4, 'catalog-b', 'tool', 'succeeded', { tool_kind: 'catalog' }),
        analyst(5, 'sql-b', 'tool', 'succeeded', { tool_kind: 'sql' }),
        analyst(6, 'answer', 'answer', 'succeeded'),
      ],
    }], recent: [],
  });
  assert.deepEqual(state.routeCard('r').map(({ visits }) => visits), [1, 2, 2, 0, 0, 0, 1]);
  assert.equal(state.metrics('r').entries, 2);
});

test('the shipped floor maps old standalone tools and turns to existing areas', () => {
  const floor = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
  const state = new OfficeState(floor);
  assert.equal(state.route(event(1, 'legacy', 'tool', 'started', 'mcp:mes_query')), 'terminal');
  assert.ok(Object.hasOwn(floor.office.zones, state.route(event(1, 'fallback', 'tool', 'started', 'custom'))));
  assert.ok(Object.hasOwn(floor.office.zones, state.route(event(1, 'turn', 'turn', 'succeeded'))));
});

test('intermediate reasoning between consecutive queries leaves the analyst gowned', () => {
  const state = new OfficeState(worldManifest);
  state.apply(analyst(1, 'sql-a', 'tool', 'succeeded', { tool_kind: 'sql' }));
  state.apply(analyst(2, 'reasoning', 'thinking', 'started', { stage: 6 }));
  assert.equal(state.lots()[0].zone, 'terminal');
  assert.equal(state.routeCard('r')[5].current, true);
  state.apply(analyst(3, 'sql-b', 'tool', 'started', { tool_kind: 'sql' }));
  assert.equal(state.metrics('r').entries, 1);
  assert.equal(state.lots()[0].zone, 'terminal');
  state.apply(analyst(4, 'sql-b', 'tool', 'succeeded'));
  state.apply(analyst(5, 'docs', 'tool', 'started', { tool_kind: 'rag' }));
  assert.equal(state.lots()[0].zone, 'library');
});
