import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Line3, Vector3 } from 'three';
import { OfficePaths, Walker, Meeting } from '../src/office-motion.ts';
import { packagingLinks } from '../src/office-layout.ts';
import { pkgLabelFront } from '../src/pkg-equipment.ts';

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

test('every tour leg and the legacy pickup route clear the analysis and PKG machines', () => {
  const { nodes, edges, obstacles } = manifest.office.navigation;
  const radius = 1.318 / 2;
  const fab = manifest.cleanroom;
  const fixtures = [...fab.instruments.map(item => 'instrument-' + item.id),
    ...fab.equipment.map(item => item.id)];
  const bounds = fixtures.map(key => {
    const fixture = obstacles.find(item => item.id === key);
    assert.ok(fixture, 'missing footprint for ' + key);
    return fixture;
  });
  const paths = edges.filter(edge => edge.some(id => id.startsWith('fab-')))
    .map(([a,b]) => [nodes[a], nodes[b]]);
  const pickup = [manifest.airlock.position, ...fab.operator_path];
  for (let i = 1; i < pickup.length; i++) paths.push([pickup[i-1], pickup[i]]);
  for (const [[x,,z], [u,,v]] of paths) {
    assert.ok(x === u || z === v, 'every walking segment follows an aisle');
    for (const { id, bounds: [l, t, r, s] } of bounds) {
      const dx = Math.max(l - Math.max(x, u), Math.min(x, u) - r, 0);
      const dz = Math.max(t - Math.max(z, v), Math.min(z, v) - s, 0);
      assert.ok(Math.hypot(dx, dz) >= radius, `${x},${z} → ${u},${v} approaches ${id} too closely`);
    }
  }
  const workplaces = [...fab.instruments.map(item => item.spot), ...fab.equipment.map(item => 'fab-service-' + item.id)];
  for (const spot of workplaces) {
    assert.equal(edges.filter(edge => edge.includes(spot)).length, 1, 'working operator needs a dedicated spur at ' + spot);
    const [sx,,sz] = nodes[spot];
    for (const [a,b] of edges.filter(edge => edge.some(id => id.startsWith('fab-')) && !edge.includes(spot))) {
      const [ax,,az] = nodes[a], [bx,,bz] = nodes[b];
      const dx = Math.max(Math.min(ax,bx) - sx, sx - Math.max(ax,bx), 0);
      const dz = Math.max(Math.min(az,bz) - sz, sz - Math.max(az,bz), 0);
      assert.ok(Math.hypot(dx,dz) >= 2 * radius, `${a} → ${b} clips an operator working at ${spot}`);
    }
  }
});

test('the floor markings branch to leadframe trim/form and BGA ball attach after laser marking', () => {
  const links = [...packagingLinks(manifest.cleanroom.equipment)];
  const parent = new Map(links.map(([a,b]) => [b.prop.type, a.prop.type]));
  const ancestry = type => {
    const steps = [];
    while (type) {
      assert.ok(!steps.includes(type), 'process loop at ' + type);
      steps.unshift(type);
      type = parent.get(type);
    }
    return steps;
  };
  const common = ['pkg-back-grinder','pkg-wafer-mounter','pkg-dicing-saw','pkg-die-bonder','pkg-wire-bonder',
    'pkg-mold-press','pkg-laser-marker'];
  assert.deepEqual(ancestry('pkg-trim-form'), [...common, 'pkg-trim-form']);
  assert.deepEqual(ancestry('pkg-final-test-handler'), [...common, 'pkg-ball-attach', 'pkg-reflow-oven',
    'pkg-xray-aoi','pkg-final-test-handler']);
  for (const [from,to] of links) {
    const marking = new Line3(new Vector3(...from.position), new Vector3(...to.position));
    for (const cell of manifest.cleanroom.equipment.filter(other => other !== from && other !== to)) {
      const body = new Vector3(...cell.position);
      const label = body.clone().add(new Vector3(0,0,pkgLabelFront));
      const distance = point => marking.closestPointToPoint(point, true, new Vector3()).distanceTo(point);
      const bounds = manifest.office.navigation.obstacles.find(item => item.id === cell.id).bounds;
      const halfWidth = Math.max(body.x - bounds[0], bounds[2] - body.x);
      const halfDepth = Math.max(body.z - bounds[1], bounds[3] - body.z);
      assert.ok(distance(body) > Math.hypot(halfWidth, halfDepth), 'floor marking crosses ' + cell.id);
      assert.ok(distance(label) > 2, 'floor marking crosses the nameplate of ' + cell.id);
    }
  }
});

test('PKG cells fit the cleanroom and keep the FOUP transfer and dock clear', () => {
  const fab = manifest.cleanroom;
  const [west, north, east, south] = fab.bounds;
  const [qx,,qz] = fab.query_tool.position;
  const rail = fab.oht_path;
  assert.deepEqual(rail.at(-1), [qx, rail[0][1], qz + 1.2]);
  for (const slot of [...fab.stocker.slots.map(item => item.position), fab.stocker.generic_position]) {
    assert.ok(slot[0] >= rail[0][0] && slot[0] <= rail[1][0], 'every shelf bay is served by the OHT');
  }
  const fixtures = manifest.office.navigation.obstacles;
  const instruments = new Map(fab.instruments.map(({id}) => [id, fixtures.find(item => item.id === 'instrument-' + id)]));
  const occupied = [...instruments.values()];
  assert.deepEqual(new Set(fab.equipment.map(item => item.linked_instrument)), new Set(instruments.keys()),
    'every instrument visit activates a packaging cell');
  const {nodes} = manifest.office.navigation;
  for (const {id, position: [x,,z]} of fab.equipment) {
    const cell = fixtures.find(item => item.id === id);
    const [l,t,r,b] = cell.bounds;
    assert.ok(west < l && l < x && x < r && r < east && north < t && t < z && z < b && b < south, id);
    const [sx,,sz] = nodes['fab-service-' + id];
    assert.ok(l < sx && sx < r && sz - b >= .659 && sz - b <= 1, 'operator can reach the front of ' + id);
    assert.ok(z + pkgLabelFront < south - 1, id + ' label fits ahead of the tool');
    for (const other of occupied) {
      const [ol,ot,or,ob] = other.bounds;
      const gap = Math.hypot(Math.max(0, l-or, ol-r), Math.max(0, t-ob, ot-b));
      assert.ok(gap >= 2.5 * 1.318, id + ' needs a passing aisle beside ' + other.id);
    }
    occupied.push(cell);
    for (let i = 1; i < rail.length; i++) {
      const [ax,,az] = rail[i-1], [bx,,bz] = rail[i];
      // The traveling FOUP is 1.16 × 1.02 m including its base.
      assert.ok(Math.max(ax,bx) + .58 < l || Math.min(ax,bx) - .58 > r ||
        Math.max(az,bz) + .51 < t || Math.min(az,bz) - .51 > b, 'FOUP crosses ' + id);
    }
  }
});

test('equipment banks leave passing aisles 2.5 walking widths wide', () => {
  const obstacles = manifest.office.navigation.obstacles;
  const bounds = id => obstacles.find(o => o.id === 'instrument-' + id).bounds;
  for (const bank of [['terminal', 'histogram', 'anomaly'], ['validation', 'timeseries', 'correlation', 'sampler']]) {
    for (let i = 1; i < bank.length; i++) {
      assert.ok(bounds(bank[i])[0] - bounds(bank[i-1])[2] >= 2.5 * 1.318, bank.join(', '));
    }
  }
});
