import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import * as oht from '../dist/scene.js';
import { assertOffice } from '../dist/validate.js';

function line() {
  const office = JSON.parse(readFileSync(new URL('../data/office.json', import.meta.url)));
  const room = 'fab';
  const bay = 'line';
  const machine = (x, z, processFrom) => ({
    ...structuredClone(office.world.items['pkg-wafer-mounter']),
    room,
    bay,
    pose: [x, 0, z, 0],
    workSpots: [],
    processFrom,
  });
  office.world = {
    rooms: { fab: { kind: 'cleanroom', label: 'Fab', bounds: [0, 0, 40, 40], finish: 'tile' } },
    walls: {},
    bays: { line: { room, bounds: [1, 1, 39, 39], label: 'Line' } },
    items: {
      a: machine(8, 8),
      b: machine(26, 24, 'inspection'),
      c: machine(26, 8, 'b'),
      inspection: { ...machine(8, 24, 'a'), type: 'met-bump-aoi', tags: ['metrology'], oht: false },
    },
  };
  office.activities = { other: { zone: 'cleanroom', label: 'Other', verb: 'work', places: [] } };
  office.rules = [];
  return office;
}

test('preview routes consecutive process ports, preserves the source and regenerates the same rails on reload', () => {
  assert.equal(typeof oht.previewOhtOptimization, 'function');
  const office = line(),
    before = structuredClone(office);
  const preview = oht.previewOhtOptimization(office, 'line');
  assert.deepEqual(office, before);
  assert.deepEqual(preview.before.network, oht.deriveOht(office));
  assert.deepEqual(preview.after.metrics.unreachablePorts, []);
  assert.ok(preview.after.metrics.length <= preview.before.metrics.length + 1e-7);
  assert.ok(preview.after.metrics.crossings <= preview.before.metrics.crossings);
  assert.ok(preview.after.metrics.longestHop > 0);
  assert.deepEqual(preview.after.network.tours, [['a', 'b', 'c']]);
  assert.ok(!preview.after.network.nodes.some((n) => n.port === 'inspection'));
  const reloaded = JSON.parse(JSON.stringify(preview.office));
  assertOffice(reloaded);
  assert.deepEqual(oht.deriveOht(reloaded), preview.after.network);
  assert.deepEqual(oht.previewOhtOptimization(reloaded, 'line').after, preview.after);
});

test('a solid fab wall or a dock above the rail clearance identifies the isolated port', () => {
  assert.equal(typeof oht.previewOhtOptimization, 'function');
  const office = line();
  office.world.walls.split = { room: 'fab', kind: 'glass', from: [19, 0], to: [19, 40], openings: [] };
  const preview = oht.previewOhtOptimization(office);
  assert.deepEqual(preview.after.metrics.unreachablePorts, ['a']);
  assert.ok(preview.after.network.polylines.every(([p, q]) => (p[0] - 19) * (q[0] - 19) > 0));
  assert.throws(() => assertOffice(preview.office), /disconnected OHT/);
  office.world.walls.split.openings.push({ at: 20, width: 5, toRoom: 'fab' });
  assert.deepEqual(oht.previewOhtOptimization(office).after.metrics.unreachablePorts, []);
  office.world.items.c.pose[1] = oht.OHT_HEIGHT;
  assert.deepEqual(oht.previewOhtOptimization(office).after.metrics.unreachablePorts, ['c']);
});

test('legacy rails retain their original geometry across a saved wall and do not silently accept an invalid optimization', () => {
  const office = line();
  const baseline = oht.deriveOht(office);
  office.world.walls.split = { room: 'fab', kind: 'glass', from: [19, 0], to: [19, 40], openings: [] };
  assert.deepEqual(oht.deriveOht(office), baseline);
  assertOffice(office);
  const preview = oht.previewOhtOptimization(office);
  assert.deepEqual(preview.before.network, baseline);
  assert.equal(preview.applicable, false);
  assert.ok(preview.reason);
});

test('optimizing one bay preserves service order and bidirectional travel in a different fab', () => {
  const office = line();
  const other = line().world;
  office.world.rooms.remote = { ...other.rooms.fab, bounds: [50, 0, 90, 40] };
  office.world.bays.remote = { ...other.bays.line, room: 'remote', bounds: [51, 1, 89, 39] };
  for (const [id, item] of Object.entries(other.items)) {
    const copy = structuredClone(item);
    copy.bay = copy.room = 'remote';
    copy.pose[0] += 50;
    if (copy.processFrom) copy.processFrom += '-remote';
    office.world.items[id + '-remote'] = copy;
  }
  const preview = oht.previewOhtOptimization(office, 'line');
  assert.deepEqual(
    preview.after.network.tours.find((tour) => tour.some((id) => id.endsWith('-remote'))),
    ['a-remote', 'c-remote', 'b-remote', 'c-remote'],
  );
  for (const [a, b] of preview.after.network.edges.filter(
    ([a]) => preview.after.network.nodes[a].position[0] > 50,
  )) {
    assert.ok(preview.after.network.directedEdges.some(([from, to]) => from === a && to === b));
    assert.ok(preview.after.network.directedEdges.some(([from, to]) => from === b && to === a));
  }
});

test('process precedence breaks geometric ties between layouts of the same machines', () => {
  const office = line();
  office.world.items.d = { ...structuredClone(office.world.items.a), pose: [8, 0, 24, 0], processFrom: 'c' };
  delete office.world.items.inspection;
  for (const item of Object.values(office.world.items)) {
    delete item.footprint;
    if (item.pose[2] === 24) item.pose[2] = 26;
  }
  const preview = (order) => {
    for (const [index, id] of [...order].entries()) office.world.items[id].processFrom = order[index - 1];
    const result = oht.previewOhtOptimization(office);
    assert.ok(result.applicable);
    return result.after.network.polylines.map((line) => JSON.stringify(line)).sort();
  };
  assert.notDeepEqual(preview('acbd'), preview('adbc'));
});

test('reopening a saved optimization still compares against the original automatic network', () => {
  const office = line(),
    initial = oht.previewOhtOptimization(office);
  const reopened = oht.previewOhtOptimization(JSON.parse(JSON.stringify(initial.office)));
  assert.deepEqual(reopened.before, initial.before);
  assert.deepEqual(reopened.after, initial.after);
});

test('a long return uses intermediate serviced docks and preserves every forward production transfer', () => {
  const office = line(),
    items = office.world.items;
  delete items.inspection;
  for (const [i, id] of [...'abcd'].entries()) {
    items[id] = { ...structuredClone(items.a), pose: [5 + 8 * i, 0, 10, 0], processFrom: 'abcd'[i - 1] };
  }
  const preview = oht.previewOhtOptimization(office);
  assert.deepEqual(preview.after.network.tours[0].slice(0, 4), ['a', 'b', 'c', 'd']);
  assert.ok(preview.after.metrics.longestHop <= preview.before.metrics.longestHop + 1e-7);
});

test('singleton ports in separate fabs cannot form an applicable transfer', () => {
  const office = line();
  const first = office.world.items.a;
  office.world.rooms.remote = { ...office.world.rooms.fab, bounds: [50, 0, 90, 40] };
  office.world.items = {
    a: first,
    remote: { ...structuredClone(first), room: 'remote', pose: [60, 0, 12, 0] },
  };
  delete office.world.items.remote.bay;
  const preview = oht.previewOhtOptimization(office);
  assert.deepEqual(preview.after.network.tours, []);
  assert.equal(preview.applicable, false);
  assert.ok(preview.reason);
});

test('a selected bay cannot relocate the shared trunk beyond its boundary to avoid a remote wall', () => {
  const office = line(),
    base = office.world.items.a;
  office.world.rooms.fab.bounds = [0, 0, 80, 40];
  office.world.bays = {
    left: { room: 'fab', label: 'Left', bounds: [1, 1, 35, 39] },
    right: { room: 'fab', label: 'Right', bounds: [40, 1, 79, 39] },
  };
  const tool = (x, z, bay, processFrom) => ({
    ...structuredClone(base),
    bay,
    pose: [x, 0, z, 0],
    processFrom,
  });
  office.world.items = {
    a: tool(8, 8, 'left'),
    b: tool(15, 24, 'left', 'a'),
    c: tool(48, 8, 'right'),
    d: tool(68, 24, 'right', 'c'),
  };
  assert.equal(oht.previewOhtOptimization(office, 'left').applicable, true);
  office.world.walls.remote = { room: 'fab', kind: 'glass', from: [40, 10], to: [40, 11.5], openings: [] };
  const preview = oht.previewOhtOptimization(office, 'left');
  assert.deepEqual(preview.after.metrics.unreachablePorts, []);
  assert.equal(preview.applicable, false);
  assert.match(preview.reason, /구역 밖/);
});
