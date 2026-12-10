import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Group } from 'three';
import { OfficePaths } from '../src/office-motion.ts';
import { FabTours } from '../src/fab-tours.ts';

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
function lab(stations) {
  const gate = { root: new Group(), update() {} };
  gate.root.position.set(...manifest.airlock.position);
  const tours = new FabTours(manifest, new OfficePaths(manifest.office.navigation), gate);
  const actors = new Map();
  const tasks = stations.map(id => {
    const station = manifest.stations.find(s => s.spot === 'fab-' + id);
    const asset = { object: new Group(), setProp(prop) { this.prop = prop; }, setSuit(suit) { this.suit = suit; }, setState(clip) { this.clip = clip; }, tick() {} };
    asset.object.scale.setScalar(1.35);
    asset.object.position.set(...manifest.office.navigation.nodes['airlock-entry']);
    actors.set(station.member, { asset, walker: { at: () => true } });
    return { id, station, member: { id: station.member }, event: {}, status: 'progress' };
  });
  let time = 0;
  const tick = (reduced = false, compressed = false) => tours.tick(actors, time += 50, .05, reduced, compressed);
  const sync = () => tours.sync(tasks, false, false);
  sync();
  return { tours, actors, tasks, tick, sync };
}

test('two assigned workers share the shower and clear the aisles while visiting distinct instruments', () => {
  const { tours, actors, tasks, tick, sync } = lab(['terminal', 'validation']);
  const stops = new Map(tasks.map(t => [t.id, new Set()]));
  let together = false;
  for (let i = 0; i < 2800; i++) {
    tick();
    const visits = [...tours.visits.values()];
    const atWork = visits.filter(v => v.passage.phase === 'data');
    for (const v of atWork) stops.get(v.job.task.id).add(v.stop.id);
    if (atWork.length === 2) {
      together = true;
      assert.notEqual(atWork[0].stop.id, atWork[1].stop.id);
    }
    if (visits.length === 2) {
      const [a,b] = visits.map(v => actors.get(v.job.task.member.id).asset.object.position);
      assert.ok(a.distanceTo(b) >= 1.318, 'visiting workers overlap at ' + [a.toArray(),b.toArray()]);
    }
  }
  assert.ok(together);
  assert.deepEqual([...stops.get('terminal')], ['stocker','terminal','histogram','visualization']);
  assert.ok(stops.get('validation').has('validation'));
  tasks[0].status = 'done';
  tasks[1].status = 'failed';
  sync();
  const clips = new Set();
  for (let i = 0; i < 2000 && tours.visits.size; i++) {
    tick();
    for (const actor of actors.values()) clips.add(actor.asset.clip);
  }
  assert.ok(clips.has('cheer'));
  assert.ok(clips.has('seated:error_shock') || clips.has('error_shock'));
  assert.equal(tours.visits.size, 0);
  for (const { asset } of actors.values()) {
    assert.equal(asset.suit, false);
    assert.deepEqual(asset.object.position.toArray(), manifest.office.navigation.nodes['airlock-entry']);
  }
});

test('reduced motion goes straight to the assigned main instruments; fast results skip optional stops', () => {
  for (const reduced of [true, false]) {
    const { tours, tasks, tick, sync } = lab(['terminal','validation']);
    for (const task of tasks) task.status = 'done';
    sync();
    const visited = new Set();
    for (let i = 0; i < 2400; i++) {
      tick(reduced, true);
      for (const v of tours.visits.values()) {
        if (reduced) assert.equal(v.passage.phase, 'data');
        if (v.passage.phase === 'data') visited.add(v.stop.id);
      }
    }
    assert.deepEqual([...visited], ['terminal','validation']);
    assert.equal(tours.visits.size, 0);
  }
});

test('a second operator keeps their door appointment while a colleague moves between instruments', () => {
  const { tours, actors, tasks, tick } = lab(['terminal','validation']);
  const second = tasks[1].member.id;
  const waiting = actors.get(second);
  waiting.walker.at = () => false;
  let called = false;
  for (let i = 0; i < 1500; i++) {
    tick();
    if (tours.admission === second) called = true;
    if (called) assert.equal(tours.admission, second, 'a dispatched operator should keep approaching the gate');
  }
  assert.ok(called);
});

test('enabling reduced motion midway through a stocker visit moves to the configured main instrument', () => {
  const { tours, tasks, actors, tick } = lab(['terminal']);
  const id = tasks[0].member.id;
  for (let i = 0; i < 700; i++) {
    tick();
    if (tours.visits.get(id)?.passage.phase === 'data') break;
  }
  assert.equal(tours.visits.get(id).stop.id, 'stocker');
  tick(true);
  assert.equal(tours.visits.get(id).stop.id, 'terminal');
  assert.deepEqual(actors.get(id).asset.object.position.toArray(), manifest.office.navigation.nodes['fab-terminal']);
});

test('a result received on the office approach shortens the booked tour to its main instrument', () => {
  const { tours, tasks, actors, tick, sync } = lab(['anomaly']);
  const id = tasks[0].member.id;
  actors.get(id).walker.at = () => false;
  tick();
  assert.equal(tours.admission, id);
  tasks[0].status = 'done';
  sync();
  actors.get(id).walker.at = () => true;
  const stops = new Set();
  for (let i = 0; i < 1600; i++) {
    tick();
    const v = tours.visits.get(id);
    if (v?.passage.phase === 'data') stops.add(v.stop.id);
  }
  assert.deepEqual([...stops], ['anomaly']);
});

test('the configured main-instrument working motion plays on the assigned actor', () => {
  const { tasks, actors, tick, sync } = lab(['terminal']);
  tasks[0].caller = tasks[0].member;
  tasks[0].motions = {working:'point',success:'cheer',error:'error_shock'};
  sync();
  for (let i = 0; i < 120; i++) tick(true);
  assert.match(actors.get(tasks[0].member.id).asset.clip, /^(seated:)?point$/);
});

test('real fab tours use gestures and hand props that match the instrument', () => {
  const observed = new Map();
  for (const station of ['terminal', 'validation', 'anomaly', 'histogram']) {
    const { tours, tasks, actors, tick } = lab([station]);
    const id = tasks[0].member.id;
    for (let i = 0; i < 2200; i++) {
      tick();
      const visit = tours.visits.get(id);
      if (visit?.passage.phase !== 'data') continue;
      const asset = actors.get(id).asset;
      const clips = observed.get(visit.stop.id) ?? new Set();
      observed.set(visit.stop.id, clips.add(asset.clip));
      if (asset.clip === 'clipboard_check') assert.equal(asset.prop, 'clipboard');
    }
  }
  for (const [station, clip] of [
    ['terminal', 'typing_frustrated'], ['validation', 'clipboard_check'],
    ['anomaly', 'inspect_crouch'], ['timeseries', 'operate_panel'],
    ['visualization', 'write_whiteboard'], ['visualization', 'point_screen_explain'],
  ]) assert.ok(observed.get(station)?.has(clip), station + ' should play ' + clip);
});

test('a waiting operator checks the time and reduced motion settles into a rest pose', () => {
  const { tasks, actors, tick, sync } = lab(['validation']);
  tasks[0].status = 'waiting';
  sync();
  const actor = actors.get(tasks[0].member.id).asset;
  const observed = new Set();
  for (let i = 0; i < 1500; i++) {
    tick();
    observed.add(actor.clip);
  }
  assert.ok(observed.has('look_at_watch'));
  tick(true);
  assert.equal(actor.clip, 'idle');
  assert.equal(actor.prop, null);
});
