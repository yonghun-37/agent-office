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
    assert.ok(Math.max(40 / fit.width, 20 / fit.height) >= 0.95, 'the limiting dimension fills at least 95% of the frame');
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

test('the office holds the five data-team seats with room between desks', () => {
  const { office, team } = manifest;
  assert.equal(office.engineering, undefined);
  assert.deepEqual(team.members.map(({ id }) => id), ['leader', 'steward', 'query', 'research', 'structure']);
  const desks = team.members.map(({ id }) =>
    office.navigation.obstacles.find(obstacle => obstacle.id === 'desk-' + id).bounds);
  for (const [i, [left, north, right, south]] of desks.entries()) {
    for (const [otherLeft, otherNorth, otherRight, otherSouth] of desks.slice(i + 1)) {
      assert.ok(right < otherLeft || left > otherRight || south < otherNorth || north > otherSouth,
        'desk footprints must remain separate');
    }
  }
  const [northBench, southBench] = ['steward', 'research'].map(id =>
    office.navigation.obstacles.find(obstacle => obstacle.id === 'desk-' + id).bounds);
  const eastBench = office.navigation.obstacles.find(obstacle => obstacle.id === 'desk-query').bounds;
  // Authored walking skins span up to 1.318 m across swinging arms at scale 1.35.
  const passingWidth = 2.5 * 1.32;
  assert.ok(southBench[1] - northBench[3] >= passingWidth, 'front and rear desks leave a passing aisle');
  assert.ok(eastBench[0] - northBench[2] >= passingWidth, 'the parallel desks leave a passing aisle');
  const westChair = office.navigation.obstacles.find(item => item.id === 'home-steward-chair-back').bounds;
  const loungeWall = office.layout.walls.find(item => item.id === 'lounge-east-north').bounds;
  assert.ok(westChair[0] - loungeWall[2] >= passingWidth, 'the west through aisle clears chair backs');
  const jambs = ['meeting-east-north', 'meeting-east-south'].map(id =>
    office.layout.walls.find(wall => wall.id === id).bounds);
  assert.ok(jambs[1][1] - jambs[0][3] - .10 >= passingWidth, 'the meeting doorway clears passing staff');
  for (const member of team.members) {
    const key = 'home-' + member.id;
    const [x,, z] = office.navigation.nodes[key];
    const yaw = office.navigation.facing[key];
    const [dx,, dz] = member.desk;
    // Seat faces the keyboard, which is 0.38 m inside the desk centre toward its user.
    assert.ok(Math.abs((dx - x) * Math.sin(yaw) + (dz - z) * Math.cos(yaw) - .38 - .58) < .002);
    assert.ok(Math.abs((dx - x) * Math.cos(yaw) - (dz - z) * Math.sin(yaw)) < .002);
  }
  for (const { id } of team.members) {
    for (const seat of ['home-' + id, 'meeting-' + id]) {
      assert.equal(office.navigation.edges.filter(edge => edge.includes(seat)).length, 1,
        'an occupied chair cannot be a through route: ' + seat);
    }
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
