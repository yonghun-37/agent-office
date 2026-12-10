import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';

// The private POST and public EventSource deliberately carry different content.
// Chat-only cases use the supported 2D fallback. The speaker animation case exercises WebGL.
const chatBrowser = { args: ['--disable-webgl'] };
const serverAddress = { host: '127.0.0.1', port: Number(process.env.AGENT_OFFICE_ASK_BROWSER_PORT || 0), strictPort: true, hmr: false };
const event = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
const answer = '## 판정\n\n**확인 완료**\n\n| 항목 | 수치 |\n| --- | --- |\n| WIP | 12 |\n\n<img src=x onerror="throw 1"> ![image](https://external.invalid/pixel)' + '\n\n긴 분석 근거를 정리합니다.'.repeat(40);

async function mockConversation(page, id, last_lot) {
  const row = { id, title: '테스트 대화', created: '2026-12-10T00:00:00Z', updated: '2026-12-10T00:01:00Z', last_lot };
  await page.route('**/conversations', route => route.fulfill({ json: { conversations: [row] } }));
  await page.route('**/conversations/' + id, route => route.fulfill({ json: { ...row,
    context: { used: 10, limit: 1000, auto_compacted: false } } }));
}

test('private answers support safe Markdown, mobile collapse, token reuse and public view', { timeout: 60000 }, async t => {
  const web = await createServer({ configFile: false, envDir: false, server: serverAddress });
  await web.listen();
  t.after(() => web.close());
  const browser = await chromium.launch(chatBrowser);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const run = 'opencode-' + 'f'.repeat(64);
  await mockConversation(page, 'ses_front', run);
  const turn = { schema_version: 1, event_id: 'public-turn', session_id: 'ses_front', run_id: run, seq: 1,
    occurred_at: '2026-12-08T00:00:00Z', agent_id: 'opencode', step_id: 'turn', parent_step_id: null,
    step_type: 'turn', status: 'started', label: '공개 작업 접수' };
  const todo = { ...turn, event_id: 'todo-report', seq: 2, step_id: 'todo', parent_step_id: 'turn',
    step_type: 'tool', tool_name: 'todowrite', tool_kind: 'catalog', status: 'succeeded',
    todo_progress: { total: 1, completed: 1 }, artifact: { kind: 'catalog', title: 'todowrite', items: ['인자 · todos'] } };
  const other = { ...turn, event_id: 'other-turn', session_id: 'other', run_id: 'other-lot', label: '별도 팀 질문' };
  await page.route('**/stream', route => route.fulfill({ contentType: 'text/event-stream', body:
    event('snapshot', { runs: [turn, other].map(step => ({ run_id: step.run_id, session_id: step.session_id, steps: step === turn ? [turn, todo] : [step] })), recent: [turn, todo, other] }) }));
  let enabled = true;
  await page.route('**/ask/config', route => route.fulfill({ json: { enabled } }));
  let submitted;
  await page.route('**/ask', async route => {
    submitted = { token: await route.request().headerValue('x-ask-token'), data: route.request().postDataJSON() };
    await route.fulfill({ contentType: 'text/event-stream', body: event('queued', { id: 'j1', position: 0 }) +
      event('started', { id: 'j1', session_id: 'ses_front', conversation_id: 'ses_front', run_id: run }) + event('answer', { text: answer }) + event('done', { status: 'completed' }) });
  });
  await page.goto(web.resolvedUrls.local[0]);
  await page.locator('#sheet-toggle[aria-expanded=false]').click();
  await page.locator('#ask-token').fill('test-token', { timeout: 5000 });
  const composer = page.locator('#ask-question');
  await composer.fill('비공개로');
  await composer.press('End');
  await composer.press('Shift+Enter');
  await page.keyboard.insertText('분석해 주세요');
  await composer.press('Enter');
  await page.locator('#ask-answer h2').waitFor();
  assert.deepEqual(submitted, { token: 'test-token', data: { question: '비공개로\n분석해 주세요' } });
  assert.equal(await page.locator('#ask-answer strong').textContent(), '확인 완료');
  assert.equal(await page.locator('#ask-answer td').count(), 2);
  assert.equal(await page.locator('#ask-answer img').count(), 0);
  assert.match(await page.locator('#ask-status').textContent(), /답변을 전달했습니다/);
  assert.match(await page.locator('#messages').textContent(), /공개 작업 접수/);
  assert.doesNotMatch(await page.locator('#messages').textContent(), /별도 팀 질문/);
  assert.match(await page.locator('#lot-caption').textContent(), /LOT-ffffffff/);
  const pinned = await page.locator('#chat-scroll').evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight);
  assert.ok(pinned <= 2, `final answer left ${pinned}px below the pinned reader`);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator('#ask-copy').click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), answer);
  const dimensions = await page.locator('#messenger').evaluate(el => ({
    width: el.clientWidth, content: el.scrollWidth,
    overflows: [...el.querySelectorAll('*')].filter(ch => ch.getBoundingClientRect().right > el.getBoundingClientRect().right).map(ch => [ch.tagName, ch.id, ch.clientWidth]),
  }));
  assert.ok(dimensions.content <= dimensions.width, JSON.stringify(dimensions));
  await page.locator('#ask-question').press('Escape');
  assert.ok(await page.locator('#messenger').isHidden());
  await page.locator('#sheet-toggle').click();
  await page.locator('#ask-thread').selectOption('');
  assert.ok(await page.locator('#ask-answer').isHidden());
  assert.match(await page.locator('#messages').textContent(), /별도 팀 질문/);
  assert.equal(await page.locator('[data-event=todo-report] .thread-link').textContent(), 'LOT-ffffffff');
  assert.match(await page.locator('[data-event=todo-report][data-kind=work] .message-text').textContent(), /할 일 목록 1건을 마쳤어요/);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#ask-question').waitFor();
  assert.ok(await page.locator('#ask-token').isHidden());
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('test-token')), false);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('agent-office.ask.token')), 'test-token');
  assert.doesNotMatch(await page.locator('body').textContent(), /비공개로\s+분석해 주세요|확인 완료/);
  enabled = false;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.message').first().waitFor();
  assert.ok(await page.locator('#ask-question').isHidden());
});

test('a rejected token can be corrected and a queued question cancelled before work starts', { timeout: 60000 }, async t => {
  let pending;
  let cancelToken;
  const web = await createServer({ configFile: false, envDir: false, server: serverAddress, plugins: [{
    name: 'ask-fixture', configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === '/ask/config') { res.end('{"enabled":true}'); return; }
        if (req.url === '/stream') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.end(event('snapshot', { runs: [], recent: [] }));
          return;
        }
        if (req.url === '/ask' && req.method === 'POST') {
          if (req.headers['x-ask-token'] !== 'accepted') { res.writeHead(401); res.end(); return; }
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write(event('queued', { id: 'pending', position: 2 }));
          pending = res;
          return;
        }
        if (req.url === '/ask/pending/cancel' && req.method === 'POST') {
          cancelToken = req.headers['x-ask-token'];
          pending.end(event('done', { status: 'cancelled' }));
          res.end('{}');
          return;
        }
        next();
      });
    },
  }] });
  await web.listen();
  t.after(() => web.close());
  const browser = await chromium.launch(chatBrowser);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await page.goto(web.resolvedUrls.local[0]);
  await page.locator('#sheet-toggle[aria-expanded=false]').click();
  await mockConversation(page, 'new-session', 'cancel-lot');
  await page.locator('#ask-token').fill('wrong');
  await page.locator('#ask-question').fill('대기 중 취소할 요청');
  await page.locator('#ask-send').click();
  await page.getByText('접속 토큰을 확인하고 다시 보내세요.').last().waitFor();
  assert.equal(await page.locator('#ask-question').inputValue(), '대기 중 취소할 요청');
  assert.equal(await page.evaluate(() => sessionStorage.length), 0);
  await page.locator('#ask-token').fill('accepted');
  await page.locator('#ask-send').click();
  await page.locator('#ask-status').filter({ hasText: '대기 순서 2번' }).waitFor();
  assert.ok(await page.locator('#ask-question').isDisabled());
  const cancel = await page.locator('#ask-cancel').boundingBox();
  const panel = await page.locator('#messenger').boundingBox();
  assert.ok(cancel.x >= panel.x && cancel.x + cancel.width <= panel.x + panel.width, JSON.stringify({ cancel, panel }));
  await page.locator('#ask-cancel').click();
  await page.locator('#ask-status').filter({ hasText: '요청을 취소했습니다.' }).waitFor();
  assert.equal(cancelToken, 'accepted');
  assert.ok(await page.locator('#ask-session').isHidden());
  assert.ok(await page.locator('#ask-question').isEnabled());

  await page.locator('#ask-question').fill('점검할 사항을 확인해 주세요.\n'.repeat(40));
  await page.locator('#ask-send').click();
  await page.locator('#ask-status').filter({ hasText: '대기 순서 2번' }).waitFor();
  pending.write(event('started', { id: 'pending', session_id: 'new-session', conversation_id: 'new-session', run_id: 'cancel-lot' }));
  await page.locator('#ask-session').waitFor();
  const scroll = page.locator('#chat-scroll');
  await scroll.evaluate(async el => {
    el.scrollTop = 0;
    // A composer resize can arrive in the same frame as the reader's scroll.
    el.style.height = (el.clientHeight - 5) + 'px';
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  pending.end(event('answer', { text: answer }) + event('done', { status: 'completed' }));
  await page.locator('#ask-status').filter({ hasText: '답변을 전달했습니다' }).waitFor();
  assert.equal(await scroll.evaluate(el => el.scrollTop), 0, 'a reader reviewing the question stays in place');
});

test('public speech streams safely into one foldable bubble and briefly animates its speaker', { timeout: 60000 }, async t => {
  const web = await createServer({ configFile: false, envDir: false, server: serverAddress });
  await web.listen();
  t.after(() => web.close());
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 930 }, reducedMotion: 'reduce' });
  await page.route('**/ask/config', route => route.fulfill({ json: { enabled: false } }));
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      constructor() { super(); window.testFeed = this; }
    };
  });
  await page.goto(web.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.testFeed);
  const turn = { schema_version: 1, event_id: 't1', session_id: 'ses', run_id: 'lot', seq: 1,
    occurred_at: '2026-12-08T00:00:00Z', agent_id: 'opencode', step_id: 'turn', parent_step_id: null,
    step_type: 'turn', status: 'started', label: '답변을 보여주세요.' };
  const feed = (type, data) => page.evaluate(([type, data]) => window.testFeed.dispatchEvent(new MessageEvent(type, {
    data: JSON.stringify(data),
  })), [type, data]);
  await feed('snapshot', { runs: [{ run_id: 'lot', steps: [turn] }], recent: [turn] });
  const fragment = { ...turn, step_id: 'speech-a', parent_step_id: 'turn', step_type: 'speech' };
  const delta = (seq, text, streaming) => feed('delta', { replay: false, event: {
    ...fragment, seq, event_id: 's' + seq, occurred_at: new Date(Date.parse(turn.occurred_at) + seq * 25).toISOString(),
    status: streaming ? 'running' : 'succeeded', speech: { text, streaming, kind: streaming ? 'say' : 'answer' },
  } });
  const long = '**요약**\n\n' + '수율 **확인**\n'.repeat(18) +
    '\n<img src=x onerror=alert(1)> ![사진](https://external.invalid/pixel)';
  await delta(2, long, true);
  const speaker = page.locator('.member-feedback[data-member=leader]');
  await page.waitForFunction(() => document.querySelector('.member-feedback[data-member=leader]')?.dataset.clip?.includes('talk'), null, { timeout: 4500 });
  assert.match(await speaker.textContent(), /요약/);
  const row = page.locator('#messages .message[data-member=leader]');
  await row.locator('.bubble strong').filter({ hasText: '요약' }).waitFor({ timeout: 3000 });
  const more = row.getByRole('button', { name: '더 보기', exact: true });
  await more.waitFor({ timeout: 3000 });
  assert.equal(await more.getAttribute('aria-expanded'), 'false');
  assert.match(await page.locator('#typing').textContent(), /리더 입력 중/);
  const height = await row.locator('.bubble').evaluate(el => el.clientHeight);
  await more.click();
  assert.ok(await row.locator('.bubble').evaluate(el => el.clientHeight) > height * 2);
  await delta(3, long + '\n\n최종 답변', false);
  assert.equal(await row.count(), 1);
  assert.equal(await row.locator('img').count(), 0);
  await row.getByRole('button', { name: '접기', exact: true }).waitFor();
  assert.match(await row.locator('.bubble').textContent(), /최종 답변/);
  assert.doesNotMatch(await page.locator('#typing').textContent(), /입력 중/);
  await page.waitForFunction(() => !document.querySelector('.member-feedback[data-member=leader]')?.dataset.clip?.includes('talk'), null, { timeout: 6500 });
});

test('asker sees one copy when the public team thread carries the same question and answer', async t => {
  const web = await createServer({ configFile: false, envDir: false, server: serverAddress });
  await web.listen();
  t.after(() => web.close());
  const browser = await chromium.launch(chatBrowser);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 930 }, reducedMotion: 'reduce' });
  const question = '안녕?', reply = '**안녕하세요!**';
  const turn = { schema_version: 1, run_id: 'greeting-lot', session_id: 'greeting-session', agent_id: 'opencode',
    event_id: 'greeting-question', seq: 1, step_id: 'turn', step_type: 'turn', status: 'started',
    label: question, occurred_at: '2026-12-08T00:00:00Z' };
  await mockConversation(page, turn.session_id, turn.run_id);
  const spoken = { ...turn, event_id: 'greeting-reply', seq: 2, step_id: 'speech-1', parent_step_id: 'turn',
    step_type: 'speech', status: 'succeeded', speech: { kind: 'answer', text: reply } };
  await page.route('**/stream', route => route.fulfill({ contentType: 'text/event-stream', body:
    event('snapshot', { runs: [{ run_id: turn.run_id, session_id: turn.session_id, steps: [turn, spoken] }], recent: [] }) }));
  await page.route('**/ask/config', route => route.fulfill({ json: { enabled: true, token_required: false } }));
  await page.route('**/ask', route => route.fulfill({ contentType: 'text/event-stream', body:
    event('started', { id: 'job', session_id: turn.session_id, conversation_id: turn.session_id, run_id: turn.run_id }) + event('answer', { text: reply }) + event('done', { status: 'completed' }) }));
  await page.goto(web.resolvedUrls.local[0]);
  await page.locator('#ask-question').fill(question);
  await page.locator('#ask-send').click();
  await page.locator('#ask-copy').waitFor();
  await page.locator('#messages .speech-body').waitFor();
  assert.equal(await page.locator('#chat-scroll').getByText(question, { exact: true }).filter({ visible: true }).count(), 1);
  assert.equal(await page.locator('#chat-scroll').getByText('안녕하세요!', { exact: true }).filter({ visible: true }).count(), 1);
  assert.equal(await page.locator('#ask-copy').isEnabled(), true);
});

test('follow-ups use the selected conversation after reload and 새 대화 starts a fresh session', { timeout: 60000 }, async t => {
  const web = await createServer({ configFile: false, envDir: false, server: serverAddress });
  await web.listen();
  t.after(() => web.close());
  const browser = await chromium.launch(chatBrowser);
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  const conversations = new Map();
  const prompts = [];
  await page.route('**/stream', route => route.fulfill({ contentType: 'text/event-stream',
    body: event('snapshot', { runs: [], recent: [] }) }));
  await page.route('**/ask/config', route => route.fulfill({ json: { enabled: true, token_required: false } }));
  await page.route('**/conversations', route => route.fulfill({ json: { conversations: [...conversations.values()].reverse() } }));
  await page.route('**/conversations/*', route => {
    const id = new URL(route.request().url()).pathname.split('/').pop();
    return route.fulfill({ status: conversations.has(id) ? 200 : 404, json: conversations.get(id) ?? {} });
  });
  await page.route('**/ask', route => {
    const data = route.request().postDataJSON();
    const id = data.conversation_id ?? 'ses_browser_' + (conversations.size + 1);
    const run = 'opencode-' + String(prompts.length + 1).repeat(64);
    if (data.conversation_id && !conversations.has(id)) return route.fulfill({ status: 404, json: {} });
    prompts.push({ question: data.question, requested: data.conversation_id, id });
    conversations.set(id, { id, title: conversations.get(id)?.title ?? data.question, last_lot: run,
      created: '2026-12-10T00:00:00Z', updated: '2026-12-10T00:01:00Z',
      context: { used: 8100, limit: 10000, auto_compacted: false } });
    return route.fulfill({ contentType: 'text/event-stream', body:
      event('queued', { id: 'job-' + prompts.length, position: 0 }) +
      event('started', { id: 'job-' + prompts.length, conversation_id: id, session_id: id, run_id: run }) +
      event('answer', { text: '응답 ' + prompts.length }) + event('done', { status: 'completed' }) });
  });
  await page.goto(web.resolvedUrls.local[0]);
  const send = async (question, count) => {
    await page.locator('#ask-question').fill(question);
    await page.locator('#ask-send').click();
    await page.locator('#ask-answer').getByText('응답 ' + count, { exact: true }).waitFor();
  };
  await send('첫 질문', 1);
  await page.locator('#ask-conversation option:checked').filter({ hasText: '첫 질문' }).waitFor({ state: 'attached' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#ask-conversation')?.value === 'ses_browser_1');
  await send('이어서 질문', 2);
  await page.locator('#ask-new').click();
  assert.equal(prompts.length, 2);
  await send('다른 주제', 3);
  await page.locator('#ask-conversation').selectOption('ses_browser_1');
  await send('원래 대화 재개', 4);
  assert.deepEqual(prompts.map(p => [p.requested, p.id]), [
    [undefined, 'ses_browser_1'], ['ses_browser_1', 'ses_browser_1'],
    [undefined, 'ses_browser_2'], ['ses_browser_1', 'ses_browser_1'],
  ]);
});
