import assert from 'node:assert/strict';
import test from 'node:test';
import { showerPose, workClip, workstationPose, loungeClip, deskIdleClip, meetingClip, gaitStep, reactionClip, Seat } from '../src/character-motion.ts';

test('badge scan, rinse and the middle of the gown turn are distinct, reversible states', () => {
  for (const entering of [true, false]) {
    const sample = (phase, progress) => showerPose(phase, progress, entering);
    assert.deepEqual(sample('badge', 1), { clip: 'scan_badge', suit: !entering });
    assert.deepEqual(sample('shower', .9), { clip: 'air_shower_spin', suit: !entering });
    assert.deepEqual(sample('gown', .499), { clip: 'gown_up', suit: !entering });
    assert.deepEqual(sample('gown', .5), { clip: 'gown_up', suit: entering });
  }
});

test('work clips use actual tool kind, with deliberate reading, pointing and long waits', () => {
  assert.deepEqual(['sql','catalog','rag','glossary','structure','spc'].map(k => workClip(k, 'progress', 0)),
    ['typing_fast','read_screen','read_screen','mouse_click','think','typing']);
  assert.equal(workClip('structure','progress',3), 'point');
  assert.equal(workClip('sql','waiting',0), 'look_at_watch');
  assert.equal(workClip('sql','waiting',5), 'wait_tap_foot');
  assert.equal(workClip('sql','waiting',0,true), 'idle');
  assert.equal(workstationPose('look_at_watch', true), 'seated:look_at_watch');
  assert.equal(workstationPose('idle', true), 'sit_idle');
  assert.equal(workstationPose('typing_frustrated', false), 'think');
  assert.equal(workClip('sql','progress',18), 'wait_tap_foot');
});

test('review includes a presentation before responding to the actual verdict', () => {
  assert.equal(meetingClip(true, 1, '이상 없음', false), 'present');
  assert.equal(meetingClip(true, 3, '이상 확인', false), 'point_screen_explain');
  assert.equal(meetingClip(false, 5, '이상 확인', false, 1), 'applaud');
  assert.equal(meetingClip(true, 5, '이상 없음', false, 0), 'high_five');
  assert.equal(meetingClip(false, 5, '이상 확인', false, 2), 'celebrate_jump');
  assert.equal(meetingClip(false, 5, '이상 확인', true), 'cheer');
  assert.equal(meetingClip(false, 5, '데이터 이상', false), 'think');
  assert.equal(meetingClip(false, 5, undefined, false), 'talk_listen');
  assert.equal(loungeClip(6, 0, true), 'idle');
});

test('idle gestures are staggered per member and return to an appropriate rest pose', () => {
  const sample = (slot, reduced) => Array.from({length: 65}, (_, t) => loungeClip(t, slot, reduced));
  const first = sample(0, false);
  assert.deepEqual(sample(0, false), first);
  assert.notDeepEqual(sample(1, false), first);
  assert.deepEqual(new Set(sample(1, true)), new Set(['idle']));
  for (const clip of ['idle', 'coffee_drink', 'neck_stretch', 'yawn', 'sleepy_nod']) {
    assert.ok(first.includes(clip), clip);
  }
  const desk = Array.from({length: 65}, (_, t) => deskIdleClip(t, 1, false, false));
  for (const clip of ['sit_idle', 'seated:neck_stretch', 'seated:yawn', 'seated:sleepy_nod']) {
    assert.ok(desk.includes(clip), clip);
  }
  assert.equal(deskIdleClip(30, 0, true, false), 'sit_idle');
  assert.equal(deskIdleClip(0, 2, false, true), 'typing', 'an active assignment resets the idle clock');
});

test('tool failure, rejected retry and failed investigation remain distinct', () => {
  assert.equal(reactionClip({step_type:'tool', status:'failed'}), 'error_shock');
  assert.equal(reactionClip({step_type:'tool', status:'failed', label:'재시도 거절'}), 'shake_no');
  assert.equal(reactionClip({step_type:'turn', status:'failed'}), 'sad');
  assert.equal(reactionClip({step_type:'tool', status:'succeeded'}), undefined);
});

test('walking advances two planted-foot spans per authored cycle at the instance scale', () => {
  for (const [clip, cycle, extent] of [['walk',26/24,.123], ['walk_fast',22/24,.162]]) {
    assert.ok(Math.abs(gaitStep(clip,0,cycle,1.35) - 4*extent*1.35)<1e-8);
    assert.ok(Math.abs(gaitStep(clip,0,.1,1.35) + gaitStep(clip,.1,cycle,1.35) - 4*extent*1.35)<1e-8);
  }
});

test('sitting and standing finish before starting work or stepping away', () => {
  const seat = new Seat();
  assert.equal(seat.pose(true, 0, false), 'sit_down');
  assert.equal(seat.pose(true, 1.4, false), undefined);
  assert.equal(seat.pose(false, 1.5, false), 'stand_up');
  assert.equal(seat.pose(false, 2.7, false), undefined);
  assert.equal(seat.pose(true, 3, true), undefined);
});

test('the live passage changes rigs at half clip time even when queue speed changes, then retraces the aisle', async () => {
  const { Group } = await import('three');
  const { AnalystPassage } = await import('../src/analyst-passage.ts');
  const gate = { root: new Group(), update() {} };
  const actor = {
    object: new Group(), prop: null, clip: '', suited: false,
    setProp(prop) { this.prop = prop; }, setState(clip) { this.clip = clip; },
    setSuit(value) { this.suited = value; }, tick() {},
  };
  actor.object.position.x = -2;
  const passage = new AnalystPassage(gate, [[1,0,0],[1,0,-2],[3,0,-2]]);
  passage.place(actor, false, 'queryTool');
  let now = 0, goal = true;
  const tick = (dt, fast = false) => passage.update(actor, goal, fast, now += dt*1000, dt, false, 'typing_fast');
  const reach = (phase) => {
    for (let i = 0; i < 800 && passage.phase !== phase; i++) tick(.025);
    assert.equal(passage.phase, phase);
  };
  reach('gown');
  tick(.9);
  tick(.2, true);
  assert.equal(actor.suited, false, 'integrated clip time is 1.20s of 2.67s');
  tick(.16);
  assert.equal(actor.suited, true);
  reach('pickup'); tick(.1);
  assert.equal(actor.prop, 'foup');
  reach('carry'); tick(.1);
  assert.equal(actor.clip, 'carry_walk');
  reach('data'); tick(.1);
  assert.deepEqual(actor.object.position.toArray(), [3,0,-2]);
  assert.equal(actor.clip, 'sit_down');
  for (let i = 0; i < 15; i++) tick(.1);
  assert.equal(actor.clip, 'typing_fast');
  goal = false;
  reach('exit-badge'); reach('exit-shower'); reach('ungown');
  tick(1.2); assert.equal(actor.suited, true);
  tick(.16); assert.equal(actor.suited, false);
  reach('office');
  assert.deepEqual(actor.object.position.toArray(), [-2,0,0]);
});

test('a custom standing cleanroom monitor does not sit its operator in an invisible chair', async () => {
  const { Group } = await import('three');
  const { AnalystPassage } = await import('../src/analyst-passage.ts');
  const actor = { object: new Group(), setState(value) { this.clip = value; }, setSuit() {}, setProp() {}, tick() {} };
  const passage = new AnalystPassage({ root: new Group(), update() {} }, [[1,0,0]]);
  passage.place(actor, true, 'wallMonitor', [3,0,0]);
  passage.update(actor, true, false, 0, .016, true, 'typing_fast');
  assert.equal(actor.clip, 'think');
  assert.deepEqual(actor.object.position.toArray(), [3,0,0]);
});

test('a suited operator leaves a seat, carries a sample along the next leg and returns by the exit aisle', async () => {
  const { Group } = await import('three');
  const { AnalystPassage } = await import('../src/analyst-passage.ts');
  const gate = { root: new Group(), update() {} };
  const actor = { object: new Group(), setState(c) { this.clip = c; }, setProp(p) { this.prop = p; }, setSuit() {}, tick() {} };
  actor.object.position.x = -2;
  const passage = new AnalystPassage(gate, [[1,0,0],[3,0,0]]);
  let time = 0;
  const tick = (inside = true) => passage.update(actor, inside, true, time += 50, .05, false, 'point');
  passage.place(actor, true, 'queryTool');
  tick();
  passage.visit([[3,0,2],[1,0,2]], [[1,0,0],[1,0,2]], 'validation', 0, true);
  tick();
  assert.equal(actor.clip, 'stand_up');
  assert.deepEqual(actor.object.position.toArray(), [3,0,0]);
  for (let i = 0; i < 80 && actor.clip !== 'carry_walk'; i++) tick();
  assert.equal(actor.prop, 'foup');
  for (let i = 0; i < 130 && passage.phase !== 'data'; i++) tick();
  assert.equal(passage.phase, 'data');
  assert.deepEqual(actor.object.position.toArray(), [1,0,2]);
  for (let i = 0; i < 130 && passage.phase !== 'exit-badge'; i++) {
    tick(false);
    assert.equal(actor.object.position.x, 1);
  }
  assert.equal(passage.phase, 'exit-badge');
});
