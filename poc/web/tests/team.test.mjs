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
  assert.equal(resolve(event(1, 'classified', 'catalog', 'started', { tool_name: 'doc_search' })).id, 'steward');
  assert.equal(resolve(event(1, 'custom', 'sql', 'started', { tool_name: 'product_structure' })).id, 'query');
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
  assert.deepEqual(state.assignments('r').map(({ status }) => status), ['cancelled']);
});

test('a quick tool result waits for the performer to reach the workstation before reporting', () => {
  const state = new OfficeState(manifest);
  const queue = new AssignmentQueue();
  state.apply(event(1, 'schema', 'catalog', 'succeeded'));
  queue.sync(state.assignments('r'), 0, false);
  assert.equal(queue.frames(5000, false, () => false)[0].phase, 'work');
  assert.equal(queue.frames(8000, false, task => task.id === 'schema')[0].phase, 'report');
  assert.equal(queue.frames(10000, false).length, 0);
});

test('review drains only the current station visit after a burst of completed tools', () => {
  const state = new OfficeState(manifest);
  const queue = new AssignmentQueue();
  for (let i = 1; i <= 3; i++) state.apply(event(i, String(i), 'glossary', 'succeeded'));
  queue.sync(state.assignments('r'), 0, false);
  queue.keepCurrent();
  assert.equal(queue.frames(2500, false, () => false)[0].queued, 0);
  assert.equal(queue.frames(5000, false)[0].phase, 'report');
  assert.deepEqual(queue.frames(8000, false), []);
});

const oc = (n, id, name, fields = {}) => event(n, id, null, 'started',
  { agent_id: 'opencode', tool_name: name, parent_step_id: 'turn', ...fields });

test('MCP server rules route the character, workstation and motions together', () => {
  const state = new OfficeState(manifest);
  state.apply(oc(1, 'lookup', 'company_catalog_lookup', { mcp_server: 'company_catalog', tool_kind: 'sql' }));
  const [task] = state.assignments('r');
  assert.equal(task.member.id, 'steward');
  assert.equal(task.station.id, 'catalog');
  assert.equal(task.motions.working, 'read_screen');
  assert.ok(task.motions.success && task.motions.error);
});

test('parallel and nested delegates keep their own tools and restore the same cast from terminal-only snapshots', () => {
  const state = new OfficeState(manifest);
  const calls = [
    oc(1, 'first', 'task', { subagent_type: 'explore' }),
    oc(2, 'second', 'task', { subagent_type: 'explore' }),
    oc(3, 'nested', 'task', { subagent_type: 'general', parent_step_id: 'first' }),
    oc(4, 'find', 'warehouse_query', { mcp_server: 'clickhouse', parent_step_id: 'second' }),
    oc(5, 'read', 'read', { parent_step_id: 'nested' }),
  ];
  for (const call of calls) state.apply(call);
  const ids = state.assignments('r').map(task => task.member.id);
  assert.equal(new Set(ids.slice(0, 3)).size, 3);
  assert.equal(ids[3], ids[1]);
  assert.equal(ids[4], ids[2]);
  assert.equal(state.team.delegator(calls[2]).id, ids[0]);
  const queue = new AssignmentQueue();
  queue.sync(state.assignments('r'), 0, false);
  assert.ok(queue.frames(2000, false).some(frame => frame.task.id === 'find'));
  const snapshot = new OfficeState(manifest);
  snapshot.reset({runs: [{run_id:'r', steps:calls.map((e, i) => ({...e, seq: 12-i, status:'succeeded'}))}], recent:[]});
  assert.deepEqual(snapshot.assignments('r').map(task => task.member.id), ids);
});

test('unmapped servers get stable distinct spares, followed by a shared tinted generic actor', () => {
  const state = new OfficeState(manifest);
  const calls = Array.from({length: 11}, (_, i) => oc(i+1, String(i), 'opaque', {mcp_server: 'vendor_' + i}));
  for (const call of calls) state.apply(call);
  state.apply({...calls[0], seq:12, step_id:'again'});
  const members = state.assignments('r').map(a => a.member);
  assert.notEqual(members[0].id, members[1].id);
  assert.equal(members[0].id, members.at(-1).id);
  assert.equal(members[9].id, 'generic');
  assert.equal(members[10].id, 'generic');
  assert.notEqual(members[9].color, members[10].color);
});

test('a delegate stays in the report phase while walking back and speaking to the delegator', () => {
  const state = new OfficeState(manifest);
  state.apply(oc(1, 'first', 'task', { subagent_type: 'explore', status: 'succeeded' }));
  const queue = new AssignmentQueue();
  queue.sync(state.assignments('r'), 0, false);
  const reporting = () => false;
  assert.equal(queue.frames(2000, false, () => true, reporting)[0].phase, 'report');
  assert.equal(queue.frames(7000, false, () => true, reporting)[0]?.phase, 'report');
  assert.equal(queue.frames(8000, false, () => true, () => true)[0].phase, 'report');
  assert.deepEqual(queue.frames(10000, false, () => true, () => true), []);
});

test('sequential tasks reuse the preferred member, including after reconnect', () => {
  const state = new OfficeState(manifest);
  const completed = [];
  for (let i = 0; i < 10; i++) {
    const started = oc(i*2+1, 'delegate-' + i, 'task', {first_seq:i*2+1, subagent_type:'explore'});
    state.apply(started);
    const done = {...started, status:'succeeded', seq:i*2+2};
    state.apply(done);
    completed.push(done);
  }
  const cold = new OfficeState(manifest);
  cold.reset({runs:[{run_id:'r',steps:completed}],recent:[]});
  for (const projection of [state, cold]) {
    assert.deepEqual([...new Set(projection.assignments('r').map(task => task.member.id))], ['junior']);
  }
});

test('a server keeps its person across LOTs, including interleaved LOT creation order on reconnect', () => {
  const state = new OfficeState(manifest);
  const make = (run_id, seq, first_index, server) => oc(seq, 'call-' + first_index, 'lookup', {run_id, first_index, first_seq:seq, mcp_server:server});
  const open = {...oc(1, 'turn', null, {run_id:'A', step_type:'turn'}), first_index:1};
  const first = make('B',1,2,'vendor_0');
  const second = make('A',2,3,'vendor_1');
  const third = make('A',3,4,'vendor_2');
  const next = make('C',1,5,'vendor_2');
  for (const e of [open,first,second,third,next]) state.apply(e);
  const cold = new OfficeState(manifest);
  cold.reset({runs:[{run_id:'A',steps:[open,second,third]}, {run_id:'B',steps:[first]}, {run_id:'C',steps:[next]}],recent:[]});
  for (const e of [first,second,third,next]) assert.equal(cold.team.resolve(e).id, state.team.resolve(e).id);
  assert.equal(state.team.resolve(third).id, state.team.resolve(next).id);
  assert.equal(new Set([first,second,third].map(e => state.team.resolve(e).id)).size,3);
});

test('parallel delegates reading files have separate standing places while their calls are active', () => {
  const state = new OfficeState(manifest);
  for (const e of [oc(1,'one','task',{subagent_type:'explore'}), oc(2,'two','task',{subagent_type:'explore'}),
    oc(3,'a','read',{parent_step_id:'one',tool_kind:'rag'}), oc(4,'b','read',{parent_step_id:'two',tool_kind:'rag'})]) state.apply(e);
  const [, , a,b] = state.assignments('r');
  assert.equal(a.workSpot, a.member.home);
  assert.equal(b.workSpot, b.member.home);
  assert.notEqual(a.workSpot, b.workSpot);
});

test('roster cards and live delegates share manifest characters and distinct spares', () => {
  const agent = (name, role = 'subagent') => ({
    name, role, model_alias: 'fast', model_id: 'local/example-1', tools: ['read', 'plant_catalog_*'], delegates_to: [],
  });
  const agents = ['a-extra', 'office-researcher', 'z-extra', 'another', 'overflow'].map(name => agent(name));
  const leader = { ...agent('office-analyst', 'leader'), delegates_to: ['office-researcher'] };
  const state = new OfficeState(manifest, { default_agent: leader.name, agents: [...agents, leader] });
  const cards = state.team.cards;
  assert.ok(cards, 'the team exposes cards from the configured roster');
  assert.deepEqual(cards.get('leader'), leader);
  assert.deepEqual(cards.get('junior'), agents[1]);
  assert.equal(new Set(cards.values()).size, 6);
  for (const [id, entry] of cards) {
    assert.ok(state.team.members.some(member => member.id === id));
    if (entry === leader) continue;
    assert.ok(!manifest.mcp_servers.some(server => server.member === id));
    const task = oc(1, entry.name, 'task', { subagent_type: entry.name, run_id: entry.name });
    state.apply(task);
    assert.equal(state.team.resolve(task).id, id);
  }
  const event = oc(1, 'unregistered', 'lookup', { mcp_server: 'new_vendor', run_id: 'other' });
  state.apply(event);
  assert.ok(!cards.has(state.team.resolve(event).id), 'unregistered servers cannot take an assigned agent');
});
