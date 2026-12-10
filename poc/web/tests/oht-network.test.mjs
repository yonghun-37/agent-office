import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildOhtNetwork, OHT_HEIGHT } from '../src/oht-network.ts';
import { processPorts } from '../src/oht-ports.ts';

const room = [0, 0, 20, 14];
const port = (id, x, z, ax = x, az = z + 2) =>
  ({ id, position: [x, 2, z], approach: [ax, 0, az] });
const pad = (id, west, north, east, south) => ({ id, bounds: [west, north, east, south] });

function reachablePorts(graph, from) {
  const first = graph.nodes.findIndex(n => n.port === from);
  assert.notEqual(first, -1);
  const found = new Set([first]);
  for (const node of found) {
    for (const [a, b] of graph.edges) {
      if (node === a) found.add(b);
      if (node === b) found.add(a);
    }
  }
  return [...found].map(i => graph.nodes[i].port).filter(Boolean).sort();
}

function neighborPairs(graph) {
  return graph.links.map(pair => [...pair].sort().join('-')).sort();
}

function checkRails(graph, ports, obstacles, bounds = room) {
  for (const port of ports) {
    assert.deepEqual(graph.nodes.find(n => n.port === port.id)?.position,
      [port.position[0], OHT_HEIGHT, port.position[2]]);
  }
  for (const [a, b] of graph.edges) {
    const from = graph.nodes[a], to = graph.nodes[b];
    const [x, y, z] = from.position, [xx, yy, zz] = to.position;
    assert.equal(y, OHT_HEIGHT);
    assert.equal(yy, OHT_HEIGHT);
    assert.ok((x === xx) !== (z === zz), 'each edge has exactly one motion axis');
    for (const [px,,pz] of [from.position, to.position]) {
      assert.ok(px >= bounds[0] + .8 && px <= bounds[2] - .8 && pz >= bounds[1] + .8 && pz <= bounds[3] - .8);
    }
    for (const { id, bounds: [west, north, east, south] } of obstacles) {
      if (from.port === id || to.port === id) continue;
      assert.ok(Math.max(x, xx) <= west - .8 || Math.min(x, xx) >= east + .8 ||
        Math.max(z, zz) <= north - .8 || Math.min(z, zz) >= south + .8, 'rail intersects ' + id);
    }
  }
}

test('three docks in a row share one continuous render span with a short branch to each dock', () => {
  const ports = [port('left', 3, 4), port('middle', 9, 4), port('right', 16, 4)];
  const obstacles = ports.map(({ id, position: [x,,z] }) => pad(id, x-1, z-1, x+1, z+1));
  const graph = buildOhtNetwork(ports, room, obstacles);
  checkRails(graph, ports, obstacles);
  assert.deepEqual(reachablePorts(graph, 'left'), ['left', 'middle', 'right']);
  assert.deepEqual(neighborPairs(graph), ['left-middle', 'middle-right']);
  assert.ok(graph.polylines.some(([a, b]) => Math.abs(b[0] - a[0]) === 13 && a[2] === 6 && b[2] === 6));
  assert.equal(graph.polylines.length, 4);
  assert.deepEqual(buildOhtNetwork([...ports].reverse(), room, [...obstacles].reverse()), graph);
});

test('minimum spanning links use aisle distance and change when a dock moves', () => {
  const ports = [port('A', 7, 2, 7, 2), port('B', 11, 2, 11, 2), port('C', 9, 12, 9, 12)];
  const obstacles = [pad('partition', 8, 0, 10, 10)];
  const graph = buildOhtNetwork(ports, room, obstacles);
  checkRails(graph, ports, obstacles);
  assert.deepEqual(neighborPairs(graph), ['A-C', 'B-C']);
  assert.deepEqual(reachablePorts(graph, 'A'), ['A', 'B', 'C']);

  const moved = [ports[0], port('B', 3, 2, 3, 2), ports[2]];
  const rebuilt = buildOhtNetwork(moved, room, obstacles);
  checkRails(rebuilt, moved, obstacles);
  assert.deepEqual(neighborPairs(rebuilt), ['A-B', 'A-C']);
  assert.deepEqual(reachablePorts(rebuilt, 'A'), ['A', 'B', 'C']);
});

test('equal-length choices form the same spanning tree for reordered ports', () => {
  const ports = [port('A', 4, 3), port('B', 10, 3), port('C', 4, 9), port('D', 10, 9)];
  const graph = buildOhtNetwork(ports, room, []);
  const pairs = neighborPairs(graph);
  assert.equal(pairs.length, 3);
  assert.ok(pairs.every(pair => ['A-B', 'A-C', 'B-D', 'C-D'].includes(pair)));
  assert.deepEqual(reachablePorts(graph, 'A'), ['A', 'B', 'C', 'D']);
  assert.deepEqual(buildOhtNetwork([...ports].reverse(), room, []), graph);
});

test('a wall attached to the north boundary forces the rail around its south end', () => {
  const ports = [port('A', 3, 3), port('B', 16, 3)];
  const obstacles = [pad('partition', 8, -1, 10, 9)];
  const graph = buildOhtNetwork(ports, room, obstacles);
  checkRails(graph, ports, obstacles);
  assert.deepEqual(reachablePorts(graph, 'A'), ['A', 'B']);
  assert.ok(graph.nodes.some(n => n.position[2] > 9));
  const moved = [ports[0], port('B', 4, 8)];
  const rerouted = buildOhtNetwork(moved, room, obstacles);
  checkRails(rerouted, moved, obstacles);
  assert.deepEqual(reachablePorts(rerouted, 'A'), ['A', 'B']);
  assert.ok(rerouted.nodes.every(n => n.position[0] < 8));
});

test('a rotated dock keeps rectilinear access and a wall sealing the room separates components', () => {
  const ports = [port('A', 3, 3, 4.5, 4.5), port('B', 6, 6), port('C', 16, 4)];
  const obstacles = [pad('wall', 8, 0, 10, 14), pad('neighbor', 4, 2, 5, 3.5)];
  const graph = buildOhtNetwork(ports, room, obstacles);
  checkRails(graph, ports, obstacles);
  assert.deepEqual(reachablePorts(graph, 'A'), ['A', 'B']);
  assert.deepEqual(reachablePorts(graph, 'C'), ['C']);
  assert.deepEqual(neighborPairs(graph), ['A-B']);
});

test('a foreign obstacle blocking a dock approach never gains a rail through it', () => {
  const ports = [port('A', 3, 3), port('B', 14, 6)];
  const obstacles = [pad('service cabinet', 2, 3.4, 4, 3.9)];
  const graph = buildOhtNetwork(ports, room, obstacles);
  checkRails(graph, ports, obstacles);
  assert.deepEqual(reachablePorts(graph, 'A'), ['A']);
  assert.deepEqual(graph.links, []);
});

test('a doorway too narrow for the trolley keeps both sides disconnected', () => {
  const ports = [port('A', 3, 3), port('B', 15, 3)];
  const obstacles = [pad('north wall', 8, 0, 10, 6), pad('south wall', 8, 7.5, 10, 14)];
  const graph = buildOhtNetwork(ports, room, obstacles);
  checkRails(graph, ports, obstacles);
  assert.deepEqual(reachablePorts(graph, 'A'), ['A']);
  assert.deepEqual(reachablePorts(graph, 'B'), ['B']);
});


test('the shipped cleanroom connects every process dock with trolley clearance', () => {
  const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
  const ports = processPorts(manifest.cleanroom), bounds = manifest.cleanroom.bounds;
  const obstacles = manifest.office.navigation.obstacles;
  const graph = buildOhtNetwork(ports, bounds, obstacles);
  checkRails(graph, ports, obstacles, bounds);
  const ids = ports.map(port => port.id).sort();
  assert.deepEqual(reachablePorts(graph, 'instrument-stocker'), ids);
  const linked = new Set(['instrument-stocker']);
  for (const port of linked) {
    for (const [a, b] of graph.links) {
      if (a === port) linked.add(b);
      if (b === port) linked.add(a);
    }
  }
  assert.deepEqual([...linked].sort(), ids);
  assert.equal(graph.links.length, ids.length - 1);
});
