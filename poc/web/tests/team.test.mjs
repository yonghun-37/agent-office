import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { OfficeState } from '../src/state.ts';
import { AssignmentQueue, memberRouter } from '../src/team.ts';

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
const event = (seq, step_id, tool_kind, status = 'started', fields = {}) => ({
  schema_version: 1, event_id: String(seq), session_id: 's', run_id: 'r', agent_id: 'agent',
  role: 'analyst', seq, step_id, step_type: 'tool', status, tool_kind,
  tool_name: null, tool_call_id: null, label: '조사 요청', occurred_at: '2026-12-07T12:00:00Z',
  ...fields,
});

test('tool routing supports explicit names, globs, kind, legacy names, and leader fallback', () => {
  const { leader, resolve } = memberRouter(manifest);
  assert.equal(resolve(event(1, 'sql', 'sql')).id, 'query');
  assert.equal(resolve(event(1, 'schema', 'glossary')).id, 'steward');
  assert.equal(resolve(event(1, 'legacy', null, 'started', { tool_name: 'mcp:mes_lookup' })).id, 'query');
  assert.equal(resolve(event(1, 'custom', 'catalog', 'started', { tool_name: 'doc_search' })).id, 'research');
  assert.equal(resolve(event(1, 'custom', 'sql', 'started', { tool_name: 'product_structure' })).id, 'structure');
  assert.equal(resolve(event(1, 'unknown', 'future')).id, leader.id);
});

test('parallel assignees play independently while the board follows current events immediately', () => {
  const state = new OfficeState(manifest);
  const queue = new AssignmentQueue();
  state.apply(event(1, 'docs', 'rag'));
  state.apply(event(2, 'bom', 'structure'));
  const tasks = () => state.assignments('r');
  queue.sync(tasks(), 0, false);
  assert.deepEqual(queue.frames(1250, false).map(({ task, phase }) => [task.member.id, phase]),
    [['research', 'work'], ['structure', 'work']]);
  assert.equal(tasks().filter(({ status }) => status === 'progress').length, 2);
  state.apply(event(3, 'docs', null, 'failed', { label: '조회 실패' }));
  queue.sync(tasks(), 1300, false);
  assert.equal(tasks()[0].status, 'failed');
  assert.equal(queue.frames(1550, false)[0].phase, 'work');
  assert.equal(queue.frames(1850, false)[0].phase, 'report');
  assert.equal(queue.frames(1850, false)[1].phase, 'work');
  assert.equal(tasks()[0].title, '조사 요청');
});

test('same-member backlog compresses completed assignments in FIFO order and drains', () => {
  const state = new OfficeState(manifest);
  const queue = new AssignmentQueue();
  for (let seq = 1; seq <= 4; seq++) {
    state.apply(event(seq, String(seq), 'catalog', 'succeeded'));
  }
  const tasks = state.assignments('r');
  queue.sync(tasks, 0, false);
  const seen = [];
  for (let time = 0; time <= 6000; time += 100) {
    const frame = queue.frames(time, false)[0];
    if (frame && seen.at(-1) !== frame.task.id) {
      if (seen.length < 2) assert.equal(frame.compressed, true);
      seen.push(frame.task.id);
    }
  }
  assert.deepEqual(seen, tasks.map(({ id }) => id));
  assert.deepEqual(queue.frames(7000, false), []);
});

test('snapshot and reduced-motion projection restore open work without replaying completed calls', () => {
  const state = new OfficeState(manifest);
  const steps = [event(1, 'old', 'rag', 'succeeded'), event(2, 'sql', 'sql', 'waiting')];
  state.reset({ runs: [{ run_id: 'r', agent_id: 'agent', parallel_tools: false, steps }], recent: [] });
  const queue = new AssignmentQueue();
  queue.sync(state.assignments('r'), 0, true);
  assert.deepEqual(queue.frames(0, true).map(({ task, phase }) => [task.zone, phase]), [['terminal', 'work']]);
  state.apply(event(3, 'sql', null, 'cancelled'));
  queue.sync(state.assignments('r'), 20, false);
  assert.equal(queue.frames(20, true)[0].phase, 'report');
});

test('handoff tool and transfer share one assignment until the engineer reports', () => {
  const state = new OfficeState(manifest);
  state.apply(event(1, 'tool', 'handoff', 'started', { target_zone: 'mold' }));
  const [first] = state.assignments('r');
  state.apply(event(2, 'handoff', 'handoff', 'succeeded', { step_type: 'handoff', target_zone: 'mold' }));
  state.apply(event(3, 'tool', 'handoff', 'succeeded', { target_zone: 'mold' }));
  assert.deepEqual(state.assignments('r').map(({ id, status }) => [id, status]), [[first.id, 'progress']]);
  state.apply(event(1, 'report', null, 'failed', {
    role: 'engineer', target_zone: 'mold', run_id: 'child', parent_run_id: 'r',
    step_type: 'report', summary: '정상 범위',
  }));
  const [task] = state.assignments('r');
  assert.equal(task.status, 'done');
  assert.equal(task.result.summary, '정상 범위');
});

test('transfer-first handoffs pair with later children and survive a final snapshot', () => {
  const state = new OfficeState(manifest);
  const handoff = (seq, id, status, fields) => event(seq, id, 'handoff', status, {
    target_zone: 'mold', occurred_at: `2026-12-07T12:00:0${seq}Z`, ...fields,
  });
  const opening = handoff(1, 'handoff', 'started', { step_type: 'handoff' });
  const tool = handoff(2, 'tool', 'started');
  const transfer = handoff(3, 'handoff', 'succeeded', { step_type: 'handoff' });
  const child = event(1, 'report', null, 'succeeded', {
    role: 'engineer', target_zone: 'mold', run_id: 'child', parent_run_id: 'r',
    step_type: 'report', summary: '편차 확인', occurred_at: '2026-12-07T12:00:04Z',
  });
  const end = handoff(5, 'tool', 'succeeded');
  for (const update of [opening, tool, transfer, child, end]) state.apply(update);
  assert.deepEqual(state.assignments('r').map(({ id, status, result }) => [id, status, result.summary]),
    [['handoff', 'done', '편차 확인']]);
  state.reset({ runs: [
    { run_id: 'r', agent_id: 'agent', parallel_tools: false, steps: [transfer, end] },
    { run_id: 'child', agent_id: 'agent', parallel_tools: false, steps: [child] },
  ], recent: [] });
  assert.equal(state.assignments('r')[0].status, 'done');
});

test('changing the displayed LOT restores history and animates only the matching new start', () => {
  const state = new OfficeState(manifest);
  state.apply(event(1, 'old', 'rag', 'succeeded'));
  state.apply(event(2, 'bom', 'structure'));
  state.apply(event(3, 'sql', 'sql'));
  const queue = new AssignmentQueue();
  queue.sync(state.assignments('r'), 0, true, 'bom');
  assert.deepEqual(queue.frames(0, false).map(({ task, phase }) => [task.id, phase]),
    [['bom', 'dispatch'], ['sql', 'work']]);
});

test('parent completion releases unfinished visual work without inventing a tool failure', () => {
  const state = new OfficeState(manifest);
  state.apply(event(1, 'a', 'catalog'));
  state.apply(event(2, 'handoff', 'handoff', 'succeeded', { step_type: 'handoff', target_zone: 'mold' }));
  state.apply(event(3, 'turn', null, 'succeeded', { step_type: 'turn' }));
  assert.deepEqual(state.assignments('r').map(({ status }) => status), ['cancelled', 'done']);
});
