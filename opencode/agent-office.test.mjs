import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { setImmediate as nextTick } from 'node:timers/promises';
import plugin from './agent-office.ts';

const manifest = JSON.parse(await readFile(new URL('../poc/web/public/manifest.json', import.meta.url), 'utf8'));
const session = 'ses_12345678abcdefghij';
const user = 'msg_12345678abcdefghij';
const assistant = 'msg_98765432abcdefghij';
const model = { providerID: 'test-provider', modelID: 'test-model' };
const privateText = 'private fixture';

async function fixture(t, env = {}, transport = async () => new Response('{}')) {
  const previous = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith('AGENT_OFFICE_')));
  for (const key of Object.keys(previous)) delete process.env[key];
  Object.assign(process.env, env);
  t.after(() => {
    for (const key of Object.keys(env)) delete process.env[key];
    Object.assign(process.env, previous);
  });
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url: String(url), event: JSON.parse(options.body) });
    return transport(url, options);
  });
  const hooks = await plugin({});
  const event = (type, properties) => hooks.event?.({ event: { type, properties } });
  async function created(id = session, parentID) {
    await event('session.created', { info: {
      id, parentID, directory: '/scratch', projectID: 'project', version: '1.19.6',
      title: privateText, time: { created: 1, updated: 1 },
    } });
  }
  async function prompt(sessionID = session, id = user) {
    const message = { role: 'user', id, sessionID, model, agent: 'build', time: { created: 1 } };
    const part = { type: 'text', id: 'prt_prompt', sessionID, messageID: id, text: privateText };
    await hooks['chat.message']?.({ sessionID }, { message, parts: [part] });
    await event('message.updated', { info: message });
    await event('message.part.updated', { part });
    return id;
  }
  async function assistantMessage(sessionID = session, parentID = user, id = assistant, fields = {}) {
    await event('message.updated', { info: {
      role: 'assistant', sessionID, parentID, id, ...model, mode: 'build', cost: 0,
      path: { cwd: '/scratch', root: '/scratch' }, time: { created: 2 },
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, ...fields,
    } });
  }
  function part(fields, sessionID = session, messageID = assistant) {
    return event('message.part.updated', { part: { id: 'prt_' + fields.type, sessionID, messageID, ...fields } });
  }
  function before(tool, args = {}, callID = 'call_1', sessionID = session) {
    return hooks['tool.execute.before']?.({ sessionID, callID, tool }, { args });
  }
  function after(tool, result, args = {}, callID = 'call_1', sessionID = session) {
    return hooks['tool.execute.after']?.({ sessionID, callID, tool, args }, result);
  }
  async function idle(sessionID = session) {
    await event('session.status', { sessionID, status: { type: 'idle' } });
    await event('session.idle', { sessionID });
  }
  async function events() {
    // The transport resolves in microtasks. Give the queued writer one event-loop turn.
    await nextTick();
    return requests.map(({ event }) => event);
  }
  return { hooks, requests, created, prompt, assistantMessage, part, before, after, idle, event, events };
}

const toolEvents = events => events.filter(event => event.step_type === 'tool');
const statuses = events => events.map(event => event.status);

test('one user message opens one LOT and streams tool execution before the final report', async t => {
  const f = await fixture(t);
  await f.created();
  await f.prompt();
  await f.assistantMessage();
  await f.part({ type: 'reasoning', text: privateText, time: { start: 3 } });
  await f.before('bash', { command: privateText });
  const started = await f.events();
  assert.equal(started[0].step_type, 'turn');
  assert.equal(started[0].status, 'started');
  assert.equal(started[0].stage, 1);
  assert.ok(started.some(event => event.step_type === 'thinking' && event.label === '질문 해석' && event.stage === 1));
  assert.deepEqual(statuses(toolEvents(started)), ['started']);
  assert.ok(!started.some(event => event.step_type === 'answer'));

  const output = 'private fixture output';
  const result = { title: privateText, output, metadata: { output, exit: 0 } };
  await f.after('bash', result, { command: privateText });
  await f.part({ type: 'tool', callID: 'call_1', tool: 'bash', state: {
    ...result, status: 'completed', input: { command: privateText }, time: { start: 3, end: 4 },
  } });
  assert.deepEqual(statuses(toolEvents(await f.events())), ['started', 'succeeded']);
  await f.part({ type: 'text', text: privateText, time: { start: 5 } });
  await f.idle();
  const events = await f.events();
  const calls = toolEvents(events);
  assert.equal(calls[0].step_id, calls[1].step_id);
  assert.equal(calls[0].tool_call_id, 'call_1');
  assert.equal(calls[0].tool_kind, 'sql');
  assert.match(JSON.stringify(calls[0].artifact.items), /command/);
  assert.match(calls[1].summary, new RegExp(String(output.length)));
  assert.deepEqual(statuses(events.filter(event => event.step_type === 'answer')), ['started', 'succeeded']);
  assert.deepEqual(statuses(events.filter(event => event.step_type === 'turn')), ['started', 'succeeded']);
  assert.equal(events.at(-1).stage, 7);
  assert.ok(events.every(event => event.agent_id === 'opencode' && event.session_id === session &&
    event.run_id === events[0].run_id && event.schema_version === 1 && Number.isFinite(Date.parse(event.occurred_at))));
  assert.equal(new Set(events.map(event => event.event_id)).size, events.length);
  assert.ok(f.requests.every(req => req.url === 'http://127.0.0.1:8790/events'));
  assert.doesNotMatch(JSON.stringify(events), /private fixture|"kind":"verdict"/);
});

test('tool state error without an after hook can be followed by a successful answer', async t => {
  const f = await fixture(t);
  await f.prompt();
  await f.assistantMessage();
  await f.before('read', { filePath: privateText });
  await f.part({ type: 'tool', callID: 'call_1', tool: 'read', state: {
    status: 'error', input: { filePath: privateText }, error: privateText, time: { start: 3, end: 4 },
  } });
  await f.idle();
  const events = await f.events();
  assert.deepEqual(statuses(toolEvents(events)), ['started', 'failed']);
  assert.equal(events.at(-1).status, 'succeeded');
  assert.doesNotMatch(JSON.stringify(events), /private fixture/);
});

for (const [name, status] of [['MessageAbortedError', 'cancelled'], ['UnknownError', 'failed']]) {
  test(name + ' closes the turn once even when idle arrives afterward', async t => {
    const f = await fixture(t);
    await f.prompt();
    await f.assistantMessage();
    await f.before('bash', { command: privateText });
    await f.event('session.error', { sessionID: session, error: { name, data: { message: privateText } } });
    await f.idle();
    const events = await f.events();
    assert.deepEqual(statuses(events.filter(event => event.step_type === 'turn')), ['started', status]);
    assert.doesNotMatch(JSON.stringify(events), /private fixture/);
  });
}

test('child tools share the parent LOT even if both sessions use the same tool call ID', async t => {
  const f = await fixture(t);
  const child = 'ses_child';
  await f.created();
  await f.prompt();
  await f.assistantMessage();
  await f.before('task');
  await f.created(child, session);
  await f.prompt(child, 'msg_child_user');
  await f.assistantMessage(child, 'msg_child_user', 'msg_child_assistant');
  await f.before('glob', { pattern: privateText }, 'call_1', child);
  await f.after('glob', { output: privateText, title: privateText, metadata: {} }, {}, 'call_1', child);
  await f.idle(child);
  assert.deepEqual(statuses((await f.events()).filter(event => event.step_type === 'turn')), ['started']);
  await f.after('task', { output: privateText, title: privateText, metadata: {} });
  await f.idle();
  const events = await f.events();
  const tools = toolEvents(events);
  assert.deepEqual(tools.map(event => [event.tool_name, event.status]), [
    ['task', 'started'], ['glob', 'started'], ['glob', 'succeeded'], ['task', 'succeeded'],
  ]);
  assert.notEqual(tools[0].step_id, tools[1].step_id);
  assert.ok(events.every(event => event.session_id === session && event.run_id === events[0].run_id));
  assert.equal(events.at(-1).status, 'succeeded');
});

test('successive prompts sharing a long ID prefix produce distinct LOTs in one session', async t => {
  const f = await fixture(t);
  for (const suffix of ['a', 'b']) {
    await f.prompt(session, 'msg_1234567890abcdefghij' + suffix);
    await f.idle();
  }
  const turns = (await f.events()).filter(event => event.step_type === 'turn');
  assert.deepEqual(statuses(turns), ['started', 'succeeded', 'started', 'succeeded']);
  assert.notEqual(turns[0].run_id, turns[2].run_id);
});

test('built-ins and MCP names resolve to installed stations, leaving a genuinely unknown tool unclassified', async t => {
  const f = await fixture(t);
  await f.hooks.config?.({ mcp: { warehouse: { type: 'remote', url: 'http://example.invalid/mcp' } } });
  const cases = {
    read: 'library', glob: 'catalog', grep: 'catalog', list: 'catalog', bash: 'terminal',
    edit: 'structure', write: 'structure', patch: 'structure', apply_patch: 'structure',
    webfetch: 'library', websearch: 'library', todowrite: 'catalog', todoread: 'catalog', task: 'structure',
    warehouse_clickhouse: 'terminal', warehouse_catalog_query: 'catalog', warehouse_query: 'terminal',
    warehouse_ping: 'catalog', alien: undefined,
  };
  await f.prompt();
  await f.assistantMessage();
  for (const name of Object.keys(cases)) await f.before(name, {}, 'call_' + name);
  const routes = Object.fromEntries(toolEvents(await f.events()).map(event => [event.tool_name,
    manifest.stations.find(station => station.tool_kinds.includes(event.tool_kind))?.id]));
  assert.deepEqual(routes, cases);
});

test('ordered regex and glob map rules override built-ins; custom kinds retain their public name', async t => {
  const f = await fixture(t, { AGENT_OFFICE_TOOL_KIND_MAP: JSON.stringify([
    { pattern: 're:^BAS[H]$', tool_kind: 'glossary', label: '승인 도구' },
    { pattern: 'B*', tool_kind: 'rag' },
    { pattern: 'r?ad', tool_kind: 'custom-stage', label: '코드 확인' },
  ]) });
  await f.prompt();
  await f.before('bash');
  await f.before('read', {}, 'call_2');
  const [bash, read] = toolEvents(await f.events());
  assert.equal(bash.tool_kind, 'glossary');
  assert.equal(bash.label, '승인 도구');
  assert.equal(read.tool_kind, undefined);
  assert.equal(read.tool_name, 'read');
  assert.equal(read.label, '코드 확인');
});

test('MCP application errors keep their failed status and disclose only keys and output size', async t => {
  const f = await fixture(t);
  await f.prompt();
  await f.assistantMessage();
  const args = { query: "SELECT * FROM private_table WHERE id = 'private fixture'" };
  await f.before('warehouse_query', args);
  await f.after('warehouse_query', { content: [{ type: 'text', text: privateText }], isError: true }, args);
  await f.part({ type: 'tool', tool: 'warehouse_query', callID: 'call_1', state: {
    status: 'completed', input: args, output: privateText, title: privateText, metadata: {}, time: { start: 3, end: 4 },
  } });
  const calls = toolEvents(await f.events());
  assert.deepEqual(statuses(calls), ['started', 'failed']);
  assert.match(JSON.stringify(calls[0].artifact.items), /query/);
  assert.doesNotMatch(JSON.stringify(calls), /SELECT|private fixture|private_table/);
});

test('a stalled collector and a rejected fetch leave tool hooks usable', { timeout: 2000 }, async t => {
  const pending = Promise.withResolvers();
  const f = await fixture(t, { AGENT_OFFICE_COLLECTOR_URL: 'http://collector.invalid/' },
    async () => { await pending.promise; throw new Error('collector down'); });
  try {
    await f.prompt();
    await f.before('glob');
    await f.after('glob', { output: '', title: '', metadata: {} });
    await f.idle();
    await nextTick();
    assert.ok(f.requests.length > 0);
    assert.ok(f.requests.every(req => req.url === 'http://collector.invalid/events'));
  } finally {
    pending.resolve();
  }
  await nextTick();
  await f.prompt(session, 'msg_another');
  await f.idle();
  assert.equal((await f.events()).at(-1).status, 'succeeded');
});

test('disabling the plugin sends no collector requests', async t => {
  const f = await fixture(t, { AGENT_OFFICE_ENABLED: 'false' });
  await f.prompt();
  await f.before('bash');
  await f.idle();
  assert.deepEqual(await f.events(), []);
});

test('opt-in SQL and result previews preserve filter redaction', async t => {
  const f = await fixture(t, {
    AGENT_OFFICE_INCLUDE_SQL_TEXT: 'true',
    AGENT_OFFICE_INCLUDE_RESULT_PREVIEW: 'true',
  });
  await f.prompt();
  const args = { query: "SELECT amount FROM invoices WHERE account = 'private fixture' -- private fixture" };
  await f.before('warehouse_query', args);
  await f.after('warehouse_query', {
    title: 'ignored', metadata: {}, output: 'summary password=private fixture',
  }, args);
  const [start, done] = toolEvents(await f.events());
  assert.match(start.artifact.sql, /SELECT amount FROM invoices/);
  assert.match(done.summary, /summary/);
  assert.doesNotMatch(JSON.stringify([start, done]), /private fixture/);
});

test('a burst during a stalled request has bounded backlog and the sender accepts later work', async t => {
  const pending = Promise.withResolvers();
  const f = await fixture(t, {}, async () => {
    await pending.promise;
    return new Response('{}');
  });
  try {
    await f.prompt();
    for (let n = 0; n < 1024; n++) {
      const id = 'call_' + n;
      await f.before('glob', {}, id);
      await f.after('glob', { title: '', output: '', metadata: {} }, {}, id);
    }
    await nextTick();
    assert.equal(f.requests.length, 1);
  } finally {
    pending.resolve();
  }
  const flushed = await f.events();
  assert.ok(flushed.length > 1 && flushed.length < 1024);
  await f.idle();
  assert.equal((await f.events()).at(-1).status, 'succeeded');
});

test('opencode explicit subtask hooks use the part ID while the stored part has another call ID', async t => {
  const f = await fixture(t);
  await f.prompt();
  await f.assistantMessage();
  const fields = { type: 'tool', tool: 'task', id: 'prt_explicit', callID: 'call_explicit' };
  const args = { prompt: privateText, description: privateText, subagent_type: 'explore' };
  await f.part({ ...fields, state: { status: 'running', input: args, time: { start: 3 } } });
  await f.before('task', args, fields.id);
  // runSubtask can invoke after with undefined and persist the real error afterward.
  await f.after('task', undefined, args, fields.id);
  await f.part({ ...fields, state: { status: 'error', input: args, error: privateText, time: { start: 3, end: 4 } } });
  const calls = toolEvents(await f.events());
  assert.deepEqual(statuses(calls), ['started', 'failed']);
  assert.equal(calls[0].step_id, calls[1].step_id);
});

test('task_id reattaches an existing child session to the current parent LOT', async t => {
  const f = await fixture(t);
  await f.created();
  await f.prompt();
  await f.before('task');
  const child = 'ses_reused';
  await f.created(child, session);
  await f.after('task', { title: '', metadata: { sessionId: child }, output: '' });
  await f.idle();
  const second = await f.prompt(session, 'msg_next_turn');
  await f.assistantMessage(session, second, 'msg_next_assistant');
  await f.before('task', { task_id: child }, 'call_resume');
  await f.prompt(child, 'msg_new_child');
  await f.before('grep', { pattern: privateText }, 'call_grep', child);
  await f.after('grep', { title: '', output: '', metadata: {} }, {}, 'call_grep', child);
  await f.idle(child);
  await f.after('task', { title: '', output: '', metadata: {} }, { task_id: child }, 'call_resume');
  await f.idle();
  const events = await f.events();
  const turns = events.filter(event => event.step_type === 'turn');
  assert.deepEqual(statuses(turns), ['started', 'succeeded', 'started', 'succeeded']);
  const grep = toolEvents(events).filter(event => event.tool_name === 'grep');
  assert.deepEqual(statuses(grep), ['started', 'succeeded']);
  assert.ok(grep.every(event => event.session_id === session && event.run_id === turns[2].run_id));
});

test('an interrupted assistant persisted with MessageAbortedError closes before idle', async t => {
  const f = await fixture(t);
  await f.prompt();
  await f.assistantMessage(session, user, assistant, {
    time: { created: 2, completed: 3 }, error: { name: 'MessageAbortedError', data: { message: privateText } },
  });
  await f.idle();
  const turns = (await f.events()).filter(event => event.step_type === 'turn');
  assert.deepEqual(statuses(turns), ['started', 'cancelled']);
});

test('a nonzero bash exit remains failed after opencode persists a completed tool part', async t => {
  const f = await fixture(t);
  await f.prompt();
  await f.assistantMessage();
  const args = { command: privateText };
  const result = { output: privateText, title: privateText, metadata: { exit: 1 } };
  await f.before('bash', args);
  await f.after('bash', result, args);
  await f.part({ type: 'tool', tool: 'bash', callID: 'call_1',
    state: { status: 'completed', input: args, ...result, time: { start: 3, end: 4 } } });
  assert.deepEqual(statuses(toolEvents(await f.events())), ['started', 'failed']);
});

test('a prompt arriving mid-call keeps late results and reused call IDs on the correct LOT', async t => {
  const f = await fixture(t);
  await f.prompt();
  await f.assistantMessage();
  await f.before('read', { filePath: privateText });
  const second = await f.prompt(session, 'msg_overlapping_user');
  await f.after('read', { title: '', output: 'one', metadata: {} });
  await f.assistantMessage(session, user, assistant, { finish: 'tool-calls', time: { created: 2, completed: 4 } });
  await f.assistantMessage(session, second, 'msg_overlapping_assistant');
  await f.before('read', { filePath: privateText });
  await f.after('read', { title: '', output: 'second', metadata: {} });
  await f.idle();

  const events = await f.events();
  const [firstLot, secondLot] = events.filter(event => event.step_type === 'turn' && event.status === 'started')
    .map(event => event.run_id);
  assert.ok(firstLot && secondLot && firstLot !== secondLot);
  const first = events.filter(event => event.run_id === firstLot);
  const last = events.filter(event => event.run_id === secondLot);
  assert.deepEqual(statuses(toolEvents(first)), ['started', 'succeeded']);
  assert.deepEqual(statuses(toolEvents(last)), ['started', 'succeeded']);
  assert.match(toolEvents(first)[1].summary, /3자/);
  assert.match(toolEvents(last)[1].summary, /6자/);
  assert.deepEqual(statuses(first.filter(event => event.step_type === 'turn')), ['started', 'cancelled']);
  assert.deepEqual(statuses(last.filter(event => event.step_type === 'turn')), ['started', 'succeeded']);
});

test('assistant preambles before a tool never become the final report', async t => {
  const f = await fixture(t);
  await f.prompt();
  await f.assistantMessage();
  await f.part({ type: 'text', text: 'Let me look this up.', time: { start: 3, end: 4 } });
  await f.before('glob');
  await f.after('glob', { output: '', title: '', metadata: {} });
  await f.assistantMessage(session, user, assistant, { finish: 'tool-calls', time: { created: 2, completed: 5 } });
  assert.deepEqual((await f.events()).filter(event => event.step_type === 'answer'), []);
  const final = 'msg_report';
  await f.assistantMessage(session, user, final);
  await f.part({ type: 'text', text: privateText, time: { start: 6 } }, session, final);
  await f.assistantMessage(session, user, final, { finish: 'stop', time: { created: 6, completed: 7 } });
  await f.idle();
  const events = await f.events();
  const steps = events.map(event => event.step_type);
  assert.ok(steps.indexOf('answer') > steps.lastIndexOf('tool'));
  assert.deepEqual(statuses(events.filter(event => event.step_type === 'answer')), ['started', 'succeeded']);
});

test('provider call IDs are scoped to each assistant message within a LOT', async t => {
  const f = await fixture(t);
  await f.prompt();
  for (const messageID of ['msg_first', 'msg_second']) {
    await f.assistantMessage(session, user, messageID);
    await f.before('glob');
    await f.after('glob', { output: '', title: '', metadata: {} });
  }
  const calls = toolEvents(await f.events());
  assert.deepEqual(statuses(calls), ['started', 'succeeded', 'started', 'succeeded']);
  assert.notEqual(calls[0].step_id, calls[2].step_id);
});

test('MCP uses the sanitized server prefix while mapping rules can use the configured server name', async t => {
  const f = await fixture(t, { AGENT_OFFICE_TOOL_KIND_MAP: JSON.stringify([
    { pattern: 'tools.dev:ping', tool_kind: 'rag' },
  ]) });
  await f.hooks.config({ mcp: { 'tools.dev': { type: 'local', command: ['fixture'] } } });
  await f.prompt();
  await f.before('tools_dev_ping');
  await f.before('tools_dev_health', {}, 'call_2');
  assert.deepEqual(toolEvents(await f.events()).map(call => call.tool_kind), ['rag', 'catalog']);
});

test('a turn ending while the send queue is full still reports completion when delivery resumes', async t => {
  const pending = Promise.withResolvers();
  const f = await fixture(t, {}, async () => {
    await pending.promise;
    return new Response('{}');
  });
  try {
    await f.prompt();
    for (let i = 0; i < 256; i++) await f.before('glob', {}, 'call_' + i);
    await f.idle();
    await nextTick();
  } finally {
    pending.resolve();
  }
  const events = await f.events();
  assert.equal(events.at(-1).step_type, 'turn');
  assert.equal(events.at(-1).status, 'succeeded');
});

test('an interrupted explicit subtask closes the LOT without a report', async t => {
  const f = await fixture(t);
  await f.prompt();
  await f.assistantMessage();
  const fields = { type: 'tool', tool: 'task', id: 'prt_shell', callID: 'call_task' };
  await f.part({ ...fields, state: { status: 'running', input: {}, time: { start: 3 } } });
  await f.before('task', {}, fields.id);
  await f.assistantMessage(session, user, assistant, { finish: 'tool-calls', time: { created: 2, completed: 4 } });
  await f.part({ ...fields, state: { status: 'error', error: 'Cancelled', input: {}, time: { start: 3, end: 4 } } });
  await f.idle();
  const events = await f.events();
  assert.deepEqual(statuses(toolEvents(events)), ['started', 'cancelled']);
  assert.deepEqual(statuses(events.filter(event => event.step_type === 'turn')), ['started', 'cancelled']);
  assert.ok(!events.some(event => event.step_type === 'answer'));
});
