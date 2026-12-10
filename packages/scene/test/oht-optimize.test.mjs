import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OhtFleet, ohtRoute } from '../dist/oht-fleet.js';

test('optimized fleet follows process order around one-way loops, including the return transfer', () => {
  const positions = [
    [0, 5.15, 0],
    [8, 5.15, 0],
    [8, 5.15, 8],
    [0, 5.15, 8],
  ];
  const network = {
    nodes: positions.map((position, i) => ({ position, port: 'abcd'[i] })),
    edges: [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
    ],
    directedEdges: [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
    ],
    polylines: [],
    links: [
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'd'],
    ],
    tours: [['a', 'c', 'b', 'd']],
  };
  assert.deepEqual(ohtRoute(network, 'b', 'a'), [positions[1], positions[2], positions[3], positions[0]]);
  const fleet = new OhtFleet(network);
  const visited = [];
  for (let i = 0; i < 3500; i++) {
    fleet.update(0.02, false);
    const port = fleet.poses[0]?.port;
    if (port && visited.at(-1) !== port) visited.push(port);
  }
  assert.deepEqual(visited.slice(0, 5), ['a', 'c', 'b', 'd', 'a']);
});
