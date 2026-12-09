import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { setImmediate as tick } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import plugin from './agent-office.ts';

const secret = 'private fixture';
const root = 'ses_root';
const child = 'ses_child';
const output = { content: [{ type: 'text', text: secret }] };

async function fixture(t, env = {}) {
  const config = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('AGENT_OFFICE_')));
  for (const k of Object.keys(config)) delete process.env[k];
  // Most cases check that private text never leaves; question sharing has its own test.
  env = { AGENT_OFFICE_SHARE_QUESTION: '0', ...env };
  Object.assign(process.env, env);
  t.after(() => {
    for (const k of Object.keys(env)) delete process.env[k];
    Object.assign(process.env, config);
  });
  const events = [];
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    events.push(JSON.parse(body));
    return new Response('{}');
  });
  const hooks = {};
  let send;
  const context = {
    location: { directory: '/project' },
    mcp: { transform: async cb => cb({ list: () => [['warehouse', {}], ['warehouse_eu.v2', {}], ['quality', {}], ['plant_catalog', {}], ['plant_docs', {}]] }) },
    tool: { hook: async (name, fn) => { hooks[name] = fn; } },
    event: { subscribe: ({ signal, types }) => {
      const queue = [];
      let wake;
      send = (row) => {
        if (!types || types.includes(row.type)) queue.push(row);
        wake?.();
      };
      signal.addEventListener('abort', () => wake?.(), { once: true });
      return (async function* () {
        while (!signal.aborted) {
          if (queue.length) yield queue.shift();
          else await new Promise(resolve => { wake = resolve; });
        }
      })();
    } },
  };
  const dispose = await plugin.setup(context);
  if (dispose) t.after(dispose);
  let seq = 0;
  async function event(type, data) {
    send?.({ id: 'evt_' + ++seq, type, created: 1, durable: { aggregateID: data.sessionID, seq, version: 1 }, data });
    await tick();
  }
  async function prompt(sessionID = root, inboxID = 'msg_user') {
    await event('session.inbox.enqueued', { sessionID, inboxID, item: { type: 'user', delivery: 'steer', payload: { text: secret } } });
    await event('session.inbox.delivered', { sessionID, inboxID });
  }
  const execution = (sessionID, status) => event('session.execution.' + status, { sessionID });
  const invoked = (tool, input = {}, id = 'call_1', sessionID = root) => ({
    tool, input, id, sessionID, agent: 'build', messageID: 'msg_assistant',
  });
  return { prompt, event, execution, events, hooks, invoked, replay: async row => { send(row); await tick(); } };
}

const tools = f => f.events.filter(e => e.step_type === 'tool');
const turns = f => f.events.filter(e => e.step_type === 'turn').map(e => e.status);

test('the spawn and parent idle leave the delegation open until its notice and resumed parent finish', async t => {
  const f = await fixture(t);
  await f.prompt();
  const spawn = f.invoked('subagent', { agent: 'team/reviewer', description: '자료 검토', prompt: secret });
  await f.hooks['execute.before'](spawn);
  const ref = { sessionID: root, assistantMessageID: spawn.messageID, id: spawn.id };
  await f.event('session.created', { sessionID: child, parentID: root });
  await f.event('session.tool.progress', { ...ref, metadata: { sessionID: child, status: 'running' } });
  await f.hooks['execute.after']({ ...spawn, status: 'completed', result: { ...output, metadata: { sessionID: child, status: 'running' } } });
  await f.execution(root, 'succeeded');
  await f.prompt(child, 'msg_internal');
  const lookup = f.invoked('quality_lookup', { query: secret }, spawn.id, child);
  await f.hooks['execute.before'](lookup);
  await f.hooks['execute.after']({ ...lookup, status: 'completed', result: output });
  await f.execution(child, 'succeeded');
  assert.deepEqual(turns(f), ['started']);
  assert.deepEqual(tools(f).map(e => [e.tool_name, e.status]), [['subagent', 'started'], ['quality_lookup', 'started'], ['quality_lookup', 'succeeded']]);
  assert.equal(tools(f)[0].subagent_type, 'team/reviewer');
  assert.equal(tools(f)[0].label, '자료 검토');
  assert.equal(tools(f)[1].parent_step_id, tools(f)[0].step_id);
  assert.equal(tools(f)[1].mcp_server, 'quality');
  const inboxID = 'msg_notice';
  await f.event('session.inbox.enqueued', { sessionID: root, inboxID, item: { type: 'synthetic', delivery: 'steer',
    payload: { text: secret, metadata: { source: 'subagent', childID: child, state: 'completed', agent: 'reviewer' } } } });
  await f.event('session.inbox.delivered', { sessionID: root, inboxID });
  assert.deepEqual(turns(f), ['started']);
  await f.execution(root, 'succeeded');
  assert.deepEqual(turns(f), ['started', 'succeeded']);
  assert.deepEqual(tools(f).at(-1).status, 'succeeded');
  assert.deepEqual(tools(f).at(-1).step_id, tools(f)[0].step_id);
  assert.ok(f.events.every(e => e.session_id === root && e.run_id === 'opencode-' +
    createHash('sha256').update(JSON.stringify([root, 'msg_user'])).digest('hex')));
  assert.equal(f.events.at(-1).stage, 7);
  assert.doesNotMatch(JSON.stringify(f.events), /private fixture/);
});

test('Code Mode nested MCP calls and durable direct calls keep their names and emit each transition once', async t => {
  const f = await fixture(t, { AGENT_OFFICE_TOOL_KIND_MAP: '[{"pattern":"warehouse_eu.v2:lookup","tool_kind":"sql","label":"조회"}]' });
  await f.prompt();
  for (const name of ['warehouse_eu_v2_lookup', 'quality_lookup']) {
    const call = f.invoked(name, { query: secret }, name);
    await f.hooks['execute.before'](call);
    await f.hooks['execute.after']({ ...call, status: 'completed', result: output });
  }
  const id = { sessionID: root, assistantMessageID: 'msg_assistant', id: 'call_todo' };
  const input = { todos: [{ content: secret, status: 'completed' }, { content: '지표 정리', status: 'pending' }] };
  await f.event('session.tool.input.started', { ...id, name: 'todowrite' });
  await f.event('session.tool.called', { ...id, input, executed: false });
  await f.hooks['execute.before'](f.invoked('todowrite', input, id.id));
  await f.hooks['execute.after']({ ...f.invoked('todowrite', input, id.id), status: 'completed', result: output });
  await f.event('session.tool.success', { ...id, ...output, executed: false });
  await f.execution(root, 'succeeded');
  const starts = tools(f).filter(e => e.status === 'started');
  assert.deepEqual(starts.map(e => [e.tool_name, e.mcp_server, e.tool_kind]),
    [['warehouse_eu_v2_lookup', 'warehouse_eu.v2', 'sql'], ['quality_lookup', 'quality', 'catalog'], ['todowrite', undefined, 'catalog']]);
  assert.deepEqual(starts[2].todo_progress, { total: 2, completed: 1, titles: ['지표 정리'] });
  assert.equal(starts[0].label, '조회');
  assert.equal(tools(f).length, 6);
  assert.doesNotMatch(JSON.stringify(f.events), /private fixture/);
});

test('the question is shared in plain text when AGENT_OFFICE_SHARE_QUESTION is on', async t => {
  const f = await fixture(t, { AGENT_OFFICE_SHARE_QUESTION: '1' });
  await f.prompt();
  const start = f.events.find(e => e.step_type === 'turn' && e.status === 'started');
  assert.equal(start.label, secret);
  assert.equal(start.summary, undefined);
});

test('tool denial, interruption and privacy switch', async t => {
  const f = await fixture(t, { AGENT_OFFICE_SHARE_LABELS: '0' });
  await f.prompt();
  const read = f.invoked('read', { path: '/project/internal.md' });
  await f.hooks['execute.before'](read);
  await f.hooks['execute.after']({ ...read, status: 'completed', result: output });
  const id = { sessionID: root, assistantMessageID: 'msg_assistant', id: 'denied' };
  await f.event('session.tool.input.started', { ...id, name: 'shell' });
  await f.event('session.tool.called', { ...id, input: { command: secret }, executed: false });
  await f.event('session.tool.failed', { ...id, error: { type: 'unknown', message: secret }, executed: false });
  await f.execution(root, 'interrupted');
  await f.execution(root, 'succeeded');
  assert.deepEqual(tools(f).map(e => [e.label, e.status]),
    [['read', 'started'], ['read', 'succeeded'], ['shell', 'started'], ['shell', 'failed']]);
  assert.deepEqual(turns(f), ['started', 'cancelled']);
  assert.doesNotMatch(JSON.stringify(f.events), /private fixture|internal\.md/);
});

test('real 2.3.2 todo hooks keep progress public when input, output and metadata repeat a private title', async t => {
  const capture = await readFile(new URL('./fixtures/v2.3.2-todo-hooks.jsonl', import.meta.url), 'utf8');
  const frames = capture.trim().split('\n').map(JSON.parse);
  const f = await fixture(t, { AGENT_OFFICE_SHARE_LABELS: '0' });
  await f.prompt(frames[0].event.sessionID);
  for (const { hook, event } of frames) await f.hooks[hook](event);
  await f.execution(frames[0].event.sessionID, 'succeeded');
  assert.deepEqual(tools(f).map(e => e.status), ['started', 'succeeded']);
  assert.deepEqual(tools(f)[1].todo_progress, { total: 1, completed: 1 });
  assert.doesNotMatch(JSON.stringify(f.events), /private fixture/);
});

test('replay a redacted 2.3.2 stream with concurrent MCP calls and child tools', async t => {
  const rows = (await readFile(new URL('./fixtures/v2.3.2-timeline.jsonl', import.meta.url), 'utf8')).trim().split('\n').map(JSON.parse);
  const f = await fixture(t);
  for (const row of rows) {
    await f.replay(row);
    if (row.type === 'session.tool.progress' || (row.type === 'session.execution.succeeded' && row.data.sessionID !== rows[0].data.sessionID)) {
      assert.deepEqual(tools(f).filter(e => e.tool_name === 'subagent').map(e => e.status), ['started']);
    }
  }
  assert.deepEqual(turns(f), ['started', 'succeeded']);
  assert.equal(new Set(f.events.map(e => e.run_id)).size, 1);
  const started = tools(f).filter(e => e.status === 'started');
  assert.equal(started.length, 6);
  assert.deepEqual(started.filter(e => e.tool_name === 'todowrite').map(e => e.todo_progress.completed), [0, 2]);
  assert.equal(tools(f).filter(e => e.status === 'succeeded').length, 6);
  const task = started.find(e => e.tool_name === 'subagent');
  assert.equal(task.subagent_type, 'office-researcher');
  assert.equal(task.label, '자료 검토');
  assert.deepEqual(started.filter(e => e.mcp_server).map(e => e.mcp_server), ['plant_catalog', 'plant_docs']);
  assert.ok(tools(f).some(e => e.tool_name === 'read' && e.parent_step_id === task.step_id && e.status === 'succeeded' && e.label === 'docs/fixture.md'));
  assert.doesNotMatch(JSON.stringify(f.events), /redacted/);
});

test('a new user prompt while a child is running has a separate LOT and the report resumes the original one', async t => {
  const f = await fixture(t);
  await f.prompt();
  const c = f.invoked('subagent', { agent: 'explore', prompt: secret, description: secret });
  await f.hooks['execute.before'](c);
  await f.hooks['execute.after']({ ...c, status: 'completed', result: { ...output, metadata: { sessionID: child, status: 'running' } } });
  await f.execution(root, 'succeeded');
  const original = f.events[0].run_id;
  await f.prompt(root, 'msg_second');
  await f.execution(root, 'succeeded');
  await f.event('session.inbox.enqueued', { sessionID: root, inboxID: 'notice', item: { type: 'synthetic', delivery: 'steer',
    payload: { text: secret, metadata: { source: 'subagent', childID: child, state: 'error' } } } });
  await f.event('session.inbox.delivered', { sessionID: root, inboxID: 'notice' });
  await f.execution(root, 'succeeded');
  assert.deepEqual(f.events.filter(e => e.step_type === 'turn').map(e => [e.run_id === original, e.status]),
    [[true, 'started'], [false, 'started'], [false, 'succeeded'], [true, 'succeeded']]);
  assert.deepEqual(tools(f).map(e => [e.run_id === original, e.label, e.status]), [[true, 'subagent', 'started'], [true, 'subagent', 'failed']]);
});

test('a child with outstanding background descendants keeps the delegation open across partial reports', async t => {
  const f = await fixture(t);
  await f.prompt();
  const call = f.invoked('subagent', { agent: 'explore', description: '검토', prompt: secret });
  await f.hooks['execute.before'](call);
  await f.hooks['execute.after']({ ...call, status: 'completed', result: { ...output, metadata: { sessionID: child, status: 'running' } } });
  await f.execution(root, 'succeeded');
  async function notice(state) {
    const inboxID = 'msg_' + state;
    await f.event('session.inbox.enqueued', { sessionID: root, inboxID, item: { type: 'synthetic', delivery: 'steer', payload: {
      text: '<subagent sessionID="' + child + '" state="' + state + '" description="검토">\n' + secret + '\n</subagent>',
      metadata: { source: 'subagent', childID: child, state: 'completed', agent: 'explore' },
    } } });
    await f.event('session.inbox.delivered', { sessionID: root, inboxID });
    await f.execution(root, 'succeeded');
  }
  await notice('running');
  assert.deepEqual(turns(f), ['started']);
  assert.deepEqual(tools(f).map(e => e.status), ['started']);
  await notice('completed');
  assert.deepEqual(turns(f), ['started', 'succeeded']);
  assert.deepEqual(tools(f).map(e => e.status), ['started', 'succeeded']);
  assert.doesNotMatch(JSON.stringify(f.events), /private fixture/);
});

test('follow-ups from two LOTs to the same running child settle both of its delegation calls', async t => {
  const f = await fixture(t);
  for (const id of ['msg_first', 'msg_second']) {
    await f.prompt(root, id);
    const call = f.invoked('subagent', { agent: 'explore', sessionID: child, description: '조사', prompt: secret }, id);
    await f.hooks['execute.before'](call);
    await f.hooks['execute.after']({ ...call, status: 'completed', result: { ...output, metadata: { sessionID: child, status: 'running' } } });
    await f.execution(root, 'succeeded');
  }
  const inboxID = 'msg_report';
  await f.event('session.inbox.enqueued', { sessionID: root, inboxID, item: { type: 'synthetic', delivery: 'steer', payload: {
    text: secret, metadata: { source: 'subagent', childID: child, state: 'completed', agent: 'explore' },
  } } });
  await f.event('session.inbox.delivered', { sessionID: root, inboxID });
  await f.execution(root, 'succeeded');
  for (const id of new Set(f.events.map(e => e.run_id))) {
    assert.deepEqual(f.events.filter(e => e.run_id === id && e.step_type === 'turn').map(e => e.status), ['started', 'succeeded']);
    assert.deepEqual(tools(f).filter(e => e.run_id === id).map(e => e.status), ['started', 'succeeded']);
  }
});

test('an interrupted root stays attached until its child is removed, then closes exactly once', async t => {
  const f = await fixture(t);
  await f.prompt();
  const call = f.invoked('subagent', { agent: 'explore', description: '파일 확인', prompt: secret });
  await f.hooks['execute.before'](call);
  await f.hooks['execute.after']({ ...call, status: 'completed', result: { ...output, metadata: { sessionID: child, status: 'running' } } });
  await f.execution(root, 'interrupted');
  assert.deepEqual(turns(f), ['started']);
  await f.event('session.deleted', { sessionID: child });
  await f.event('session.deleted', { sessionID: root });
  assert.deepEqual(turns(f), ['started', 'cancelled']);
  assert.deepEqual(tools(f).map(e => e.status), ['started', 'cancelled']);
});

test('an unverified path and sensitive task, todo and error text do not enter the public timeline', async t => {
  const f = await fixture(t);
  await f.prompt();
  for (const [id, name, input] of [
    ['file', 'read', { path: '/outside/private.txt' }], ['path', 'read', { path: '../private.txt' }],
    ['abs', 'read', { path: '/project/inside.txt' }], ['task', 'subagent', { agent: 'review', description: 'SELECT * FROM table', prompt: secret }],
    ['items', 'todowrite', { todos: [{ content: 'token: private', status: 'pending' }, { content: 'curl example.org', status: 'pending' }] }],
  ]) {
    const call = f.invoked(name, input, id);
    await f.hooks['execute.before'](call);
    if (id === 'abs') await f.hooks['execute.after']({ ...call, status: 'error', error: { message: secret } });
    else await f.hooks['execute.after']({ ...call, status: 'completed', result: output });
  }
  await f.execution(root, 'succeeded');
  assert.doesNotMatch(JSON.stringify(f.events), /private fixture|private\.txt|inside\.txt|SELECT|example\.org|token: private/);
  assert.deepEqual(tools(f).at(-1).todo_progress, { total: 2, completed: 0 });
});

test('disabled plugin creates no subscriptions or registrations', async () => {
  const previous = process.env.AGENT_OFFICE_ENABLED;
  process.env.AGENT_OFFICE_ENABLED = '0';
  try {
    assert.equal(await plugin.setup({}), undefined);
  } finally {
    if (previous === undefined) delete process.env.AGENT_OFFICE_ENABLED;
    else process.env.AGENT_OFFICE_ENABLED = previous;
  }
});

const speech = f => f.events.filter(e => e.step_type === 'speech');
const part = (assistantMessageID, ordinal = 0, sessionID = root) => ({ sessionID, assistantMessageID, ordinal });

test('streams accumulated snapshots at most every 1.5 seconds and finalizes from the authoritative text', async t => {
  const f = await fixture(t);
  await f.prompt();
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  const id = part('msg_a');
  await f.event('session.text.started', id);
  for (const delta of ['처음', ' 초안', '입니다.', ' 확인', ' 중']) {
    await f.event('session.text.delta', { ...id, delta });
    now += 750;
  }
  const updates = speech(f).filter(e => e.speech.streaming);
  assert.ok(updates.length >= 2 && updates.length <= 3);
  assert.ok(updates.at(-1).speech.text.startsWith('처음 초안입니다.'));
  assert.equal(new Set(updates.map(e => e.step_id)).size, 1);
  await f.event('session.text.ended', { ...id, text: '**최종**\r\n- 첫 항목\x00' });
  await f.event('session.step.ended', { ...id, finish: 'stop' });
  await f.execution(root, 'succeeded');
  const final = speech(f).at(-1);
  assert.equal(final.speech.kind, 'answer');
  assert.equal(final.step_id, updates[0].step_id);
  assert.equal(final.status, 'succeeded');
  assert.ok(!final.speech.streaming);
  assert.equal(final.speech.text, '**최종**\n- 첫 항목');
  assert.equal(final.parent_step_id, 'turn');
});

test('tool-bound narration, child report and long root answer retain distinct roles and exact Markdown', async t => {
  const f = await fixture(t);
  await f.prompt();
  const say = part('msg_plan');
  await f.event('session.text.ended', { ...say, text: '연구원에게 맡기겠습니다.' });
  await f.event('session.step.ended', { ...say, finish: 'tool-calls' });
  const spawn = f.invoked('subagent', { agent: 'office-researcher', prompt: secret });
  await f.hooks['execute.before'](spawn);
  await f.hooks['execute.after']({ ...spawn, status: 'completed', result: { ...output, metadata: { sessionID: child, status: 'running' } } });
  const waiting = part('msg_wait');
  await f.event('session.text.ended', { ...waiting, text: '보고를 기다립니다.' });
  await f.event('session.step.ended', { ...waiting, finish: 'stop' });
  await f.execution(root, 'succeeded');
  const childPart = part('msg_report', 0, child);
  await f.event('session.text.ended', { ...childPart, text: '기준은 98%입니다.' });
  await f.event('session.step.ended', { ...childPart, finish: 'stop' });
  const inboxID = 'msg_notice';
  await f.event('session.inbox.enqueued', { sessionID: root, inboxID, item: { type: 'synthetic', delivery: 'steer',
    payload: { text: secret, metadata: { source: 'subagent', state: 'completed', childID: child } } } });
  await f.event('session.inbox.delivered', { sessionID: root, inboxID });
  const answer = '가'.repeat(1499) + '🔎\n  ' + '나'.repeat(1510) + '  ';
  const final = part('msg_answer');
  await f.event('session.text.ended', { ...final, text: answer });
  await f.event('session.step.ended', { ...final, finish: 'stop' });
  await f.execution(root, 'succeeded');

  const messages = [...new Map(speech(f).map(e => [e.step_id, e])).values()];
  assert.deepEqual(messages.map(e => e.speech.kind), ['say', 'say', 'report', 'answer', 'answer', 'answer']);
  assert.equal(messages[2].parent_step_id, tools(f)[0].step_id);
  const [first, second, third] = messages.slice(3);
  assert.deepEqual([second.step_id, third.step_id], [first.step_id + '-cont-2', first.step_id + '-cont-3']);
  assert.equal([first, second, third].map(e => e.speech.text).join(''), answer);
  assert.ok(speech(f).every(e => Array.from(e.speech.text).length <= 1500));
  assert.doesNotMatch(JSON.stringify(f.events), /private fixture/);
});

for (const [name, env] of Object.entries({
  labels: { AGENT_OFFICE_SHARE_LABELS: '0', AGENT_OFFICE_SHARE_SPEECH: '1', AGENT_OFFICE_SHARE_THINKING: '1' },
  speech: { AGENT_OFFICE_SHARE_SPEECH: '0', AGENT_OFFICE_SHARE_THINKING: '1' },
  defaults: {},
  optIn: { AGENT_OFFICE_SHARE_THINKING: '1' },
})) {
  test('privacy switches and provider-designated reasoning summaries: ' + name, async t => {
    const f = await fixture(t, env);
    await f.prompt();
    const id = part('msg_public');
    await f.event('session.reasoning.delta', { ...id, delta: secret });
    await f.event('session.reasoning.ended', { ...id, text: secret });
    await f.event('session.reasoning.ended', { ...id, ordinal: 1, text: secret, native: {
      reasoningDetails: [{ type: 'reasoning.text', text: secret }, { type: 'reasoning.summary', summary: '공'.repeat(210) }],
    } });
    await f.event('session.text.ended', { ...id, text: '공개 답변' });
    await f.event('session.step.ended', { ...id, finish: 'stop' });
    await f.execution(root, 'succeeded');
    assert.doesNotMatch(JSON.stringify(f.events), /private fixture/);
    if (name === 'labels' || name === 'speech') return assert.equal(speech(f).length, 0);
    const summaries = speech(f).filter(e => e.speech.kind === 'thinking');
    assert.deepEqual(summaries.map(e => e.speech.text), name === 'optIn' ? ['공'.repeat(199) + '…'] : []);
    assert.ok(speech(f).some(e => e.speech.kind === 'answer'));
  });
}

test('replays interleaved 2.3.2 text from a waiting leader and the delegated researcher', async t => {
  const f = await fixture(t, { AGENT_OFFICE_SHARE_THINKING: '1' });
  const capture = await readFile(new URL('./fixtures/v2.3.2-speech.jsonl', import.meta.url), 'utf8');
  const clock = t.mock.method(Date, 'now');
  for (const frame of capture.trim().split('\n').map(JSON.parse)) {
    clock.mock.mockImplementation(() => frame.created);
    await f.replay(frame);
  }
  const task = tools(f).find(e => e.tool_name === 'subagent');
  const latest = [...new Map(speech(f).map(e => [e.step_id, e])).values()];
  assert.deepEqual(latest.map(e => [e.speech.kind, e.parent_step_id, e.speech.text]), [
    ['say', task.step_id, '기준 자료를 확인하겠습니다.'],
    ['say', 'turn', '조사원의 보고를 기다립니다.'],
    ['report', task.step_id, '기준과 표본을 확인했습니다.'],
    ['answer', 'turn', '**판정**\n\n수율은 기준을 충족했습니다.'],
  ]);
  assert.deepEqual(turns(f), ['started', 'succeeded']);
  assert.doesNotMatch(JSON.stringify(f.events), /private fixture/);
});

for (const [event, status] of [['session.step.failed', 'failed'], ['session.execution.interrupted', 'cancelled']]) {
  test(event + ' closes a live child speech preview when its durable text end is missing', async t => {
    const f = await fixture(t);
    await f.prompt();
    const spawn = f.invoked('subagent', { agent: 'office-researcher', prompt: secret });
    await f.hooks['execute.before'](spawn);
    await f.hooks['execute.after']({ ...spawn, status: 'completed', result: { ...output, metadata: { sessionID: child, status: 'running' } } });
    const id = part('msg_partial', 0, child);
    let now = 10000;
    t.mock.method(Date, 'now', () => now);
    await f.event('session.text.started', id);
    now += 2000;
    await f.event('session.text.delta', { ...id, delta: '부분 기록' });
    assert.equal(speech(f).at(-1).speech.streaming, true);
    await f.event(event, id);
    const last = speech(f).at(-1);
    assert.equal(last.speech.streaming, false);
    assert.equal(last.speech.text, '부분 기록');
    assert.equal(last.speech.kind, 'say');
    assert.equal(last.status, status);
    assert.equal(last.parent_step_id, tools(f)[0].step_id);
  });
}
