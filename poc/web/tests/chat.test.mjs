import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { OfficeState } from '../src/state.ts';
import { ChatHistory, conversation, lotLabel } from '../src/chat.ts';
import { memberRouter } from '../src/team.ts';

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
const team = memberRouter(manifest);
const event = (seq, step_type, status, extra = {}) => ({
  event_id: 'event-' + seq, run_id: 'LOT-A', session_id: 'session', seq, step_id: step_type,
  agent_id: 'agent', step_type, status, occurred_at: new Date(1000 * seq).toISOString(), ...extra,
});
const messages = events => conversation(events, team).messages;
const open = event(1, 'turn', 'started', { label: '어제 어떤 이상이 있었나요?' });

test('display names follow the actual opencode speaker and the configured activity owner', () => {
  const roster = { default_agent: 'office-analyst', agents: [{name: 'office-analyst'}, {name: 'office-researcher'}] };
  const config = {
    choices: {
      leader: { role: 'leader', activities: [], name: '민지' },
      'office-researcher': { role: 'junior', activities: [], name: '지민' },
      research: { role: 'research', activities: ['library'], name: '문서팀' },
    },
    catalog: [{ id: 'library', station: 'library', label: '문서 검토', motions: {} }],
    mapping: [{ match: 'docs:search', activity: 'library' }],
  };
  const delegation = event(2, 'tool', 'started', { agent_id: 'opencode', step_id: 'delegate', tool_name: 'subagent', subagent_type: 'office-researcher' });
  const work = event(3, 'tool', 'started', { agent_id: 'opencode', step_id: 'lookup', parent_step_id: 'delegate', mcp_server: 'docs', tool_name: 'search' });
  const speech = event(4, 'speech', 'running', { agent_id: 'opencode', parent_step_id: 'delegate', speech: { kind: 'say', text: '원본 문서입니다.', streaming: true } });
  const answer = event(5, 'speech', 'succeeded', { agent_id: 'opencode', step_id: 'answer', parent_step_id: 'turn', speech: { kind: 'answer', text: '확인했습니다.' } });
  const renamed = memberRouter(manifest, roster, config);
  renamed.indexRuns([[delegation, work, speech, answer]]);
  const model = conversation([{ ...open, agent_id: 'opencode' }, delegation, work, speech, answer], renamed);
  assert.deepEqual(model.messages.filter(row => row.speechKind).map(row => [row.memberId, row.speaker, row.text]), [
    ['junior', '지민', '원본 문서입니다.'], ['leader', '민지', '확인했습니다.'],
  ]);
  assert.ok(model.messages.some(row => row.memberId === 'research' && row.speaker === '문서팀'));
  assert.ok(model.messages.some(row => row.text.startsWith('문서팀님,')));
  assert.ok(model.typing.some(row => row.memberId === 'junior' && row.speaker === '지민'));
  assert.equal(renamed.cards.get('junior').name, 'office-researcher');
  assert.equal(memberRouter(manifest, roster).memberById('junior').label, '탐색 담당자');
});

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

const ocEvent = (seq, type, status, extra = {}) => event(seq, type, status, {
  agent_id: 'opencode', parent_step_id: type === 'turn' ? null : 'turn', ...extra,
});
const ocMessages = (events) => {
  const state = new OfficeState(manifest);
  for (const entry of events) state.apply(entry);
  return conversation(events, state.team).messages;
};
const ocOpen = ocEvent(1, 'turn', 'started', { label: '사용자 질문 분석' });

test('opencode wraps up once and gives glob its real purpose without treating metadata as findings', () => {
  const call = { tool_name: 'glob', label: 'glob', tool_kind: 'catalog' };
  const rows = ocMessages([ocOpen, ocEvent(2, 'thinking', 'running', { stage: 1 }),
    ocEvent(3, 'tool', 'started', call), ocEvent(4, 'tool', 'succeeded', { ...call, summary: '결과 텍스트 38자' }),
    ocEvent(5, 'thinking', 'succeeded', { stage: 1 }), ocEvent(6, 'thinking', 'succeeded', { stage: 6 }),
    ocEvent(7, 'answer', 'started'), ocEvent(8, 'answer', 'succeeded'), ocEvent(9, 'turn', 'succeeded')]);
  assert.match(rows.find(m => m.kind === 'assignment').text, /파일 목록/);
  assert.match(rows.find(m => m.kind === 'reply').text, /파일 목록/);
  assert.equal(rows.filter(m => ['reasoning', 'report'].includes(m.kind) && m.event.seq > 4).length, 1);
  assert.match(rows.at(-1).text, /답변/);
  assert.doesNotMatch(rows.map(m => m.text).join(' '), /glob|38자|근거|판정/);
});

test('opencode todo reports observed counts including zero and optional titles only on successful updates', () => {
  const todo = { tool_name: 'todowrite', tool_kind: 'catalog', label: 'todowrite',
    todo_progress: { total: 3, completed: 2, titles: ['폴더 구조 조사'] } };
  const rows = ocMessages([ocOpen, ocEvent(2, 'tool', 'started', todo), ocEvent(3, 'tool', 'succeeded', todo),
    ocEvent(4, 'tool', 'failed', { ...todo, step_id: 'next' }),
    ocEvent(5, 'tool', 'succeeded', { ...todo, step_id: 'zero', todo_progress: { total: 3, completed: 0 } })]);
  assert.ok(!rows.some(m => m.event.seq === 2 && ['assignment', 'work'].includes(m.kind)));
  const replies = rows.filter(m => m.kind === 'reply');
  assert.match(replies[0].text, /3개 중 2개/);
  assert.match(replies[0].text, /폴더 구조 조사/);
  assert.match(replies[1].text, /할 일 3개.+아직.+없어요/);
  assert.doesNotMatch(rows.find(m => m.kind === 'error').text, /마쳤|끝냈|3개 중 2개/);
});

for (const tool_name of ['task', 'subagent']) test(`opencode ${tool_name} links child work, member report and leader reply`, () => {
  const task = { tool_name, tool_kind: 'structure', subagent_type: 'explore', label: '문서 목차 조사', step_id: 'task-one' };
  const child = { tool_name: 'read', tool_kind: 'rag', label: 'Read guide.md', parent_step_id: 'task-one', step_id: 'child-read' };
  const rows = ocMessages([ocOpen, ocEvent(2, 'tool', 'started', task),
    ocEvent(3, 'tool', 'started', child), ocEvent(4, 'tool', 'succeeded', child), ocEvent(5, 'tool', 'succeeded', task)]);
  const asks = rows.filter(m => m.kind === 'assignment');
  assert.equal(asks.length, 1);
  assert.match(asks[0].text, /문서 목차 조사/);
  const childRows = rows.filter(m => m.event.step_id === 'child-read');
  assert.ok(childRows.some(m => /guide\.md/.test(m.text)));
  const [report, ack] = rows.filter(m => m.event.seq === 5);
  assert.equal(report.memberId, childRows[0].memberId);
  assert.notEqual(report.memberId, 'leader');
  assert.equal(report.replyTo, asks[0].id);
  assert.equal(ack.memberId, 'leader');
  assert.equal(ack.replyTo, report.id);
  assert.doesNotMatch(report.text, /파일 \d+개|판정/);
});

test('MCP messages name the server, use a public tool title and keep output sizes out of dialogue', () => {
  const call = { tool_name: 'catalog_ops_catalog_search', tool_kind: 'catalog', mcp_server: 'catalog_ops',
    label: 'Find process catalog' };
  const rows = ocMessages([ocOpen, ocEvent(2, 'tool', 'started', call),
    ocEvent(3, 'tool', 'succeeded', { ...call, summary: '결과 텍스트 34자' })]);
  const text = rows.map(m => m.text).join(' ');
  assert.match(text, /catalog_ops/);
  assert.match(text, /Find process catalog/);
  assert.doesNotMatch(text, /catalog_ops_catalog_search|결과 텍스트|34자/);
});

test('only the display label abbreviates a hashed opencode LOT', () => {
  const run = 'opencode-' + '19f07ab9c3150d8e'.repeat(4);
  assert.equal(lotLabel(run), 'LOT-19f07ab9');
  assert.equal(lotLabel('LOT-company-a'), 'LOT-company-a');
  const [row] = ocMessages([{ ...ocOpen, run_id: run }]);
  assert.equal(row.event.run_id, run);
  assert.ok(row.id.includes(run));
});

test('lookup dialogue uses the MCP service and operation even when a different specialty shares its station', () => {
  for (const [server, tool, positive, misleading] of [
    ['team_jira', 'search_issues', /이슈/, /카탈로그/],
    ['spc_line', 'query_metrics', /지표|공정/, /구조 정보/],
    ['grafana', 'query_metrics', /지표/, /용어/],
  ]) {
    const entry = { mcp_server: server, tool_name: server + '_' + tool, tool_kind: 'catalog' };
    const text = ocMessages([ocOpen, ocEvent(2, 'tool', 'started', entry), ocEvent(3, 'tool', 'succeeded', entry)])
      .map(m => m.text).join(' ');
    assert.match(text, positive);
    assert.doesNotMatch(text, misleading);
  }
});

test('delegation labels ending in 확인 read as a title, without asking the member to confirm twice', () => {
  const entry = { tool_name: 'task', subagent_type: 'explore', label: 'LOT 안내 확인' };
  const text = ocMessages([ocOpen, ocEvent(2, 'tool', 'started', entry), ocEvent(3, 'tool', 'succeeded', entry)])
    .map(m => m.text).join(' ');
  assert.match(text, /LOT 안내 확인/);
  assert.doesNotMatch(text, /확인’ 확인/);
});

test('read titles use the filename in chat and only the reporting subagent’s successful reads', () => {
  const task = { step_id: 'check', tool_name: 'task', subagent_type: 'explore', label: 'LOT 안내 확인' };
  const child = { parent_step_id: 'check', step_id: 'child', tool_name: 'read', label: 'read', tool_kind: 'rag' };
  const other = { parent_step_id: 'turn', step_id: 'outside', tool_name: 'read', label: 'other/guide/secret.md' };
  const rows = ocMessages([ocOpen, ocEvent(2, 'tool', 'started', task), ocEvent(3, 'tool', 'started', child),
    ocEvent(4, 'tool', 'succeeded', { ...child, label: 'tmp/ad-office-check/project/lot-guide.md' }),
    ocEvent(5, 'tool', 'succeeded', other), ocEvent(6, 'tool', 'succeeded', task)]);
  const receipt = rows.find(m => m.event.seq === 4);
  assert.match(receipt.text, /lot-guide\.md/);
  assert.doesNotMatch(receipt.text, /ad-office-check/);
  const report = rows.find(m => m.event.seq === 6 && m.kind === 'reply');
  assert.match(report.text, /lot-guide\.md/);
  assert.doesNotMatch(report.text, /secret\.md|ad-office-check/);
});

test('completed checklist reports all done and keeps multiple supplied item names', () => {
  const entry = { tool_name: 'todowrite', todo_progress: { completed: 2, total: 2, titles: ['LOT 확인', '장비 확인'] } };
  const reply = ocMessages([ocOpen, ocEvent(2, 'tool', 'succeeded', entry)]).at(-1);
  assert.match(reply.text, /2개.+모두/);
  assert.match(reply.text, /LOT 확인/);
  assert.match(reply.text, /장비 확인/);
});

test('catalog search and warehouse queries announce distinct work even with a generic MCP tool name', () => {
  const events = [ocOpen];
  for (const [server, tool] of [['plant_catalog', 'search'], ['plant_clickhouse', 'clickhouse_query']]) {
    events.push(ocEvent(events.length + 1, 'tool', 'started', {
      step_id: server, mcp_server: server, tool_name: server + '_' + tool,
    }));
  }
  const rows = ocMessages(events);
  const work = rows.filter(row => row.kind === 'work');
  assert.match(work[0].text, /plant_catalog.+카탈로그|plant_catalog.+항목.*찾/);
  assert.match(work[1].text, /plant_clickhouse.+데이터.+조회/);
  assert.equal(rows.filter(row => row.kind === 'assignment').length, 0);
});


test('subagent reports count completed read operations even with labels disabled', () => {
  const task = { tool_name: 'task', step_id: 'delegate', subagent_type: 'explore' };
  const read = { tool_name: 'read', label: 'read', parent_step_id: 'delegate' };
  const rows = ocMessages([ocOpen, ocEvent(2, 'tool', 'started', task),
    ocEvent(3, 'tool', 'succeeded', {...read, step_id: 'a'}),
    ocEvent(4, 'tool', 'failed', {...read, step_id: 'b'}),
    ocEvent(5, 'tool', 'succeeded', {...read, step_id: 'c'}),
    ocEvent(6, 'tool', 'succeeded', task)]);
  assert.match(rows.find(m => m.event.seq === 6 && m.kind === 'reply').text, /파일 읽기 2회/);
});

const speech = (seq, step_id, kind, text, streaming = false, parent_step_id = 'turn') =>
  ocEvent(seq, 'speech', streaming ? 'running' : 'succeeded', { step_id, parent_step_id, speech: { kind, text, streaming } });

test('a greeting renders only the question and one evolving leader reply', () => {
  const start = [ocEvent(1, 'turn', 'started', { label: '안녕?' }), ocEvent(2, 'thinking', 'running', { stage: 1 })];
  assert.deepEqual(ocMessages(start).map(m => m.text), ['안녕?']);
  const partial = speech(3, 'speech-a', 'say', '반가', true);
  const final = speech(4, 'speech-a', 'answer', '반가워요! **좋은 하루** 보내세요.');
  const first = ocMessages([...start, partial]);
  assert.deepEqual(first.map(m => m.text), ['안녕?', '반가']);
  const all = [...start, partial, final, ocEvent(5, 'answer', 'succeeded'), ocEvent(6, 'turn', 'succeeded')];
  const rows = ocMessages(all);
  assert.deepEqual(rows.map(m => m.text), ['안녕?', final.speech.text]);
  assert.equal(rows[1].id, first[1].id);
  assert.equal(rows[1].memberId, 'leader');
  assert.deepEqual(ocMessages([...start, speech(3, 'speech-t', 'thinking', '공개 검토 메모')]).map(m => m.text), ['안녕?', '공개 검토 메모']);
});

test('parallel child speech uses its assigned actor, reports replace completion templates, and typing follows the speaker', () => {
  const task = { step_id: 'task-one', tool_name: 'subagent', subagent_type: 'explore', label: '기준 확인' };
  const other = { ...task, step_id: 'task-two', subagent_type: 'general' };
  const events = [ocOpen, ocEvent(2, 'tool', 'started', task), ocEvent(3, 'tool', 'started', other),
    speech(4, 'speech-a', 'say', '기준을', true, 'task-one'), speech(5, 'speech-b', 'say', '수율 확인', true, 'task-two')];
  const state = new OfficeState(manifest);
  for (const e of events) state.apply(e);
  const { messages: rows, typing } = conversation(events, state.team);
  const actor = state.team.resolve(events[1]).id;
  const actor2 = state.team.resolve(events[2]).id;
  assert.notEqual(actor, actor2);
  assert.equal(rows.find(m => m.text === '기준을')?.memberId, actor);
  assert.equal(rows.find(m => m.text === '수율 확인')?.memberId, actor2);
  assert.deepEqual(new Set(typing.map(m => m.memberId)), new Set([actor, actor2]));
  const done = [...events, speech(6, 'speech-a', 'report', '기준은 92%입니다.', false, 'task-one'), ocEvent(7, 'tool', 'succeeded', task)];
  for (const e of done.slice(events.length)) state.apply(e);
  const finished = conversation(done, state.team);
  const report = finished.messages.find(m => m.text === '기준은 92%입니다.');
  assert.equal(report.replyTo, finished.messages.find(m => m.kind === 'assignment' && m.event.step_id === 'task-one').id);
  assert.ok(!finished.messages.some(m => m.event.seq === 7));
  assert.deepEqual(finished.typing.map(m => m.memberId), [actor2]);
});

test('long answers join ordered continuation frames exactly and reconnect keeps one message at its first position', () => {
  const part = '가'.repeat(1500);
  const events = [ocOpen, speech(2, 'speech-a', 'say', '가…', true), speech(3, 'speech-b', 'say', '다른 발화'),
    speech(4, 'speech-a', 'answer', part), speech(5, 'speech-a-cont-2', 'answer', '  둘째\n'), speech(6, 'speech-a-cont-3', 'answer', '\n셋째')];
  const history = new ChatHistory();
  for (const e of events) history.add(e);
  history.reset({ runs: [{ steps: [events[0], ...events.slice(2)] }], recent: events.slice(4) });
  assert.deepEqual(ocMessages(history.events()).map(m => m.text), [ocOpen.label, part + '  둘째\n\n셋째', '다른 발화']);
});

test('configured work names the activity, and actual speech keeps its caller during a hand-off', () => {
  const state = new OfficeState(manifest, undefined, {
    catalog: [{ id: 'check', label:'품질 점검', station:'validation', requires_cleanroom:true,
      motions:{working:'point',success:'cheer',error:'error_shock'} }],
    choices: {query:{role:'qa',activities:['check']}},
    mapping:[{match:'plant:*',activity:'check',label:'공정 확인'}], unmapped:[], editable:true,
  });
  const events = [ocOpen, ocEvent(2,'tool','started',{step_id:'task',tool_name:'task',subagent_type:'explore'}),
    ocEvent(3,'tool','started',{step_id:'call',tool_name:'plant_lookup',mcp_server:'plant',parent_step_id:'task'}),
    speech(4, 'speech-a', 'say', '제가 발표합니다.', false, 'task')];
  for (const event of events) state.apply(event);
  const rows = conversation(events,state.team).messages;
  const actualSpeaker = state.team.resolve(events[1]).id;
  assert.equal(rows.find(row => row.speechKind)?.memberId,actualSpeaker);
  const work = rows.find(row => row.kind === 'work' && row.event.seq === 3);
  assert.match(work.text,/공정 확인/);
  assert.equal(work.memberId,'query');
  assert.equal(rows.find(row => row.id === work.replyTo)?.memberId,actualSpeaker);
});

test('recorded 2.3.2 speech keeps both original speakers when another agent performs the mapped operation', async t => {
  const {fixture} = await import('../../../opencode/fixtures/plugin-harness.mjs');
  const capture = await fixture(t);
  const frames = readFileSync(new URL('../../../opencode/fixtures/v2.3.2-speech.jsonl', import.meta.url), 'utf8');
  for (const frame of frames.trim().split('\n').map(JSON.parse)) await capture.replay(frame);
  const state = new OfficeState(manifest, undefined, {
    catalog:[{id:'check', label:'자료 검증', station:'validation', requires_cleanroom:true,
      motions:{working:'point',success:'cheer',error:'error_shock'}}],
    choices:{query:{role:'qa',activities:['check']}}, mapping:[{match:'subagent',activity:'check'}],
    unmapped:[],editable:true,
  });
  // The collector assigns the sequence number on receipt.
  const events = capture.events.map((event, index) => ({ ...event, seq: index + 1 }));
  for (const event of events) state.apply(event);
  const { messages: rows } = conversation(events,state.team);
  assert.ok(rows.some(row => row.kind === 'work' && row.memberId === 'query' && row.text.includes('자료 검증')));
  assert.deepEqual(rows.filter(row => row.speechKind).map(row => [row.memberId, row.text]), [
    ['junior','기준 자료를 확인하겠습니다.'], ['leader','조사원의 보고를 기다립니다.'],
    ['junior','기준과 표본을 확인했습니다.'], ['leader','**판정**\n\n수율은 기준을 충족했습니다.'],
  ]);
});
