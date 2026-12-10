import assert from 'node:assert/strict';
import test from 'node:test';
import { TimingDebug } from '../src/timing.ts';

function run(samples) {
  const output = {};
  const debug = new TimingDebug(output);
  for (const [i, [occurred, received, arrived]] of samples.entries()) {
    debug.observe({
      event: { run_id: 'LOT', step_type: i === 0 || i === samples.length - 1 ? 'turn' : 'tool',
        status: i === samples.length - 1 ? 'succeeded' : 'started', occurred_at: new Date(occurred).toISOString() },
      received_at: new Date(received).toISOString(),
    }, arrived);
  }
  return output.textContent;
}

test('distinguishes browser buffering, pre-collector batches and regular live delivery', () => {
  assert.match(run([[0, 0, 10], [2000, 2010, 20], [4000, 4010, 30]]), /브라우저까지의 버퍼링 확인.*2.00초 \/ 2.00초 \/ 0.01초/);
  assert.match(run([[0, 0, 10], [2000, 10, 20], [4000, 20, 30]]), /수집기 이전 전송 경로 확인/);
  assert.match(run([[0, 0, 10], [2000, 2000, 2010], [4000, 4000, 4010]]), /정상/);
});

test('detects collapsed output after a separately delivered inlet', () => {
  assert.match(run([[0, 0, 1], [30000, 30000, 30001], [30002, 30004, 30005], [30005, 30007, 30008]]), /이벤트 발생 집중/);
});
