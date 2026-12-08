import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';

// The private POST and public EventSource deliberately carry different content.
const event = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
const answer = '## 판정\n\n**확인 완료**\n\n| 항목 | 수치 |\n| --- | --- |\n| WIP | 12 |\n\n<img src=x onerror="throw 1"> ![image](https://external.invalid/pixel)' + '\n\n긴 분석 근거를 정리합니다.'.repeat(40);

test('private answers support safe Markdown, mobile collapse, token reuse and public view', { timeout: 60000 }, async t => {
  const web = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0 } });
  await web.listen();
  t.after(() => web.close());
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const run = 'opencode-' + 'f'.repeat(64);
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
      event('started', { id: 'j1', session_id: 'ses_front' }) + event('answer', { text: answer }) + event('done', { status: 'completed' }) });
  });
  await page.goto(web.resolvedUrls.local[0]);
  await page.locator('#sheet-toggle[aria-expanded=false]').click();
  await page.locator('#ask-token').fill('test-token', { timeout: 5000 });
  await page.locator('#ask-question').fill('비공개로 분석해 주세요');
  await page.locator('#ask-send').click();
  await page.locator('#ask-answer h2').waitFor();
  assert.deepEqual(submitted, { token: 'test-token', data: { question: '비공개로 분석해 주세요' } });
  assert.equal(await page.locator('#ask-answer strong').textContent(), '확인 완료');
  assert.equal(await page.locator('#ask-answer td').count(), 2);
  assert.equal(await page.locator('#ask-answer img').count(), 0);
  assert.match(await page.locator('#ask-status').textContent(), /세션 종료/);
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
  assert.equal(await page.locator('[data-event=todo-report] .attachment strong').textContent(), '할 일 목록');
  await page.reload();
  await page.locator('#ask-question').waitFor();
  assert.ok(await page.locator('#ask-token').isHidden());
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('test-token')), false);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('agent-office.ask.token')), 'test-token');
  assert.doesNotMatch(await page.locator('body').textContent(), /비공개로 분석해 주세요|확인 완료/);
  enabled = false;
  await page.reload();
  await page.locator('.message').first().waitFor();
  assert.ok(await page.locator('#ask-question').isHidden());
});

test('a rejected token can be corrected and a queued question cancelled before work starts', { timeout: 60000 }, async t => {
  let pending;
  let cancelToken;
  const web = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0 }, plugins: [{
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
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await page.goto(web.resolvedUrls.local[0]);
  await page.locator('#sheet-toggle[aria-expanded=false]').click();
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
  pending.write(event('started', { id: 'pending', session_id: 'new-session' }));
  await page.locator('#ask-session').waitFor();
  const scroll = page.locator('#chat-scroll');
  await scroll.evaluate(el => { el.scrollTop = 0; });
  pending.end(event('answer', { text: answer }) + event('done', { status: 'completed' }));
  await page.locator('#ask-status').filter({ hasText: '세션 종료' }).waitFor();
  assert.equal(await scroll.evaluate(el => el.scrollTop), 0, 'a reader reviewing the question stays in place');
});
