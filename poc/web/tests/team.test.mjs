import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { OfficeState } from '../src/state.ts';
import { agentOptionLabels, teamCardNames } from '../src/office-config.ts';
import { AssignmentQueue, memberRouter } from '../src/team.ts';

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));

test('team card labels resolve names by roster ID and allow duplicate display names', () => {
  const roster = { default_agent: 'office-analyst', agents: [
    { name: 'office-analyst', delegates_to: ['office-researcher', 'general'] },
    { name: 'office-researcher' }, { name: 'general' },
  ] };
  const config = { catalog: [], mapping: [], choices: {
    leader: { role: 'leader', activities: [], name: '지민' },
    'office-researcher': { role: 'senior', activities: [], name: '지민' },
    general: { role: 'senior', activities: [] },
  } };
  const { cards, members } = memberRouter(manifest, roster, config);
  const names = teamCardNames(cards, members);
  assert.deepEqual([...names], [['office-analyst', '지민'], ['office-researcher', '지민'], ['general', 'general']]);
  assert.deepEqual(agentOptionLabels([...names].map(([id, label]) => ({ id, label }))),
    ['지민 · office-analyst', '지민 · office-researcher', 'general']);
  assert.equal(members.find(member => member.id === 'senior').label, '선임 분석가');
});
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

const activityConfig = {
  catalog: [
    { id: 'check', label: '데이터 확인', station: 'validation', requires_cleanroom: true,
      motions: { working: 'point', success: 'cheer', error: 'error_shock' } },
    { id: 'lookup', label: '용어 찾기', station: 'glossary', requires_cleanroom: false,
      motions: { working: 'read_screen', success: 'cheer', error: 'error_shock' } },
  ],
  choices: { leader: { role: 'senior', activities: [] }, query: { role: 'junior', activities: ['check'] },
    explore: { role: 'junior', activities: [] } },
  mapping: [
    { match: 'plant.v2:look*', activity: 'check', label: '품질 확인', motions: { working: 'present' } },
    { match: 'plant.v2:*', activity: 'lookup' }, { match: 'read', activity: 'lookup' },
    { match: 'check_quality', activity: 'check' },
  ],
  unmapped: [], editable: true,
};

test('configured activity dispatch follows first matching tool rule and keeps caller speech with its agent', () => {
  const state = new OfficeState(manifest, undefined, activityConfig);
  const events = [
    oc(1, 'delegate', 'task', {subagent_type:'explore'}),
    oc(2, 'owned', 'plant_v2_lookup', {mcp_server:'plant.v2', parent_step_id:'delegate'}),
    oc(3, 'unowned', 'plant_v2_Lookup', {mcp_server:'plant.v2', parent_step_id:'delegate'}),
    oc(4, 'text', null, {step_type:'speech', parent_step_id:'delegate', speech:{kind:'say', text:'제가 말했어요.'}}),
    oc(5, 'builtin', 'read'), oc(6, 'other', 'plantXv2_lookup', {mcp_server:'plantXv2'}),
  ];
  for (const step of events) state.apply(step);
  const [delegate, owned, unowned, builtin, other] = state.assignments('r');
  assert.equal(owned.title, '품질 확인');
  assert.equal(owned.station.id, 'validation');
  assert.deepEqual(owned.motions, {working: 'present', success: 'cheer', error: 'error_shock'});
  assert.equal(owned.member.id, 'query');
  assert.equal(owned.member.character, 'junior');
  assert.equal(owned.member.suit, 'junior-suit');
  assert.notEqual(owned.member.id, delegate.member.id);
  assert.equal(owned.delegator.id, delegate.member.id);
  assert.equal(unowned.member.id, delegate.member.id);
  assert.equal(unowned.station.id, 'glossary');
  assert.equal(unowned.workSpot, undefined);
  assert.equal(unowned.delegator, undefined);
  assert.equal(state.team.resolve(events[3]).id, delegate.member.id);
  assert.equal(builtin.member.id, state.team.leader.id);
  assert.equal(builtin.member.character, 'senior');
  assert.equal(other.station.id, 'other');
});

test('a live agent can own or perform an unowned activity and select its own costume', () => {
  const state = new OfficeState(manifest, undefined, { ...activityConfig, choices: {
    leader: { role: 'senior', activities:['check'] }, 'plant operator': {role:'qa', activities:[]},
  }});
  state.apply(event(1,'call','rag','started',{agent_id:'plant operator',tool_name:'check_quality'}));
  state.apply(event(2,'read','rag','started',{agent_id:'plant operator',tool_name:'read'}));
  const [handoff, directly] = state.assignments('r');
  assert.equal(handoff.member.id, state.team.leader.id);
  assert.equal(handoff.member.suit, 'senior-suit');
  assert.equal(handoff.delegator.character, 'qa');
  assert.equal(directly.member.id, handoff.delegator.id);
  assert.equal(directly.member.character, 'qa');
  assert.equal(directly.motions.working, 'read_screen');
});

test('a mapped delegation tool keeps the child agent as the caller of its own subsequent work', () => {
  const state = new OfficeState(manifest, undefined, { ...activityConfig,
    mapping:[{match:'task',activity:'check'}, ...activityConfig.mapping] });
  const spawn = oc(1,'spawn','task',{subagent_type:'explore'});
  const read = oc(2,'read','read',{parent_step_id:'spawn'});
  for (const e of [spawn, read]) state.apply(e);
  const [delegation, childWork] = state.assignments('r');
  assert.equal(delegation.station.id, 'validation');
  assert.equal(delegation.member.id, 'query');
  assert.equal(childWork.member.character, 'junior');
  assert.notEqual(childWork.member.id, delegation.member.id);
  assert.equal(state.team.resolve({...oc(3,'say',null),step_type:'speech',parent_step_id:'spawn'}).id, childWork.member.id);
});

test('unconfigured live callers retain distinct identities on the same role, and the panel reflects discovered delegate roles', () => {
  const state = new OfficeState(manifest, undefined, {...activityConfig, choices:{}});
  const first = event(1,'first','rag','started',{agent_id:'inspector', tool_name:'read'});
  const second = {...first, run_id:'other',step_id:'second', agent_id:'root'};
  const delegate = oc(1,'delegate','task',{run_id:'third',subagent_type:'newly-seen'});
  for (const e of [first,second,delegate]) state.apply(e);
  const a = state.team.resolve(first);
  const b = state.team.resolve(second);
  assert.equal(a.character,'generic');
  assert.equal(b.character,'generic');
  assert.notEqual(a.id,b.id);
  assert.notEqual(a.id,state.team.leader.id);
  assert.equal(state.team.roleForAgent('inspector'),a.character);
  assert.equal(state.team.roleForAgent('newly-seen'),state.team.resolve(delegate).character);
});

test('default owners in the example preserve station and character on simulator and recorded MCP tools', async t => {
  const {fixture} = await import('../../../opencode/fixtures/plugin-harness.mjs');
  const capture = await fixture(t);
  const frames = readFileSync(new URL('../../../opencode/fixtures/v2.3.2-timeline.jsonl', import.meta.url), 'utf8');
  for (const frame of frames.trim().split('\n').map(JSON.parse)) await capture.replay(frame);
  const mapping = JSON.parse(readFileSync(new URL('../../../opencode/activity-map.example.json', import.meta.url))).rules;
  const choices = Object.fromEntries(manifest.team.members.map(member => [member.id, {
    role: member.id, activities: manifest.stations.filter(station => station.member === member.id).map(station => station.id),
  }]));
  const previous = new OfficeState(manifest);
  const configured = new OfficeState(manifest, undefined, {
    catalog: manifest.stations.map(station => ({ ...station, station: station.id })), mapping, choices,
  });
  const simulator = Object.entries({ glossary_lookup: 'glossary', catalog_search: 'catalog', catalog_table: 'catalog',
    clickhouse_query: 'sql', doc_search: 'rag', product_structure: 'structure' })
    .map(([name, kind], index) => event(index + 1, name, kind, 'started', { tool_name: name }));
  const events = [...simulator, ...capture.events.map((e, i) => ({ ...e, seq: i + 1 }))];
  for (const e of events) {
    previous.apply(e);
    configured.apply(e);
    if (e.step_type === 'tool') {
      assert.equal(configured.team.resolve(e).id, previous.team.resolve(e).id, e.tool_name);
      assert.equal(configured.team.stationFor(e)?.id, previous.team.stationFor(e)?.id, e.tool_name);
    }
  }
});

test('a roster agent named query has its own casting slot alongside the query engineer', () => {
  const roster = { default_agent: 'steward', agents: [{ name: 'steward' }, { name: 'query' }] };
  const state = new OfficeState(manifest, roster, {...activityConfig, choices: {
    leader: {role:'senior', activities:[]}, steward: {role:'steward', activities:[]},
    query: {role:'query', activities:['check']}, 'agent:query': {role:'qa', activities:[]},
  }});
  const spawn = oc(1,'delegation','subagent',{subagent_type:'query'});
  const child = oc(2,'lookup','plant_v2_lookup',{mcp_server:'plant.v2',parent_step_id:'delegation'});
  for (const e of [spawn,child]) state.apply(e);
  assert.equal(state.team.leader.character,'senior');
  assert.equal(state.team.resolve(spawn).character,'qa');
  assert.equal(state.team.resolve(child).character,'query');
  assert.equal(state.team.delegator(child).character,'qa');
});

test('a wardrobe role changes both outfits without allocating a desk or changing routing', () => {
  const defaults = memberRouter(manifest);
  const configured = memberRouter(manifest, undefined, {
    choices: { query: { role: 'process', activities: ['terminal'] } },
    catalog: [], mapping: [],
  });
  assert.equal(defaults.roles.get('process').label, '공정 엔지니어');
  assert.equal(defaults.roles.has('process-suit'), false);
  assert.equal(configured.memberById('process'), undefined);
  assert.equal(configured.members.length, defaults.members.length);
  const actor = configured.memberById('query');
  assert.deepEqual(actor.desk, defaults.memberById('query').desk);
  assert.deepEqual([actor.character, actor.suit, actor.label], ['process', 'process-suit', '공정 엔지니어']);
});
