import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ChatHistory, conversation } from '../src/chat.ts';
import { memberRouter } from '../src/team.ts';

const team = memberRouter(JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url))));
const event = (seq, step_type, status, extra = {}) => ({
  event_id: 'event-' + seq, run_id: 'LOT-A', session_id: 'session', seq, step_id: step_type,
  agent_id: 'agent', step_type, status, occurred_at: new Date(1000 * seq).toISOString(), ...extra,
});
const messages = events => conversation(events, team).messages;
const open = event(1, 'turn', 'started', { label: '어제 어떤 이상이 있었나요?' });

test('stable assignment/acknowledgment/reply relationships and concrete reports for every specialty', () => {
  for (const [kind, member] of Object.entries({ glossary: 'steward', catalog: 'steward', sql: 'query', rag: 'research', structure: 'structure' })) {
    const start = event(2, 'tool', 'started', { tool_kind: kind, label: '조사 요청' });
    const done = event(3, 'tool', 'succeeded', { summary: '공개 요약 · 실제 항목', artifact: { kind, title: '현장 기록', items: ['실제 항목'], metrics: { rows: 0 } } });
    const rows = messages([open, done, start]);
    assert.deepEqual(rows.map(m => m.kind), ['question', 'assignment', 'work', 'reply']);
    assert.equal(rows[1].memberId, 'leader');
    assert.equal(rows[2].memberId, member);
    assert.equal(rows[3].memberId, member);
    assert.equal(rows[3].replyTo, rows[1].id);
    assert.match(rows[3].text, /공개 요약, 실제 항목.+요\.$/);
    assert.deepEqual(rows, messages([start, open, done, done]));
  }
});

test('error, cancellation, waiting, empty results, and retries describe only observed facts', () => {
  const start = event(2, 'tool', 'started', { tool_kind: 'sql', tool_name: 'clickhouse_query' });
  const failed = event(3, 'tool', 'failed', { artifact: { kind: 'sql', title: '조회 오류', error: 'UNKNOWN_IDENTIFIER' } });
  const other = event(4, 'tool', 'started', { step_id: 'other', tool_kind: 'sql', tool_name: 'clickhouse_query' });
  let rows = messages([open, start, failed, other]);
  assert.match(rows.find(m => m.kind === 'error').text, /UNKNOWN_IDENTIFIER/);
  assert.doesNotMatch(rows.map(m => m.text).join(' '), /재시도|다시 시도|수정했|수정해/);
  rows = messages([open, start, failed, event(4, 'tool', 'started', { tool_kind: 'sql' }),
    event(5, 'tool', 'waiting'), event(6, 'tool', 'cancelled')]);
  assert.ok(rows.some(m => /재시도|다시 시도/.test(m.text)));
  assert.equal(rows.at(-1).kind, 'cancelled');
  assert.deepEqual(conversation([open, start, failed], team).typing, []);
  const sparse = messages([open, event(8, 'tool', 'succeeded', { tool_kind: 'sql' })]);
  assert.doesNotMatch(sparse.at(-1).text, /\d행|0건|이상 없음|초과/);
  const zero = messages([open, event(8, 'tool', 'succeeded', { tool_kind: 'sql', artifact: { kind: 'sql', title: '조회', metrics: { rows: 0 } } })]);
  assert.match(zero.at(-1).text, /0행/);
});

test('concurrent runs interleave chronologically, scope reply references and isolate verdict evidence', () => {
  const a = event(2, 'tool', 'started', { tool_kind: 'rag' });
  const b = event(2, 'tool', 'started', { run_id: 'LOT-B', event_id: 'B2', tool_kind: 'catalog' });
  const bOpen = { ...open, run_id: 'LOT-B', event_id: 'B1', label: '두 번째 질문' };
  const report = event(3, 'tool', 'succeeded', { artifact: { kind: 'rag', title: '공정 변경 메모' } });
  const final = event(4, 'answer', 'succeeded', { artifact: { kind: 'verdict', title: '이상 확인', items: ['와이어 본드', '관리 상한 초과'] } });
  const all = [open, bOpen, a, b, report, final];
  const { messages: rows, typing } = conversation(all, team);
  assert.deepEqual(rows, messages(all.toReversed()));
  assert.deepEqual(rows.filter(m => m.kind === 'question').map(m => m.text), [open.label, bOpen.label]);
  assert.equal(new Set(rows.map(m => m.id)).size, rows.length);
  assert.deepEqual(typing.map(m => m.memberId), ['steward']);
  assert.equal(rows.at(-1).kind, 'verdict');
  assert.equal(rows.at(-1).text, '이상 확인');
  assert.deepEqual(rows.at(-1).evidence.map(e => e.artifact.title), ['공정 변경 메모']);
  assert.match(rows.at(-1).reason, /관리 상한 초과/);
});

test('a cold snapshot never simulates starts and reconnect recovers retained event ids', () => {
  const end = event(3, 'turn', 'succeeded', { label: '답변 전달' });
  const snapshot = { runs: [{ run_id: open.run_id, steps: [end] }], recent: [end] };
  const history = new ChatHistory();
  history.reset(snapshot);
  let rows = messages(history.events());
  assert.equal(rows[0].kind, 'context');
  assert.doesNotMatch(rows[0].text, /답변 전달/);
  history.add(open);
  const ids = messages(history.events()).map(m => m.id);
  history.reset(snapshot);
  rows = messages(history.events());
  assert.equal(rows[0].kind, 'question');
  assert.deepEqual(rows.map(m => m.id), ids);
  history.reset({ runs: [], recent: [] });
  assert.deepEqual(history.events(), []);
});

test('parallel typing uses actual open steps; closed and legacy runs stay out of chat', () => {
  const work = event(2, 'tool', 'running', { tool_kind: 'catalog' });
  const other = event(3, 'tool', 'started', { step_id: 'next', tool_kind: 'structure' });
  const legacy = event(4, 'tool', 'running', { parent_run_id: 'old', run_id: 'old-child' });
  assert.deepEqual(conversation([open, work, other, legacy], team).typing.map(m => m.memberId), ['steward', 'structure']);
  assert.deepEqual(conversation([open, work, other, event(4, 'turn', 'failed')], team).typing, []);
  const reasoning = event(5, 'thinking', 'succeeded', { summary: '온도 이력을 대조했습니다.' });
  assert.match(messages([open, reasoning]).at(-1).text, /온도 이력을 대조했습니다/);
  const fallback = messages([open, event(2, 'answer', 'succeeded', { label: '답변 전달' })]);
  assert.ok(!fallback.some(m => m.kind === 'verdict'));
});

test('templates vary deterministically across event IDs without claiming missing results', () => {
  const phrases = new Set(Array.from({ length: 32 }, (_, i) => {
    const start = event(2, 'tool', 'started', { tool_kind: 'glossary', event_id: 'variant-' + i });
    return messages([open, start]).find(m => m.kind === 'work').text;
  }));
  assert.ok(phrases.size >= 2);
});

test('source hints specify the actual SQL relation and retry, and only supplied evidence becomes a reason', () => {
  const retry = event(2, 'tool', 'started', { tool_kind: 'sql', label: '스키마 확인 후 재조회', artifact: {
    kind: 'sql', title: '조회', sql: 'SELECT * FROM fab.anomaly_mart WHERE day = ?',
  } });
  const rows = conversation([open, retry], team, ['anomaly_mart']).messages;
  assert.match(rows[1].text, /anomaly_mart.*재조회/);
  assert.match(rows[2].text, /anomaly_mart.*다시 시도/);
  const verdict = event(3, 'answer', 'succeeded', { artifact: { kind: 'verdict', title: '이상 없음' } });
  assert.equal(messages([open, verdict]).at(-1).reason, undefined);
});

test('consecutive turns stay separate when a tool step name is reused in the next turn', () => {
  const second = event(5, 'turn', 'started', { step_id: 'second', label: '다른 질문' });
  const firstReport = event(2, 'tool', 'succeeded', { parent_step_id: 'turn', artifact: { kind: 'sql', title: '첫 조사' } });
  const secondReport = event(6, 'tool', 'succeeded', { parent_step_id: 'second', artifact: { kind: 'rag', title: '두 번째 조사' } });
  const verdict = event(7, 'answer', 'succeeded', { parent_step_id: 'second', artifact: { kind: 'verdict', title: '데이터 이상' } });
  const rows = messages([open, firstReport, event(4, 'turn', 'succeeded'), second, secondReport, verdict]);
  assert.deepEqual(rows.filter(m => m.kind === 'question').map(m => m.text), [open.label, second.label]);
  assert.deepEqual(rows.at(-1).evidence.map(e => e.artifact.title), ['두 번째 조사']);
});

test('sub-millisecond event times interleave before stable run tie-breaks', () => {
  const a = { ...open, occurred_at: '2026-12-07T10:20:30.123900Z' };
  const b = { ...open, event_id: 'B1', run_id: 'LOT-B', occurred_at: '2026-12-07T10:20:30.123150Z' };
  assert.deepEqual(messages([a,b]).map(m => m.event.run_id), ['LOT-B','LOT-A']);
});

test('thinking uses the published investigation stage and keeps the public turn label intact', () => {
  const entry = { ...open, label: '후공정 이상감지 이력 분석' };
  const interpreting = event(2, 'thinking', 'running', { stage: 1, label: '질문 해석' });
  const interpreted = event(3, 'thinking', 'succeeded', { stage: 1, label: '질문 해석' });
  const review = event(4, 'thinking', 'succeeded', { stage: 6, label: '근거 검토', step_id: 'verdict-review' });
  const rows = messages([entry, interpreting, interpreted, review]);
  assert.equal(rows[0].text, entry.label);
  for (const row of rows.slice(1, 3)) {
    assert.match(row.text, /(?:질문을|질문의).+요\.$/);
    assert.doesNotMatch(row.text, /근거/);
  }
  assert.match(rows.at(-1).text, /^근거를.+요\.$/);
  assert.doesNotMatch(rows.at(-1).text, /공정|의심|확인된 이상/);
});

test('leader review and report templates use complete sentences and only supplied details', () => {
  const variants = new Set();
  for (let i = 0; i < 8; i++) {
    const review = event(2, 'thinking', 'started', { stage: 6, label: '조회·문서·구조 근거 대조', event_id: 'review-' + i });
    const done = event(3, 'thinking', 'succeeded', { stage: 6, label: '근거 검토 완료', summary: 'WIRE BOND' });
    const report = event(4, 'answer', 'started', { stage: 7, label: '근거표와 최종 판정 정리' });
    const fallback = event(5, 'answer', 'succeeded', { stage: 7, label: '답변 전달' });
    const events = [open, review, done, report, fallback];
    const rows = messages(events).slice(1);
    assert.match(rows[0].text, /조회, 문서, 구조.+요\.$/);
    assert.match(rows[1].text, /^근거를.+WIRE BOND.+요\.$/);
    assert.match(rows[2].text, /근거표와 판정을.+요\.$/);
    assert.doesNotMatch(rows[3].text, /이상|WIRE BOND|답변 전달/);
    for (const row of rows) {
      assert.match(row.text, /요\.$/);
      assert.doesNotMatch(row.text, /·|단계예요|단계를 마쳤어요/);
    }
    assert.deepEqual(rows, messages(events.toReversed()).slice(1));
    variants.add(rows[0].text);
  }
  assert.ok(variants.size >= 2);
});
