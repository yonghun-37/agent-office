import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { OfficePaths, Walker, Meeting } from '../src/office-motion.ts';

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
const leader = 'leader';
const tasks = [
  { status: 'done', member: { id: 'query' } },
  { status: 'failed', member: { id: 'research' } },
  { status: 'cancelled', member: { id: 'steward' } },
];
const step = (step_type, status) => ({ run_id: 'r', step_type, status });

test('verify and answer gather the leader and reporting members, hold through verdict, then return', () => {
  for (const trigger of ['verify', 'answer']) {
    const meeting = new Meeting();
    meeting.observe(leader, tasks, step('thinking', 'started'));
    assert.equal(meeting.members.size, 0);
    meeting.observe(leader, tasks, step(trigger, 'started'));
    assert.deepEqual([...meeting.members], ['leader', 'query', 'research']);
    meeting.observe(leader, tasks, step('answer', 'succeeded'));
    meeting.tick(11000, false);
    meeting.tick(20000, true);
    assert.equal(meeting.members.size, 3);
    meeting.tick(31000, true);
    assert.equal(meeting.members.size, 0);
  }
});

test('an explicit decision-stage thinking event begins review before writing the answer', () => {
  const meeting = new Meeting();
  meeting.observe(leader, tasks, { ...step('thinking', 'started'), stage: 6 });
  assert.equal(meeting.members.size, 3);
});

test('cancelled review and renewed tool work release the room; closed snapshots do not replay it', () => {
  for (const event of [step('verify', 'failed'), step('turn', 'cancelled'), step('tool', 'started')]) {
    const meeting = new Meeting();
    meeting.observe(leader, tasks, step('verify', 'started'));
    meeting.observe(leader, tasks, event);
    assert.equal(meeting.members.size, 0);
    meeting.observe(leader, tasks, step('turn', 'succeeded'));
    assert.equal(meeting.members.size, 0);
  }
});

test('every office destination is connected and paths clear the walls and fixtures', () => {
  const { nodes, edges, obstacles } = manifest.office.navigation;
  const paths = new OfficePaths(manifest.office.navigation);
  for (const [a, b] of edges) {
    const [x,,z] = nodes[a], [u,,v] = nodes[b];
    assert.ok(x === u || z === v, `diagonal edge ${a} -> ${b}`);
    for (const { id, bounds: [left, top, right, bottom] } of obstacles) {
      const pad = 0.20;
      const overlaps = Math.max(x,u) > left-pad && Math.min(x,u) < right+pad &&
        Math.max(z,v) > top-pad && Math.min(z,v) < bottom+pad;
      assert.ok(!overlaps, `${a} -> ${b} clips ${id}`);
    }
  }
  for (const id of Object.keys(nodes)) {
    const route = paths.route('airlock-entry', id);
    assert.equal(route.at(-1) ?? 'airlock-entry', id);
  }
  for (const { id } of manifest.team.members) {
    for (const prefix of ['home', 'lounge', 'meeting']) assert.ok(nodes[prefix + '-' + id]);
  }
});

test('recalling a walker mid-edge follows graph corners; reduced motion places them directly', () => {
  const graph = { nodes: { a:[0,0,0], b:[0,0,4], c:[4,0,4], d:[-4,0,4] },
    edges:[['a','b'], ['b','c'], ['b','d']] };
  const walker = new Walker(new OfficePaths(graph), 'a');
  walker.advance('c', 2, false);
  assert.deepEqual(walker.position, [0,0,2]);
  walker.advance('d', 3, false);
  assert.deepEqual(walker.position, [-1,0,4]);
  walker.advance('a', 0, true);
  assert.deepEqual(walker.position, [0,0,0]);
});

test('fab access enters at the inner door and uses the aisle outside the query machine', () => {
  const fab = manifest.cleanroom;
  const [mx,,mz] = fab.query_tool.position;
  const [gx,,gz] = manifest.airlock.position;
  const path = [[gx,0,gz], ...fab.operator_path];
  assert.equal(path[1][2], gz);
  assert.ok(path[1][0] > gx);
  for (let i = 1; i < path.length; i++) {
    const [x,,z] = path[i-1], [u,,v] = path[i];
    assert.ok(x === u || z === v);
    // Query tool plinth is 4.4 x 3.18 m, offset from the model origin.
    assert.ok(Math.max(x,u) < mx-2.85-0.2 || Math.min(x,u) > mx+1.55+0.2 ||
      Math.min(z,v) > mz+1.49+0.2 || Math.max(z,v) < mz-1.69-0.2);
  }
});

test('an opencode report releases its meeting when the turn ends without a verdict', () => {
  const meeting = new Meeting();
  const report = (type, status) => ({ ...step(type, status), agent_id: 'opencode', stage: 7 });
  meeting.observe(leader, tasks, report('answer', 'started'));
  assert.equal(meeting.members.size, 3);
  meeting.observe(leader, tasks, report('answer', 'succeeded'));
  meeting.observe(leader, tasks, report('turn', 'succeeded'));
  assert.equal(meeting.members.size, 0);
});

test('a delegate reports within speaking distance without walking through the leader or blocking their seat', () => {
  const paths = new OfficePaths(manifest.office.navigation);
  assert.equal(typeof paths.reportingSpot, 'function');
  const destination = paths.reportingSpot('home-leader');
  const [x,,z] = paths.nodes[destination];
  const [lx,,lz] = paths.nodes['home-leader'];
  assert.ok(Math.hypot(x-lx,z-lz) > 0.8 && Math.hypot(x-lx,z-lz) < 2);
  const route = paths.route('entry-junction', destination);
  assert.ok(!route.includes('home-leader'));
  assert.equal(route.at(-1), destination);
});

test('fab walkways clear fixture footprints for a full-width walking character', () => {
  const { nodes, edges, obstacles } = manifest.office.navigation;
  const radius = 1.318 / 2;
  for (const [a, b] of edges.filter(edge => edge.every(id => id.startsWith('fab-')))) {
    const [x,,z] = nodes[a], [u,,v] = nodes[b];
    for (const { id, bounds: [l, t, r, s] } of obstacles.filter(o => o.id.startsWith('instrument-'))) {
      const dx = Math.max(l - Math.max(x, u), Math.min(x, u) - r, 0);
      const dz = Math.max(t - Math.max(z, v), Math.min(z, v) - s, 0);
      assert.ok(Math.hypot(dx, dz) >= radius, `${a} → ${b} approaches ${id} too closely`);
    }
  }
});

test('equipment banks leave passing aisles 2.5 walking widths wide', () => {
  const obstacles = manifest.office.navigation.obstacles;
  const bounds = id => obstacles.find(o => o.id === 'instrument-' + id).bounds;
  for (const bank of [['terminal', 'histogram', 'anomaly'], ['sampler', 'validation', 'timeseries', 'correlation']]) {
    for (let i = 1; i < bank.length; i++) {
      assert.ok(bounds(bank[i])[0] - bounds(bank[i-1])[2] >= 2.5 * 1.318, bank.join(', '));
    }
  }
});
