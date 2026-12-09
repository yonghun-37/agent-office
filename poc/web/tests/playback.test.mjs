import assert from 'node:assert/strict';
import test from 'node:test';
import { PlaybackDirector } from '../src/playback.ts';

const delta = (seq, ms = 0, extra = {}) => ({
  event: { seq, step_type: 'thinking', status: 'running', run_id: 'A', occurred_at: new Date(ms).toISOString(), ...extra },
  replay: false,
});

function setup(reduced = false) {
  const played = [];
  const director = new PlaybackDirector(d => played.push(d), e => e.tool_name === 'company-query', () => reduced);
  function advance(until, from = 0) {
    for (let t = from; t <= until; t += 10) director.advance(t);
  }
  return { director, played, advance };
}

test('collapsed tool events remain running on screen, with extra time for a routed cleanroom station', () => {
  for (const [tool, minimum] of [['office-tool', 5000], ['company-query', 18000]]) {
    const { director, played, advance } = setup();
    director.push(delta(1, 0, { step_type: 'tool', tool_name: tool, status: 'started' }), 0);
    director.push(delta(2), 5);
    assert.equal(played.length, 1);
    advance(minimum);
    assert.equal(played.length, 1);
    advance(25000, minimum);
    assert.equal(played.length, 2);
    assert.equal(director.pending, 0);
  }
});

test('buffered events preserve a real gap and cap an implausibly long gap', () => {
  const { director, played } = setup();
  for (const [i, ms] of [0, 3500, 120000].entries()) director.push(delta(i + 1, ms), i);
  director.advance(3499);
  assert.equal(played.length, 1);
  director.advance(3500);
  assert.equal(played.length, 2);
  director.advance(9499);
  assert.equal(played.length, 2);
  director.advance(9500);
  assert.equal(played.length, 3);
});

test('1–3 s live arrivals including query completion render immediately', () => {
  const { director, played } = setup();
  for (const [i, ms] of [0, 1000, 3500].entries()) {
    director.push(delta(i + 1, ms, { step_type: 'tool', tool_name: 'company-query',
      status: ['started', 'running', 'succeeded'][i] }), ms);
    assert.equal(played.length, i + 1);
    assert.equal(director.pending, 0);
  }
});

test('a large backlog compresses proportionally within 45 seconds and retains every event', () => {
  const { director, played, advance } = setup();
  const input = Array.from({ length: 101 }, (_, i) => delta(i));
  for (const event of input) director.push(event, 0);
  advance(22500);
  assert.equal(played.length, 51);
  advance(45010, 22510);
  assert.deepEqual(played, input);
});

test('a new turn cuts short the older run and keeps the new run at its own pace', () => {
  const { director, played, advance } = setup();
  const input = Array.from({ length: 30 }, (_, i) => delta(i));
  for (const event of input) director.push(event, 0);
  const start = delta(1, 10, { step_type: 'turn', status: 'started', run_id: 'B' });
  director.push(start, 10);
  director.push(delta(2, 10, { run_id: 'B' }), 10);
  advance(2020);
  assert.deepEqual(played, [...input, start]);
  advance(4000, 2030);
  assert.equal(played.length, input.length + 2);
});

test('replay bypasses pending live events and snapshot replacement retires the queue', () => {
  const { director, played } = setup();
  director.push(delta(1), 0);
  const pending = delta(2);
  director.push(pending, 1);
  const replay = { ...delta(20), replay: true };
  director.push(replay, 2);
  assert.deepEqual(played, [delta(1), replay]);
  assert.deepEqual(director.reset(), [pending.event]);
  assert.equal(director.pending, 0);
  director.advance(10000);
  director.push(delta(3), 10001);
  assert.deepEqual(played, [delta(1), replay, delta(3)]);
});

test('reduced motion retains order with short readable holds', () => {
  const { director, played, advance } = setup(true);
  for (const seq of [1, 2, 3]) director.push(delta(seq), 0);
  assert.equal(played.length, 1);
  advance(1000);
  assert.equal(played.length, 3);
});

test('partially buffered delivery credits time already visible toward the capped gap', () => {
  const { director, played } = setup();
  director.push(delta(1), 0);
  director.push(delta(2, 120000), 4000);
  assert.equal(played.length, 1);
  director.advance(6000);
  assert.equal(played.length, 2);
});

test('a collapsed result after a short network delay still leaves the tool visible', () => {
  const { director, played } = setup();
  director.push(delta(1, 0, { step_type: 'tool', status: 'started' }), 0);
  director.push(delta(2), 450);
  assert.equal(played.length, 1);
  director.advance(7000);
  assert.equal(played.length, 2);
});

test('interleaved runs in one transport batch still advance the office in arrival order', () => {
  const { director, played, advance } = setup();
  const input = ['A', 'B', 'A', 'B', 'A', 'B'].map((run_id, i) =>
    delta(i, i * 1500, { run_id, step_type: 'thinking' }));
  for (const [i, item] of input.entries()) director.push(item, i);
  assert.equal(played.length, 1);
  advance(1490);
  assert.equal(played.length, 1);
  advance(10000, 1500);
  assert.deepEqual(played, input);
});

test('synchronous filter bookkeeping in a healthy streamed run stays live', () => {
  const { director, played } = setup();
  const events = [
    [0, 'turn', 'started', 1], [1800, 'thinking', 'running', 1],
    [4000, 'thinking', 'succeeded', 1], [4001, 'thinking', 'succeeded', 6],
    [4002, 'answer', 'started', 7], [7000, 'answer', 'succeeded', 7], [7001, 'turn', 'succeeded', 7],
  ];
  for (const [i, [ms, step_type, status, stage]] of events.entries()) {
    director.push(delta(i + 1, ms, { step_type, status, stage }), ms);
    assert.equal(played.length, i + 1);
  }
});

test('normal network jitter does not turn a live tool call into a simulated visit', () => {
  const { director, played } = setup();
  director.push(delta(1, 0, { step_type: 'tool', status: 'started', tool_name: 'company-query' }), 0);
  director.push(delta(2, 2000, { step_type: 'tool', status: 'succeeded', tool_name: 'company-query' }), 1200);
  assert.equal(played.length, 2);
});

test('a quiet inlet followed only by outlet events still paces the answer', () => {
  const { director, played } = setup();
  director.push(delta(1, 0, { step_type: 'turn', status: 'started' }), 0);
  director.push(delta(2, 30000, { step_type: 'thinking', status: 'succeeded', stage: 6 }), 30000);
  director.push(delta(3, 30000, { step_type: 'answer', status: 'started' }), 30001);
  director.push(delta(4, 30000, { step_type: 'answer', status: 'succeeded' }), 30002);
  assert.equal(played.length, 2);
});

test('parallel cleanroom tool openings share the presentation window while their results get a dwell', () => {
  const { director, played } = setup();
  const tool = (seq, step_id, status) => delta(seq, 0, { step_id, status, step_type: 'tool', tool_name: 'company-query' });
  director.push(tool(1, 'select', 'started'), 0);
  director.push(tool(2, 'compare', 'started'), 2);
  director.push(tool(3, 'select', 'succeeded'), 3);
  director.advance(1200);
  assert.deepEqual(played.map(d => d.event.step_id), ['select','compare']);
  director.advance(18000);
  assert.equal(played.length, 2);
  director.advance(25000);
  assert.equal(played.length, 3);
});

test('cumulative speech plays at wire speed without skipping preceding events', () => {
  const { director, played } = setup();
  const start = delta(1, 0, { step_type: 'turn', status: 'started' });
  const thinking = delta(2, 1, { step_type: 'thinking', status: 'running' });
  const first = delta(3, 4, { step_type: 'speech', status: 'running' });
  const next = delta(4, 100, { step_type: 'speech', status: 'succeeded' });
  for (const [i, entry] of [start, thinking, first, next].entries()) director.push(entry, i * 10);
  assert.deepEqual(played, [start, thinking, first, next]);
  assert.equal(director.pending, 0);
});

test('live speech stays current while a different LOT plays back buffered tool activity', () => {
  const { director, played } = setup();
  const job = delta(1, 0, { run_id: 'B', step_type: 'tool', status: 'started' });
  const result = delta(2, 20, { run_id: 'B', step_type: 'tool', status: 'succeeded' });
  const speech = delta(1, 35, { run_id: 'A', step_type: 'speech', status: 'running' });
  director.push(job, 0);
  director.push(result, 20);
  director.push(speech, 35);
  assert.deepEqual(played, [job, speech]);
  director.advance(25000);
  assert.deepEqual(played, [job, speech, result]);
});
