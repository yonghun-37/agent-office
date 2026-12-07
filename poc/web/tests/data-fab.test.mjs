import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { clampCamera, fitCamera } from '../src/camera-math.ts';
import { tableFor } from '../src/data-tables.ts';
import { OfficeState } from '../src/state.ts';

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
const tables = ['anomaly_mart', 'fdc_alarm_daily', 'spc_measure'];

test('fits both projected dimensions at desktop and mobile widths and clamps camera movement', () => {
  for (const aspect of [1.2, 1.7, 0.55]) {
    const fit = fitCamera(aspect, 20, 10);
    assert.ok(fit.width > 40 && fit.height > 20);
    assert.deepEqual(clampCamera({ zoom: 0.1, x: 999, y: -999 }, fit), { zoom: 1, x: 0, y: 0 });
    const zoomed = clampCamera({ zoom: 20, x: 999, y: -999 }, fit);
    assert.equal(zoomed.zoom, 4);
    assert.ok(zoomed.x > 0 && zoomed.x < fit.width / 2);
    assert.ok(zoomed.y < 0 && zoomed.y > -fit.height / 2);
    assert.deepEqual(clampCamera(zoomed, fit), zoomed);
  }
});

test('identifies catalog tables in SQL and uses a known title or a generic carrier as fallback', () => {
  assert.equal(tableFor({ sql: 'SELECT * FROM `fab`.`SPC_MEASURE`', title: '조회' }, tables), 'spc_measure');
  assert.equal(tableFor({ sql: "SELECT 'FROM fab.anomaly_mart' /* FROM anomaly_mart */ FROM fab.fdc_alarm_daily", title: '조회' }, tables), 'fdc_alarm_daily');
  assert.equal(tableFor({ sql: 'SELECT 1', title: '조회: fab.fdc_alarm_daily' }, tables), 'fdc_alarm_daily');
  assert.equal(tableFor({ sql: 'SELECT * FROM unknown.spc_measure_backup', title: '조회' }, tables), undefined);
  assert.equal(tableFor({ sql: 'SELECT * FROM numbers(3)', title: '조회' }, tables), undefined);
  assert.equal(tableFor({ sql: 'SELECT * FROM "fab"."spc_measure" JOIN fab.anomaly_mart USING (day)', title: '조회' }, tables), 'spc_measure');
});

const event = (seq, run_id, step_id, fields) => ({
  seq, run_id, step_id, event_id: run_id + seq, agent_id: run_id, status: 'started',
  step_type: 'tool', occurred_at: '2026-12-07T10:00:00Z', ...fields,
});

test('uses process desks for handoff and sends scoped SQL with the same engineer to the data fab', () => {
  const state = new OfficeState(manifest);
  for (const process of ['die_attach', 'wire_bond', 'mold', 'final_test']) {
    const handoff = event(1, process, 'handoff', { step_type: 'handoff', target_zone: process });
    state.apply(handoff);
    const engineer = state.assignments(process)[0].member;
    assert.equal(engineer.target_zone, process);
    assert.ok(engineer.desk[0] < 0);
    const child = { role: 'engineer', parent_run_id: process, target_zone: process };
    state.apply(event(1, process + '-child', 'sql', { ...child, tool_kind: 'sql' }));
    state.apply(event(2, process + '-child', 'sql', { status: 'succeeded', artifact: { kind: 'sql', title: '조회' } }));
    const [task] = state.engineerQueries(process);
    assert.equal(task.member, engineer);
    assert.equal(task.zone, 'terminal');
    assert.equal(task.status, 'done');
    assert.equal(state.metrics(process).entries, 1);
  }
});

test('keeps the opening question through turn completion and snapshot restore', () => {
  const state = new OfficeState(manifest);
  const first = event(1, 'r', 'turn', { step_type: 'turn', label: '질문입니다' });
  const last = { ...first, seq: 2, status: 'succeeded', label: '답변 전달' };
  state.apply(first);
  state.apply(last);
  assert.equal(state.question('r'), first.label);
  state.reset({ runs: [{ run_id: 'r', agent_id: 'r', parallel_tools: false, steps: [last] }], recent: [first, last] });
  assert.equal(state.question('r'), first.label);
});

test('stocker holds reflect the latest catalog freshness for each LOT and table', () => {
  const state = new OfficeState(manifest);
  const sample = (seq, run, table, hours) => event(seq, run, 'schema-' + seq, {
    tool_kind: 'catalog', status: 'succeeded',
    artifact: { kind: 'catalog', title: 'fab.' + table, metrics: { freshness_hours: hours } },
  });
  state.apply(sample(1, 'r', 'fdc_trace_raw', 54));
  state.apply(sample(2, 'r', 'spc_measure', 1));
  state.apply(sample(1, 'other', 'fdc_alarm_daily', 53));
  assert.deepEqual([...state.staleTables('r')], ['fdc_trace_raw']);
  state.apply(sample(3, 'r', 'fdc_trace_raw', 2));
  assert.deepEqual([...state.staleTables('r')], []);
});

test('parallel scoped queries keep distinct identities when child runs reuse a step ID', () => {
  const state = new OfficeState(manifest);
  for (const zone of ['wire_bond', 'mold']) {
    state.apply(event(1, zone, 'sql', { role: 'engineer', parent_run_id: 'parent',
      target_zone: zone, tool_kind: 'sql' }));
  }
  const tasks = state.engineerQueries('parent');
  assert.equal(new Set(tasks.map((task) => task.id)).size, 2);
  assert.deepEqual(tasks.map((task) => task.member.target_zone), ['wire_bond', 'mold']);
  assert.equal(state.metrics('parent').entries, 2);
  state.apply(event(1, 'parent', 'turn', { step_type: 'turn', status: 'cancelled' }));
  assert.deepEqual(state.engineerQueries('parent').map((task) => task.status), ['cancelled', 'cancelled']);
});

test('reconnect keeps a known opening but a cold late join never mistakes the closing label for a question', () => {
  const state = new OfficeState(manifest);
  const opening = event(1, 'r', 'turn', { step_type: 'turn', label: '조사할 질문' });
  const closing = { ...opening, seq: 20, status: 'succeeded', label: '답변 전달' };
  const snapshot = { runs: [{ run_id: 'r', parallel_tools: false, steps: [closing] }], recent: [] };
  state.apply(opening);
  state.reset(snapshot);
  assert.equal(state.question('r'), opening.label);
  const late = new OfficeState(manifest);
  late.reset(snapshot);
  assert.equal(late.question('r'), undefined);
});

test('SQL still goes through data access control if the leader covers a vacant query desk', () => {
  const state = new OfficeState({ ...manifest, team: { members: manifest.team.members.filter((member) => member.id !== 'query') } });
  state.apply(event(1, 'r', 'query', { tool_kind: 'sql' }));
  const [task] = state.assignments('r');
  assert.equal(task.member.id, 'leader');
  assert.equal(task.zone, 'terminal');
});

test('overlapping SQL stays one entry when another desk starts work between the two queries', () => {
  const state = new OfficeState(manifest);
  const sql = (seq, id, status) => event(seq, 'r', id, { tool_kind: 'sql', status });
  const docs = (seq, id, status) => event(seq, 'r', id, { tool_kind: 'rag', status });
  for (const update of [sql(1, 'a', 'started'), docs(2, 'docs', 'started'), sql(3, 'b', 'started'),
    sql(4, 'a', 'succeeded'), sql(5, 'b', 'succeeded'), docs(6, 'docs', 'succeeded')]) state.apply(update);
  assert.equal(state.metrics('r').entries, 1);
  state.apply(docs(7, 'other', 'started'));
  state.apply(sql(8, 'c', 'started'));
  assert.equal(state.metrics('r').entries, 2);
  const restored = new OfficeState(manifest);
  const snapshot = { runs: [{ run_id: 'r', steps: [sql(4, 'a', 'succeeded'), docs(6, 'docs', 'succeeded'),
    sql(5, 'b', 'succeeded'), docs(7, 'other', 'started'), sql(8, 'c', 'started')] }],
    recent: [sql(1, 'a', 'started'), docs(2, 'docs', 'started'), sql(3, 'b', 'started')] };
  for (const recent of [[], snapshot.recent]) {
    restored.reset({ ...snapshot, recent });
    assert.equal(restored.metrics('r').entries, 2);
  }
});

test('displays the newest active parent and then the most recently finished parent', () => {
  const state = new OfficeState(manifest);
  const turn = (seq, run, status, seconds) => event(seq, run, 'turn', {
    step_type: 'turn', status, occurred_at: new Date(seconds * 1000).toISOString(),
  });
  const a = turn(1, 'a', 'started', 1);
  const b = turn(1, 'b', 'started', 2);
  const bEnd = turn(2, 'b', 'succeeded', 3);
  const aEnd = turn(2, 'a', 'succeeded', 4);
  assert.equal(state.displayLot(), undefined);
  for (const [update, expected] of [[a,'a'], [b,'b'], [bEnd,'a'], [aEnd,'a']]) {
    state.apply(update);
    assert.equal(state.displayLot().runId, expected);
  }
  state.reset({ runs: [{ run_id: 'a', steps: [aEnd] }, { run_id: 'b', steps: [bEnd] }], recent: [] });
  assert.equal(state.displayLot().runId, 'a');
});
