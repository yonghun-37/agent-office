import assert from 'node:assert/strict';
import test from 'node:test';
import { ambientPlaces, ambientSchedule } from '../src/ambient.ts';

const members = ['leader','research','steward','query','structure','engineer','auditor','operator']
  .map(id => ({ id, home: 'home-' + id }));
const types = ['binderBookcase','chartBoard','officeCopier','serverRack','waterPurifier',
  'pkg-die-bonder','hbm-cmp'];
const places = ambientPlaces(types.map(type => ({ id: type, type, spot: type })));
const sample = (s, busy = new Set(), occupied = new Set(), reduced = false, team = members) =>
  ambientSchedule(s, team, places, busy, occupied, reduced);

test('ambient desk work dominates each member’s schedule, with occasional visits and bounded breaks', () => {
  const counts = new Map(members.map(m => [m.id, { desk: 0, break: 0 }]));
  const seen = new Set(), poses = new Set(), fab = new Set();
  const duration = 3600;
  for (let t = 0; t < duration; t++) {
    const agenda = sample(t);
    assert.deepEqual(agenda, sample(t, new Set(), new Set(), false, [...members].reverse()));
    assert.ok([...agenda.values()].filter(a => a.kind === 'fab').length <= 1);
    for (const [id, a] of agenda) {
      seen.add(a.kind);
      if (a.kind === 'desk') { counts.get(id).desk++; poses.add(a.clip); }
      if (a.kind === 'break') counts.get(id).break++;
      if (a.kind === 'fab') fab.add(a.spot);
      if (a.kind === 'talk') {
        assert.equal(agenda.get(a.partner).clip, 'seated:talk_listen');
        assert.equal(agenda.get(a.partner).partner, id);
      }
    }
  }
  assert.deepEqual(seen, new Set(['desk','shelf','board','copier','talk','listen','rack','break','fab']));
  assert.deepEqual(poses, new Set(['typing','typing_fast','read_screen','mouse_click','seated:think','seated:take_notes','seated:phone_call']));
  assert.equal(fab.size, 2);
  for (const c of counts.values()) {
    assert.ok(c.desk / duration > .65);
    assert.ok(c.break / duration <= .1);
  }
});

test('live assignments immediately preempt the visitor or host, occupied places stay free, reduced motion only types', () => {
  const occupied = new Set(types);
  let pair, visit;
  for (let t = 0; t < 1800; t++) {
    const agenda = sample(t);
    for (const [id, a] of agenda) {
      if (a.kind === 'talk') pair = [t, id, a.partner];
      if (a.kind === 'shelf') visit = [t, id];
    }
    const reserved = sample(t, new Set(), occupied);
    for (const a of reserved.values()) assert.ok(!occupied.has(a.spot));
    for (const a of sample(t, new Set(), new Set(), true).values()) {
      assert.equal(a.kind, 'desk');
      assert.equal(a.clip, 'typing');
    }
  }
  assert.ok(pair && visit);
  assert.ok(!sample(visit[0], new Set([visit[1]])).has(visit[1]));
  for (const who of pair.slice(1)) {
    const agenda = sample(pair[0], new Set([who]));
    assert.ok(!agenda.has(who));
    assert.ok(![...agenda.values()].some(a => a.partner === who));
  }
});

test('a live task borrowing another member’s desk moves its owner to an available seat', () => {
  const extra = ambientPlaces([{id:'catalog',type:'catalogShelf',spot:'seat-catalog'}]);
  const occupied = new Set([members[0].home]);
  for (const reduced of [false, true]) {
    const plan = ambientSchedule(40, members, extra, new Set(), occupied, reduced);
    assert.deepEqual(plan.get(members[0].id), {kind:'yield', spot:'seat-catalog', clip:'typing', seated:true});
    for (const a of plan.values()) assert.ok(!occupied.has(a.spot));
  }
});
