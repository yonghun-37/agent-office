import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Group } from 'three';
import { OfficePaths } from '../src/office-motion.ts';
import { validateManifest } from '../src/manifest.ts';
import { mergeLayout } from '../src/editor/model.ts';
import { FabTours } from '../src/fab-tours.ts';
import { reltestEquipment } from '../src/props/catalog.ts';

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
const workplaces = [...manifest.cleanroom.instruments, ...manifest.cleanroom.equipment];

function lab(stations, config = manifest, suffix = '') {
  const gate = { root: new Group(), update() {} };
  gate.root.position.set(...manifest.airlock.position);
  const tours = new FabTours(config, new OfficePaths(config.office.navigation), gate);
  const actors = new Map();
  const tasks = stations.map(id => {
    const station = config.stations.find(s => s.spot === 'fab-' + id);
    const asset = { object: new Group(), getMotion() {}, setProp(prop) { this.prop = prop; }, setSuit(suit) { this.suit = suit; }, setState(clip) { this.clip = clip; }, tick() {} };
    asset.object.scale.setScalar(1.35);
    asset.object.position.set(...manifest.office.navigation.nodes['airlock-entry']);
    actors.set(station.member, { asset, member: {id: station.member}, walker: { at: () => true } });
    return { id: id + suffix, station, member: { id: station.member }, event: {run_id: 'lot-a', tool_kind: 'sql'}, status: 'progress' };
  });
  let time = 0;
  const tick = (reduced = false, compressed = false) => tours.tick(actors, time += 50, .05, reduced, compressed);
  const sync = () => tours.sync(tasks, false, false);
  sync();
  return { tours, actors, tasks, tick, sync, nodes: config.office.navigation.nodes };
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
  assert.ok(stops.get('terminal').has('terminal'));
  assert.ok(stops.get('terminal').size >= 2);
  assert.ok(stops.get('validation').has('validation'));
  tasks[0].status = 'done';
  tasks[1].status = 'failed';
  sync();
  const clips = new Set();
  for (let i = 0; i < 2000 && tours.visits.size; i++) {
    tick();
    for (const actor of actors.values()) clips.add(actor.asset.clip);
  }
  assert.ok(clips.has('cheer') || clips.has('seated:cheer'));
  assert.ok(clips.has('seated:error_shock') || clips.has('error_shock'));
  assert.equal(tours.visits.size, 0);
  for (const { asset } of actors.values()) {
    assert.equal(asset.suit, false);
    assert.deepEqual(asset.object.position.toArray(), manifest.office.navigation.nodes['airlock-entry']);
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
  const config = structuredClone(manifest);
  config.stations.find(s => s.id === 'terminal').fab_route = ['stocker','terminal'];
  const { tours, tasks, actors, tick } = lab(['terminal'], config);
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

test('a result received on the office approach finishes the booked tour', () => {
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
  assert.ok(stops.has('anomaly'));
  assert.ok(stops.size >= 2);
  assert.equal(tours.pending(tasks[0].id), false);
});

test('the configured main-instrument working motion plays on the assigned actor', () => {
  const { tasks, actors, tick, sync } = lab(['terminal']);
  tasks[0].caller = tasks[0].member;
  tasks[0].motions = {working:'point',success:'cheer',error:'error_shock'};
  sync();
  for (let i = 0; i < 120; i++) tick(true);
  assert.match(actors.get(tasks[0].member.id).asset.clip, /^(seated:)?point$/);
});

test('all instrument spurs are mutually reachable along fab graph edges', () => {
  const graph = manifest.office.navigation;
  const paths = new OfficePaths(graph);
  const spots = ['fab-entry', ...workplaces.map(item => item.spot)];
  for (const from of spots) for (const to of spots.filter(spot => spot !== from)) {
    const route = paths.route(from, to);
    assert.equal(route.at(-1), to);
    let previous = from;
    for (const node of route) {
      assert.ok(node.startsWith('fab-'));
      assert.ok(graph.edges.some(edge => edge.includes(previous) && edge.includes(node)));
      previous = node;
    }
  }
});

// Record actual arrivals and time at the machine, including calls already
// finished before the actor reaches the airlock.
function complete(lab, task, reduced = false, compressed = false) {
  task.status = 'done';
  lab.tours.sync([task], false, false);
  const stops = [];
  let previous;
  for (let i = 0; i < 3000 && lab.tours.pending(task.id); i++) {
    lab.tick(reduced, compressed);
    const visit = lab.tours.visits.get(task.member.id);
    if (visit?.passage.phase !== 'data' || visit.leaving) { previous = undefined; continue; }
    if (previous !== visit.stop.id) stops.push({id: visit.stop.id, frames: 0});
    previous = visit.stop.id;
    if (typeof visit.stop.spot === 'string') {
      const actor = lab.actors.get(task.member.id).asset;
      assert.deepEqual(actor.object.position.toArray(), lab.nodes[visit.stop.spot]);
    }
    stops.at(-1).frames++;
  }
  assert.ok(!lab.tours.pending(task.id), 'tour exited');
  assert.equal(new Set(stops.map(s => s.id)).size, stops.length);
  return stops;
}

test('quick SQL tours balance actual visits to all manifest instruments', t => {
  const env = lab(['terminal']);
  const counts = Object.fromEntries(workplaces.map(item => [item.id, 0]));
  const sizes = new Set(), starts = new Set();
  for (let i = 0; i < 128; i++) {
    const task = {...env.tasks[0], id: i ? 'sql-' + i : 'terminal'};
    const stops = complete(env, task);
    assert.ok(stops.some(s => s.id === 'terminal'));
    assert.ok(stops.every(s => s.frames * .05 >= 2));
    sizes.add(stops.length);
    starts.add(stops[0].id);
    for (const stop of stops) counts[stop.id]++;
  }
  t.diagnostic(JSON.stringify(counts));
  assert.deepEqual([...sizes].sort(), [2,3,4]);
  assert.ok(starts.size > 2 && starts.has('stocker'));
  const {terminal, ...optional} = counts;
  assert.equal(terminal, 128);
  assert.ok(Math.max(...Object.values(optional)) - Math.min(...Object.values(optional)) <= 1);
  assert.ok(Math.min(...Object.values(optional)) > 0);
});

test('same run and task replay the same stops, compressed and reduced tours stay short', () => {
  function replay(reduced, compressed) {
    const env = lab(['terminal']);
    return Array.from({length: 12}, (_, i) => complete(env,
      {...env.tasks[0], id: i ? 'call-' + i : 'terminal', event: {run_id: 'lot-a'}},
      reduced, compressed).map(s => s.id));
  }
  const normal = replay(false, false);
  assert.deepEqual(normal, replay(false, false));
  const compressed = replay(false, true);
  assert.ok(compressed.every(ids => ids.includes('terminal') && ids.length <= 2));
  assert.ok(compressed.some(ids => ids.length === 2));
  assert.ok(replay(true, false).every(ids => ids.length === 1 && ids[0] === 'terminal'));
});

test('station pools include the main stop and honor opt-outs and company order', () => {
  const config = structuredClone(manifest);
  const station = config.stations.find(s => s.id === 'terminal');
  station.fab_pool = ['histogram', 'sampler', 'pkg-wafer-mounter', 'pkg-die-bonder'];
  config.cleanroom.equipment.find(i => i.id === 'pkg-wafer-mounter').visitable = false;
  config.cleanroom.instruments.find(i => i.id === 'sampler').visitable = false;
  let env = lab(['terminal'], config);
  assert.deepEqual(complete(env, env.tasks[0]).map(s => s.id).sort(), ['histogram','pkg-die-bonder','terminal']);
  delete station.fab_pool;
  station.fab_route = ['stocker','terminal','histogram'];
  env = lab(['terminal'], config);
  assert.deepEqual(complete(env, env.tasks[0]).map(s => s.id), station.fab_route);
});

test('cancellation and recall abandon remaining stops and burst results do not queue more tours', () => {
  for (const cancel of [true, false]) {
    const {tours, tasks, tick} = lab(['terminal']);
    const task = tasks[0];
    for (let i = 0; i < 100 && !tours.visits.size; i++) tick();
    assert.equal(tours.visits.size, 1);
    for (let i = 0; i < 900 && ![...tours.visits.values()][0].worked; i++) tick();
    const backlog = Array.from({length: 40}, (_, i) => ({...task, id: 'burst-' + i, status: 'done'}));
    tours.sync([task, ...backlog], false, false);
    assert.ok(backlog.every(other => !tours.pending(other.id)));
    if (cancel) task.status = 'cancelled';
    tours.sync([task], false, !cancel);
    tick();
    assert.ok([...tours.visits.values()][0].leaving);
    for (let i = 0; i < 1000 && tours.visits.size; i++) tick();
    assert.equal(tours.visits.size, 0);
  }
});

test('a concurrent SQL worker skips occupied optional spurs and waits for the shared terminal', () => {
  const config = structuredClone(manifest);
  const station = config.stations.find(s => s.id === 'terminal');
  station.fab_route = ['stocker', 'terminal'];
  const env = lab(['terminal', 'validation'], config);
  env.tasks[1].station = station;
  env.tours.reset();
  env.sync();
  const seen = [new Set(), new Set()];
  let together = false;
  for (let i = 0; i < 2400; i++) {
    env.tick();
    const at = env.tasks.map(t => env.tours.visits.get(t.member.id));
    for (const [j, visit] of at.entries()) {
      if (visit?.passage.phase === 'data') seen[j].add(visit.stop.id);
    }
    if (at.every(v => v?.passage.phase === 'data')) {
      together = true;
      assert.notEqual(at[0].stop.id, at[1].stop.id);
      for (const task of env.tasks) task.status = 'done';
      env.sync();
    }
    if (together && !env.tours.visits.size) break;
  }
  assert.ok(together);
  assert.deepEqual([...seen[0]], ['stocker','terminal']);
  assert.deepEqual([...seen[1]], ['terminal']);
  assert.equal(env.tours.visits.size, 0);
});

test('restoring earlier results rebuilds the next task preference without replaying them', () => {
  const live = lab(['terminal']);
  const previous = Array.from({length: 6}, (_, i) =>
    ({...live.tasks[0], id: i ? 'prior-' + i : 'terminal'}));
  for (const task of previous) complete(live, task);
  const next = {...previous[0], id:'next', status:'progress'};
  const restored = lab(['terminal']);
  restored.tours.reset();
  restored.tours.sync([...previous, next], true, false);
  assert.ok(previous.every(task => !restored.tours.pending(task.id)));
  assert.deepEqual(complete(restored, {...next}), complete(live, next));
});

test('a quick cast call uses its working motion only on the main stop before reacting', () => {
  const config = structuredClone(manifest);
  config.stations.find(s => s.id === 'terminal').fab_route = ['sampler', 'terminal'];
  const {tasks, tours, actors, sync, tick} = lab(['terminal'], config);
  const task = tasks[0];
  task.caller = task.member;
  task.motions = {working:'nod_yes', success:'cheer', error:'error_shock'};
  task.status = 'done';
  sync();
  const clips = {sampler: new Set(), terminal: new Set()};
  for (let i = 0; i < 2000 && tours.pending(task.id); i++) {
    tick();
    const visit = tours.visits.get(task.member.id);
    if (visit?.passage.phase === 'data') clips[visit.stop.id].add(actors.get(task.member.id).asset.clip);
  }
  assert.ok(clips.sampler.has('carry_box'));
  assert.ok(!clips.sampler.has('nod_yes'));
  assert.ok(clips.terminal.has('nod_yes'));
  assert.ok(clips.terminal.has('seated:cheer'));
});

test('a new manifest instrument joins automatically, a display without a spot stays off the tour', () => {
  const config = structuredClone(manifest);
  const graph = config.office.navigation;
  const sampler = config.cleanroom.instruments.find(i => i.id === 'sampler');
  const extra = {...sampler, id:'pkg-sample', spot:'fab-pkg-sample'};
  config.cleanroom.instruments.push(extra, {...extra, id:'display', spot:undefined});
  graph.nodes[extra.spot] = [graph.nodes[sampler.spot][0] - 2, 0, graph.nodes[sampler.spot][2]];
  graph.edges.push(['fab-south-1', extra.spot]);
  for (const item of [...config.cleanroom.instruments, ...config.cleanroom.equipment]) {
    if (item !== extra && item.id !== 'terminal') item.visitable = false;
  }
  const schema = JSON.parse(readFileSync(new URL('../public/manifest.schema.json', import.meta.url)));
  const env = lab(['terminal'], validateManifest(config, schema));
  assert.deepEqual(complete(env, env.tasks[0]).map(s => s.id), ['pkg-sample', 'terminal']);
  config.stations.find(s => s.id === 'terminal').fab_pool = ['unknown'];
  assert.throws(() => validateManifest(config, schema), /fab_pool.*unknown/);
});

test('cancelling on an inter-instrument leg turns back before the next stop', () => {
  const {tours, tasks, tick, sync} = lab(['terminal']);
  const id = tasks[0].member.id;
  for (let i = 0; i < 900 && tours.visits.get(id)?.passage.phase !== 'data'; i++) tick();
  assert.equal(tours.visits.get(id).passage.phase, 'data');
  for (let i = 0; i < 180 && tours.visits.get(id).passage.phase === 'data'; i++) tick();
  tick();
  assert.ok(['carry', 'to-tool'].includes(tours.visits.get(id).passage.phase));
  tasks[0].status = 'cancelled';
  sync();
  tick();
  assert.ok(tours.visits.get(id).leaving);
  for (let i = 0; i < 1000 && tours.visits.size; i++) {
    assert.notEqual(tours.visits.get(id).passage.phase, 'data');
    tick();
  }
  assert.equal(tours.visits.size, 0);
});

test('real fab tours use gestures and hand props that match the instrument', () => {
  const observed = new Map();
  // Tours are seeded per task, so several tasks cover the whole instrument pool.
  for (const station of ['terminal', 'validation', 'anomaly', 'histogram']) for (let k = 0; k < 6; k++) {
    const { tours, tasks, actors, tick } = lab([station], manifest, k ? '-' + k : '');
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
    ['visualization', 'write_whiteboard'], ['pkg-back-grinder', 'operate_panel'],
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

test('an HBM activity pool visits a tagged tool under its placement ID', () => {
  const config = structuredClone(manifest);
  const machine = config.cleanroom.equipment[0];
  config.cleanroom.equipment = [machine];
  machine.id = 'etcher-bay-a';
  machine.prop.type = 'hbm-tsv-etcher';
  config.stations.find(s => s.id === 'terminal').fab_pool = ['tag:hbm'];
  const env = lab(['terminal'], config);
  assert.deepEqual(complete(env, env.tasks[0]).map(stop => stop.id), [machine.id, 'terminal']);
});

test('operators visit every test and reliability machine through the two activity pools', () => {
  assert.ok(manifest.cleanroom.bay_signs.some(sign => sign.label === '신뢰성·테스트'));
  for (const tag of ['tag:test', 'tag:reliability']) {
    const expected = Object.keys(reltestEquipment).filter(type => reltestEquipment[type].tag === tag);
    const config = structuredClone(manifest);
    config.stations.find(s => s.id === 'validation').fab_pool = [tag];
    const env = lab(['validation'], config);
    const seen = new Set();
    for (let i = 0; i < expected.length; i++) {
      const stops = complete(env, { ...env.tasks[0], id: i ? tag + i : 'validation' });
      assert.ok(stops.some(stop => stop.id === 'validation'));
      for (const { id } of stops) if (id !== 'validation') seen.add(id);
    }
    assert.deepEqual(seen, new Set(expected));
  }
});

test('moving an active station reuses its visit, suit, and completed work at the edited operator spot', () => {
  const { tours, tasks, actors, tick } = lab(['terminal']);
  tick(true);
  const actor = actors.get('query');
  const visit = tours.visits.get('query');
  assert.equal(visit.passage.phase, 'data');
  const revised = structuredClone(manifest);
  const point = revised.office.navigation.nodes['fab-terminal'];
  point[0] += 3;
  const gate = { root:new Group(), update() {} };
  tours.configure(revised,new OfficePaths(revised.office.navigation),gate);
  tours.rebind(tasks,actors,true);
  assert.equal(tours.visits.get('query'),visit);
  assert.equal(visit.worked,true);
  assert.equal(actor.asset.suit,true);
  assert.deepEqual(actor.asset.object.position.toArray(),point);
  tick(true);
  assert.deepEqual(actor.asset.object.position.toArray(),point);
});

test('rebinding a running activity to the office sends the operator back through the same gate', () => {
  const { tours, tasks, actors, tick } = lab(['terminal']);
  tick(true);
  const actor = actors.get('query');
  const visit = tours.visits.get('query');
  const task = { ...tasks[0], station: manifest.stations.find(s => s.id === 'library') };
  tours.rebind([task], actors);
  assert.equal(tours.visits.get('query'), visit);
  assert.equal(visit.leaving, true);
  assert.equal(actor.asset.suit, true);
  const phases = new Set();
  for (let i = 0; i < 1500 && tours.visits.has('query'); i++) {
    phases.add(visit.passage.phase);
    tick();
  }
  assert.ok(phases.has('exit-shower'));
  assert.equal(tours.visits.has('query'), false);
  assert.equal(actor.asset.suit, false);
});

test('an already queued tagged tour visits the added placement after its previous machine is removed', () => {
  const base = structuredClone(manifest);
  base.stations.find(s => s.id === 'terminal').fab_pool = ['tag:hbm'];
  for (const m of base.cleanroom.equipment) m.visitable = m.id === 'hbm-tc-bonder';
  const env = lab(['terminal'], base);
  const edited = mergeLayout(base, { version: 1, items: {
    'hbm-tc-bonder': null,
    'new-bonder': { type: 'hbm-tc-bonder', x: 10, z: 32, visitable: true },
  } });
  const paths = new OfficePaths(edited.office.navigation);
  env.nodes = paths.nodes;
  env.tours.configure(edited, paths, {root: new Group(), update() {}});
  env.tours.rebind(env.tasks, env.actors, true);
  assert.deepEqual(complete(env, env.tasks[0]).map(s => s.id), ['new-bonder', 'terminal']);
});

test('an ambient tour uses the shower and one machine, leaves real job queues empty and admits only once', () => {
  const { tours, actors, tick } = lab([]);
  const stop = manifest.cleanroom.equipment[0];
  const asset = { object: new Group(), getMotion() {}, setProp() {}, setSuit(s) { this.suit = s; }, setState() {}, tick() {} };
  asset.object.position.set(...manifest.office.navigation.nodes['airlock-entry']);
  actors.set('leader', { asset, member: {id: 'leader'}, walker: { at: () => true } });
  const request = { member: 'leader', spot: stop.spot, ticket: 'leader/2' };
  const phases = new Set();
  for (let i = 0; i < 3000; i++) {
    tours.tickAmbient(actors, request, new Set(), new Set(), i * 50, .05, false);
    tick();
    if (tours.ambient) phases.add(tours.ambient.passage.phase);
    assert.equal(tours.visits.size, 0);
    assert.equal(tours.admission, undefined);
  }
  for (const p of ['badge','shower','gown','data','return','exit-shower']) assert.ok(phases.has(p), p);
  assert.deepEqual(asset.object.position.toArray(), manifest.office.navigation.nodes['airlock-entry']);
  assert.equal(tours.ambient, undefined);
  assert.equal(asset.suit, false);
  for (const [busy, occupied] of [[new Set(['leader']), new Set()], [new Set(), new Set([stop.spot])]]) {
    tours.tickAmbient(actors, { ...request, ticket: 'new' }, new Set(), new Set(), 0, .05, false);
    assert.ok(tours.ambient);
    tours.tickAmbient(actors, undefined, busy, occupied, 50, .05, false);
    assert.equal(tours.ambient, undefined, 'real assignment reclaims the actor and the airlock on this frame');
    tours.reset();
  }
});
