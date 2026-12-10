import assert from 'node:assert/strict';
import test from 'node:test';
import { dragBounds } from '../src/editor/rooms.ts';

test('room handles snap only the axes a user moves and a click preserves authored coordinates', () => {
  const room = [-31.354, -13.732, -18.68, -2.25];
  assert.deepEqual(dragBounds(room, [0, 1], 0.07, -0.04), room);
  assert.deepEqual(dragBounds(room, [0], -2, -3), [-33.5, -13.732, -18.68, -2.25]);
  assert.deepEqual(dragBounds(room, [0, 1], -2, -3), [-33.5, -16.5, -18.68, -2.25]);
});

test('an office outside corner snaps floor dimensions and preserves the east connector and depth midpoint', () => {
  const office = [-31.65, -13.95, 0, 15.13];
  assert.deepEqual(dragBounds(office, [0, 1], -2, -1, 'office'), [-33.5, -14.91, 0, 16.09]);
  assert.deepEqual(dragBounds(office, [2, 3], 20, 1, 'office'), [-31.65, -14.91, 0, 16.09]);
});

test('a fab west handle leaves the fixed connector in place and a width edit preserves both depth edges', () => {
  const fab = [2.2, -13.95, 48.54, 15.13];
  assert.deepEqual(dragBounds(fab, [0], 2, 0, 'cleanroom'), fab);
  assert.deepEqual(dragBounds(fab, [2], 2, 0, 'cleanroom'), [2.2, -13.95, 50.7, 15.13]);
});
