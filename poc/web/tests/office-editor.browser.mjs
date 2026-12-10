import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const poc = join(repo, 'poc');
const collectorUrl = 'http://127.0.0.1:8905';

test('decorate, navigate, save and synchronize an office layout', { timeout: 240_000 }, async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'au-office-editor-'));
  const layoutFile = join(scratch, 'office-layout.json');
  const service = spawn(join(poc, '.venv/bin/python'), [
    '-m', 'uvicorn', 'collector.app:app', '--host', '127.0.0.1', '--port', '8905', '--timeout-graceful-shutdown', '2',
  ], { cwd: poc, stdio: ['ignore', 'ignore', 'pipe'], env: {
    ...process.env, AGENT_OFFICE_DATA_DIR: scratch, AGENT_OFFICE_DISABLE_DOTENV: '1', AGENT_OFFICE_UI_EDIT: '1', AGENT_OFFICE_LAYOUT: layoutFile,
    AGENT_OFFICE_ACTIVITY_MAP: join(repo, 'opencode/activity-map.example.json'),
    AGENT_OFFICE_TEAM_ROSTER: join(scratch, 'roster.json'), AGENT_OFFICE_OFFICE_CONFIG: join(scratch, 'config.json'),
    AGENT_OFFICE_OPENCODE_URL: '',
  } });
  const exited = new Promise(resolve => service.once('close', resolve));
  let browser, web;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      service.kill();
      await Promise.allSettled([exited, web?.close()]);
      await rm(scratch, { recursive: true, force: true });
    }
  });
  await new Promise((resolve, reject) => {
    let startup = '';
    service.stderr.on('data', chunk => {
      startup += chunk;
      if (startup.includes('Uvicorn running on ' + collectorUrl)) resolve();
    });
    service.on('error', reject);
    service.on('exit', () => reject(Error(startup)));
  });
  web = await createServer({
    root: join(poc, 'web'), configFile: false, envDir: false, cacheDir: join(scratch, 'vite-cache'), logLevel: 'error',
    server: { host: '127.0.0.1', port: 8906, strictPort: true, hmr: false, proxy:
      Object.fromEntries(['/stream', '/team', '/ask', '/office', '/studio', '/events'].map(path => [path, { target: collectorUrl, changeOrigin: false }])) },
  });
  await web.listen();
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });
  const errors = [];
  const consoleErrors = [];
  context.on('page', page => {
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  });
  const definitions = await (await context.request.get(collectorUrl + '/studio/activities')).json();
  const initialActivity = definitions.activities.find(activity => activity.id === 'validation');
  assert.ok(initialActivity);
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const open = async page => {
    await page.goto(web.resolvedUrls.local[0] + '?debug=layout', {waitUntil:'domcontentloaded'});
    try {
      await page.locator('#editor-toggle').click({timeout:45_000});
      await page.locator('#editor-drawer:not([hidden]) .ed-tabs button').first().waitFor({state:'attached', timeout:45_000});
    } catch (error) {
      throw Error([error.message, await page.locator('body').innerText(), ...errors, ...consoleErrors].join(' · '), {cause:error});
    }
    await page.addStyleTag({ content: '.layout-debug, .layout-debug-legend { display:none !important; }' });
  };
  await open(page);
  const drawer = page.locator('#editor-drawer');
  const button = text => drawer.getByRole('button', {name:text, exact:true});
  const field = text => drawer.getByLabel(text);
  const status = drawer.locator('.ed-status');
  const screenshotDir = process.env.AGENT_OFFICE_SCREENSHOTS;
  async function capture(name) {
    if (!screenshotDir) return;
    await mkdir(screenshotDir, {recursive:true});
    await page.screenshot({path:join(screenshotDir, 'au-' + name + '.png')});
  }
  async function project(x, z) {
    const point = await page.evaluate(([x,z]) => window.officeFloorPoint(x,z), [x,z]);
    const rect = await page.locator('#viewport').boundingBox();
    assert.ok(point.x > rect.x && point.x < rect.x+rect.width && point.y > rect.y && point.y < rect.y+rect.height,
      'Floor point should be in the current camera view: ' + JSON.stringify({x,z,point,rect}));
    return point;
  }
  async function zoomToMachine(x, z) {
    const target = await project(x, z);
    await page.mouse.move(target.x, target.y);
    await page.mouse.wheel(0, -360);
    await page.waitForFunction(() => parseInt(document.querySelector('#zoom-level').textContent) > 150);
  }
  async function setWidth(width) {
    await field('폭 (m)').fill(String(width));
    await button('크기 적용').click();
  }
  async function accept(message) {
    const failure = await status.textContent();
    assert.equal(await status.evaluate(el => el.classList.contains('error')), false, message + ': ' + failure);
  }
  async function postStep(kind, status) {
    const id = 'editor-' + kind + '-' + status;
    const response = await page.request.post(collectorUrl + '/events', { data:{
      schema_version:1, event_id:id, run_id:'editor-live', session_id:'editor-live', agent_id:'query',
      step_type:kind, step_id:kind, status, occurred_at:new Date().toISOString(),
      ...(kind === 'tool' ? {tool_name:'clickhouse_query',mcp_server:'plant_clickhouse',stage:3,tool_kind:'sql'} : {}),
    } });
    assert.equal(response.status(), 200);
    await page.locator('#events [data-id="' + id + '"]').waitFor({state:'attached'});
  }
  await page.locator('#connection[data-state=live]').waitFor();
  await postStep('turn','started');
  await postStep('tool','started');
  await page.locator('#viewport[data-tours*="query:"]').waitFor();
  await button('공간 편집').click();
  await setWidth(40);
  await accept('Expand office');
  await setWidth(39);
  await accept('Shrink office while preserving the current layout');
  await setWidth(15);
  assert.ok(await status.evaluate(el => el.classList.contains('error')), 'Overly small office should be refused');
  await capture('resize-refused');
  await page.locator('#reset-view').click();
  await button('카탈로그').click();
  await button('자료실').click();
  await drawer.locator('[data-type="binderBookcase"]').click();
  await capture('catalog');
  await page.keyboard.press('r');

  // The desk overlaps the proposed shelf's footprint at this known manifest coordinate.
  const desk = await project(-14,-5);
  await page.mouse.move(desk.x,desk.y);
  await page.mouse.click(desk.x,desk.y);
  assert.match(await status.textContent(), /desk-leader|책상|겹/);
  await capture('desk-blocked');

  const shelf = await project(-35,5);
  await page.mouse.move(shelf.x,shelf.y);
  await page.mouse.click(shelf.x,shelf.y);
  await accept('Place the rotated bookshelf');
  assert.ok(await drawer.locator('select').count(), 'After placement: ' + await drawer.innerText() + ' ' + errors.join(', '));
  const shelfId = await field('배치 항목 선택').inputValue();
  assert.match(shelfId, /^item-/);
  assert.equal(Number(await field('X (m)').inputValue()), -35);
  assert.equal(Number(await field('Z (m)').inputValue()), 5);
  assert.match(await drawer.locator('p.ed-note').first().textContent(), /90°/);

  const machine = await project(30.8,15);
  const destination = await project(32,15);
  await page.mouse.move(machine.x,machine.y);
  await page.mouse.down();
  await page.mouse.move(destination.x,destination.y,{steps:6});
  await page.mouse.up();
  await accept('Move the wire bonder');
  assert.equal(await field('배치 항목 선택').inputValue(),'pkg-wire-bonder');
  assert.equal(Number(await field('X (m)').inputValue()),32);

  const binding = page.waitForResponse(r => r.url().endsWith('/studio/activities') && r.request().method()==='PUT');
  await drawer.getByRole('checkbox',{name:initialActivity.label}).click();
  const activitySave = await binding;
  assert.equal(activitySave.status(),200,await activitySave.text());
  const updated = await (await context.request.get(collectorUrl + '/studio/activities')).json();
  assert.deepEqual(updated.activities, definitions.activities.map(a => a.id === initialActivity.id
    ? { ...a, places: [...a.places, 'pkg-wire-bonder'] } : a));
  await page.locator('#viewport[data-tours*="query:"]').waitFor();
  await postStep('tool','succeeded');
  await postStep('turn','succeeded');
  await page.locator('#viewport[data-tours=""]').waitFor({timeout:30_000});
  const saved = page.waitForResponse(r => r.url().endsWith('/office/layout') && r.request().method()==='PUT');
  await button('배치 저장').click();
  const response = await saved;
  assert.equal(response.status(),200,await response.text());
  const document = JSON.parse(await readFile(layoutFile,'utf8'));
  assert.deepEqual(document.items[shelfId], {type:'binderBookcase',x:-35,z:5,yaw:90});
  assert.equal(document.items['pkg-wire-bonder'].x,32);
  assert.equal(document.sizes.office.width,39);
  assert.equal(document.activities,undefined);
  if (screenshotDir) {
    await button('닫기').click();
    await zoomToMachine(32,15);
    await page.screenshot({path:join(screenshotDir, 'bc-oht-moved.png')});
    await page.locator('#editor-toggle').click();
    await field('배치 항목 선택').selectOption('hbm-tsv-etcher');
    await zoomToMachine(Number(await field('X (m)').inputValue()), Number(await field('Z (m)').inputValue()));
    await page.screenshot({path:join(screenshotDir, 'bc-editor-hbm.png')});
  }
  await open(page);
  await button('배치 항목').click();
  await field('배치 항목 선택').selectOption(shelfId);
  assert.equal(Number(await field('X (m)').inputValue()),-35);
  assert.match(await drawer.locator('p.ed-note').first().textContent(), /90°/);
  await field('배치 항목 선택').selectOption('pkg-wire-bonder');
  assert.equal(Number(await field('X (m)').inputValue()),32);
  assert.ok(await drawer.getByRole('checkbox',{name:initialActivity.label}).isChecked());
  // A separate API client saves while the running viewer has its drawer closed.
  const origin = await page.evaluate(() => performance.timeOrigin);
  await button('닫기').click();
  const remote = await context.request.get(collectorUrl + '/office/layout');
  const next = await remote.json();
  next.items['pkg-wire-bonder'].accent = '#994477';
  const observed = page.waitForResponse(async r => r.url().endsWith('/office/layout') &&
    r.request().method() === 'GET' && (await r.json()).items['pkg-wire-bonder']?.accent === '#994477',
    {timeout:12_000});
  const result = await context.request.put(collectorUrl + '/office/layout', {
    data:next, headers:{'If-Match':remote.headers().etag},
  });
  assert.equal(result.status(),200);
  await observed;
  await page.locator('#editor-toggle').click();
  await field('배치 항목 선택').selectOption('pkg-wire-bonder');
  await page.waitForFunction(() => document.querySelector('input[aria-label="강조 색"]')?.value === '#994477');
  assert.equal(await page.evaluate(() => performance.timeOrigin),origin);
  assert.deepEqual(errors,[]);
});
