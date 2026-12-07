import assert from 'node:assert/strict';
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
