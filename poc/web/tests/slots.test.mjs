import assert from 'node:assert/strict';
import test from 'node:test';

import { WorkSpots, workSpotsFor } from '../src/slots.ts';

const lot = (runId, zone = 'equip') => ({ runId, zone });
const places = (spots, lots) => [...spots.assign(lots)];

test('uses each work spot once per zone and queues overflow in arrival order', () => {
  const spots = new WorkSpots(new Map([['equip', 2], ['aoi', 1]]));
  assert.deepEqual(places(spots, [lot('A'), lot('B'), lot('C'), lot('D'), lot('E', 'aoi')]), [
    ['A', 0], ['B', 1], ['C', 2], ['D', 3], ['E', 0],
  ]);
});

test('keeps occupied spots during reordered updates and promotes the oldest waiting lot', () => {
  const spots = new WorkSpots(new Map([['equip', 2], ['aoi', 1]]));
  spots.assign([lot('A'), lot('B'), lot('C'), lot('D')]);
  assert.deepEqual(places(spots, [lot('D'), lot('B'), lot('C'), lot('A')]), [
    ['D', 3], ['B', 1], ['C', 2], ['A', 0],
  ]);
  assert.deepEqual(places(spots, [lot('D'), lot('B'), lot('A', 'aoi'), lot('E'), lot('C')]), [
    ['D', 2], ['B', 1], ['A', 0], ['E', 3], ['C', 0],
  ]);
});

test('drops removed lots and serves a returning lot as a new arrival', () => {
  const spots = new WorkSpots(new Map([['equip', 1]]));
  spots.assign([lot('A'), lot('B')]);
  assert.deepEqual(places(spots, [lot('C'), lot('B'), lot('X', 'missing')]), [
    ['C', 1], ['B', 0],
  ]);
  assert.deepEqual(places(spots, [lot('A'), lot('C')]), [
    ['A', 1], ['C', 0],
  ]);
});

test('uses the zone override, then the shared layout, then four default spots', () => {
  const override = [[0, 3]];
  const shared = [[-1, 2], [1, 2]];
  assert.equal(workSpotsFor({ workSpots: override }, shared), override);
  assert.equal(workSpotsFor({ workSpots: [] }, shared), shared);
  assert.equal(workSpotsFor({}, []).length, 4);
});
