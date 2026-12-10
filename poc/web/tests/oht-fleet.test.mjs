import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { planFabRails, railObstacles } from '../src/fab-rails.ts';
import { OhtFleet, ohtRoute } from '../src/oht-fleet.ts';

// Two close parallel tracks meet at the far end, with branches for four ports.
const network = {
  nodes: [
    { position: [0, 5, 0] }, { position: [8, 5, 0] },
    { position: [8, 5, 1] }, { position: [0, 5, 1] },
    { position: [0, 5, -4], port: 'grind' }, { position: [8, 5, -4], port: 'dice' },
    { position: [8, 5, 5], port: 'bond' }, { position: [0, 5, 5], port: 'test' },
  ],
  edges: [[0,1], [1,2], [2,3], [0,4], [1,5], [2,6], [3,7]],
  links: [['grind','dice'], ['dice','bond'], ['bond','test']],
  polylines: [],
};

function exercise(network, seconds) {
  const fleet = new OhtFleet(network);
  const visits = [[], []];
  const destinations = [];
  const hops = new Set();
  let previous = structuredClone(fleet.poses);
  for (let i = 0; i < seconds * 60; i++) {
    fleet.update(1 / 60, false);
    assert.equal(fleet.poses.length, 2);
    const [a, b] = fleet.poses;
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 2.2, 'physical vehicle clearance');
    for (const [j, p] of fleet.poses.entries()) {
      assert.ok(Number.isFinite(p.yaw));
      assert.ok(Math.hypot(p.x - previous[j].x, p.z - previous[j].z) < 0.2, 'continuous movement');
      assert.ok(p.hoist >= 0 && p.hoist <= 1);
      if (p.port) {
        const dock = network.nodes.find(n => n.port === p.port).position;
        assert.deepEqual([p.x, p.z], [dock[0], dock[2]]);
        if (!p.attached && p.hoist === 0 && p.port !== visits[j].at(-1)) {
          const from = visits[j].at(-1);
          if (from) {
            assert.equal(destinations[j], p.port, 'arrived at indicated destination');
            assert.ok(network.links.some(link => link.includes(from) && link.includes(p.port)), 'adjacent hop');
            hops.add([from, p.port].sort().join('/'));
          }
          visits[j].push(p.port);
        }
      } else {
        assert.equal(p.hoist, 0);
        assert.equal(p.attached, true);
        destinations[j] = p.carrierPort;
      }
    }
    previous = structuredClone(fleet.poses);
  }
  assert.ok(visits.every(list => list.length > 3));
  assert.deepEqual(hops, new Set(network.links.map(link => [...link].sort().join('/'))));
  return visits;
}

test('adjacent deliveries across shared and neighboring rails maintain passing clearance', () => {
  assert.deepEqual(new Set(exercise(network, 120).flat()), new Set(['grind', 'dice', 'bond', 'test']));
});

test('two vehicles share coverage on a single straight rail with no passing place', () => {
  const ports = ['a', 'b', 'c', 'd'];
  const line = {
    nodes: ports.map((port, i) => ({port, position: [i * 5, 5, 0]})),
    edges: [[0,1], [1,2], [2,3]], links: [['a','b'], ['b','c'], ['c','d']], polylines: [],
  };
  assert.deepEqual(new Set(exercise(line, 40).flat()), new Set(ports));
});

const shuttle = {
  nodes: [{position: [0,5,0], port: 'a'}, {position: [5,5,0], port: 'b'}],
  edges: [[0,1]], links: [['a','b']], polylines: [],
};

test('a shuttle releases the lot, retracts clear of the dock, and collects it again', () => {
  const fleet = new OhtFleet(shuttle);
  assert.equal(fleet.poses.length, 1);
  const phases = [];
  let unloading = false;
  let touched = false;
  for (let i = 0; i < 1200; i++) {
    fleet.update(1 / 120, false);
    const [p] = fleet.poses;
    if (p.port === 'b') {
      unloading = true;
      if (p.hoist === 1) touched = true;
      if (p.attached && p.hoist > 0 && p.hoist < 1) {
        phases.push(p.carrierPort === 'b' ? 'lower' : 'lift');
      } else if (!p.attached && p.hoist > 0 && p.hoist < 1) {
        phases.push(p.carrierPort === 'b' ? 'retract' : 'reach');
      } else if (!p.attached && p.hoist === 0) phases.push('clear');
    } else if (unloading) break;
  }
  assert.ok(touched, 'gripper reaches the carrier at its mount');
  assert.deepEqual(phases.filter((step, i) => step !== phases[i-1]), ['lower','retract','clear','reach','lift']);
});

test('large frame steps resolve the same lot and gripper as incremental steps', () => {
  const incremental = new OhtFleet(shuttle);
  const jumped = new OhtFleet(shuttle);
  for (const dt of [.375, .75, .875, 1.25, 2.5, 13.125, 120.75]) {
    for (let frame = 0; frame < dt * 128; frame++) incremental.update(1 / 128, false);
    jumped.update(dt, false);
    const [actual] = jumped.poses, [expected] = incremental.poses;
    for (const key of ['attached', 'port', 'carrierPort', 'yaw']) assert.equal(actual[key], expected[key]);
    for (const key of ['hoist', 'x', 'z']) assert.ok(Math.abs(actual[key] - expected[key]) < 1e-9);
  }
});

test('reduced motion parks both carriers with retracted hoists and permits resuming', () => {
  const fleet = new OhtFleet(network);
  fleet.update(.6, false);
  fleet.update(1, true);
  const parked = structuredClone(fleet.poses);
  fleet.update(120, true);
  assert.deepEqual(fleet.poses, parked);
  assert.ok(parked.every(p => p.hoist === 0));
  fleet.update(5, false);
  assert.notDeepEqual(fleet.poses, parked);
});

test('shipped vehicles serve every material port via adjacent hops and keep clear throughout a full cycle', () => {
  const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
  const terminal = manifest.stations.find(s => s.prop.type === 'queryTool');
  const { network, ports } = planFabRails(manifest.cleanroom, terminal, railObstacles(manifest));
  for (const visits of exercise(network, 300)) {
    assert.deepEqual(new Set(visits), new Set(ports.map(port => port.id)));
  }
});

test('delivery takes the shortest connected rail path and respects unreachable docks', () => {
  const graph = {
    nodes: [
      { position: [0, 5, 0], port: 'start' }, { position: [0, 5, 10] },
      { position: [3, 5, 0], port: 'end' }, { position: [1, 5, 0] },
      { position: [4, 5, 0], port: 'isolated' },
    ],
    edges: [[0, 1], [1, 2], [0, 3], [3, 2]],
    polylines: [],
  };
  assert.deepEqual(ohtRoute(graph, 'end', 'start'), [[3, 5, 0], [1, 5, 0], [0, 5, 0]]);
  assert.deepEqual(ohtRoute(graph, 'start', 'isolated'), []);
  assert.deepEqual(ohtRoute(graph, 'missing', 'start'), []);
});

test('tracks slightly wider than the required passing clearance support two vehicles', () => {
  const loop = {
    nodes: [
      { position: [0, 5, 0], port: 'a' }, { position: [8, 5, 0], port: 'b' },
      { position: [8, 5, 2.3], port: 'c' }, { position: [0, 5, 2.3], port: 'd' },
    ],
    edges: [[0,1], [1,2], [2,3], [3,0]],
    links: [['a','b'], ['b','c'], ['c','d']], polylines: [],
  };
  const fleet = new OhtFleet(loop, 2.2);
  assert.equal(fleet.poses.length, 2);
  for (let i = 0; i < 1200; i++) {
    fleet.update(1 / 60, false);
    const [a, b] = fleet.poses;
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 2.2);
  }
});
