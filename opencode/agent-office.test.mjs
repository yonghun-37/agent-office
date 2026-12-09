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
