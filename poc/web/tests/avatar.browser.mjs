import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const web = join(repo, 'poc/web');
const gitDir = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {cwd: repo, encoding: 'utf8'}).trim();
const screenshots = join(dirname(gitDir), '.dev-archive/screenshots');
const api = 'http://127.0.0.2:8955';
const origin = 'http://127.0.0.2:8956';

test('saved appearance and gowning survive reload and drive both sides of the airlock', { timeout: 300_000 }, async t => {
  const data = await mkdtemp(join(tmpdir(), 'bd-office-'));
  let vite, browser;
  const server = spawn(join(repo, 'poc/.venv/bin/python'), ['-m', 'uvicorn', 'collector.app:app',
    '--host', '127.0.0.2', '--port', '8955'], {
    cwd: join(repo, 'poc'), stdio: ['ignore', 'ignore', 'pipe'],
    env: {...process.env, AGENT_OFFICE_DATA_DIR: data, AGENT_OFFICE_DISABLE_DOTENV: '1',
      AGENT_OFFICE_UI_EDIT: '1', AGENT_OFFICE_UI_APPLY: '0', AGENT_OFFICE_OPENCODE_URL: '',
      AGENT_OFFICE_TEAM_ROSTER: join(data, 'roster.json'), AGENT_OFFICE_ACTIVITY_MAP: '',
      AGENT_OFFICE_OFFICE_CONFIG: '', AGENT_OFFICE_ASK_DEMO: '0'},
  });
  const closed = once(server, 'close');
  t.after(async () => {
    try { await browser?.close(); await vite?.close(); }
    finally {
      if (server.exitCode === null && server.signalCode === null) server.kill('SIGTERM');
      await closed;
      await rm(data, {recursive: true, force: true});
    }
  });
  await new Promise((resolve, reject) => {
    server.stderr.on('data', line => { if (String(line).includes('Uvicorn running on')) resolve(); });
    server.once('error', reject);
    server.once('exit', () => reject(new Error('Avatar test collector failed to start on port 8955.')));
  });
  // Use eight distinct studio members, including those that occupy spare desks.
  const { agents } = await (await fetch(api + '/studio/agents')).json();
  for (const agent of agents) agent.activities = agent.activities.filter(id => id !== 'terminal');
  agents[0].activities.push('terminal');
  agents[0].name = '분석 리더';
  agents[1].name = '자료 조사';
  const roles = {equipment:'설비', qa:'품질', intern:'인턴', manager:'팀 매니저', senior:'선임', process:'공정'};
  for (const [role, name] of Object.entries(roles)) {
    agents.push({ ...agents[1], id: 'bd-' + role, name, character: role, suit: role + '-suit', activities: [] });
  }
  const team = await fetch(api + '/studio/agents', { method: 'PUT', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({ agents }) });
  assert.equal(team.status, 200, await team.text());
  vite = await createServer({root: web, configFile: false, envDir: false, server: {
    host: '127.0.0.2', port: 8956, strictPort: true, hmr: false,
    proxy: Object.fromEntries(['/studio','/team','/office','/stream','/ask'].map(path => [path, api])),
  }});
  await vite.listen();
  browser = await chromium.launch({executablePath: process.env.CHROMIUM, args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page = await browser.newPage({ viewport: {width: 1320, height: 900}, reducedMotion: 'reduce' });
  // One instrument visit keeps the browser check focused on the entrance and return trip.
  const manifest = JSON.parse(await readFile(join(web, 'public/manifest.json'), 'utf8'));
  manifest.stations.find(station => station.id === 'terminal').fab_route = ['terminal'];
  await page.route('**/manifest.json', route => route.fulfill({json: manifest}));
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', r => {
    if (r.url().includes('/assets/characters/') && r.status() >= 400) errors.push(r.status() + ' ' + r.url());
  });
  await page.goto(origin, {waitUntil: 'domcontentloaded'});
  await page.getByRole('button', {name: '설정', exact: true}).click();
  await page.getByRole('tab', {name: '외형', exact: true}).click();
  const studioPicker = page.locator('.gowning-picker:has(input[name="studio-gowning"])');
  assert.equal(await studioPicker.locator('input[value="random"]').isChecked(), true);
  await studioPicker.locator('input[value="gown_wave"]').check();
  const openEditor = page.getByRole('button', {name: '외형 꾸미기', exact: true});
  await openEditor.click();
  const editor = page.locator('#avatar-editor');
  const stage = editor.locator('.avatar-stage[data-ready="true"]');
  await stage.waitFor();
  await editor.locator('[data-category="hair"]').click();
  await editor.locator('[data-part="two-tone-pony"]').click();
  await editor.locator('[data-hair-preset="rainbow"]').click();
  assert.equal(await editor.locator('input[data-color="hairAccent"]').inputValue(), '#45D9F5');
  await stage.waitFor();
  const mohawk = editor.locator('[data-part="mohawk"]');
  await mohawk.focus();
  await mohawk.press('ArrowLeft');
  assert.notEqual(await page.evaluate(() => document.activeElement.dataset.part), 'mohawk');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.part), 'mohawk');
  await page.keyboard.press('Space');
  assert.equal(await mohawk.getAttribute('aria-pressed'), 'true');
  assert.equal(await editor.locator('[data-hair-preset="rainbow"]').count(), 0);
  assert.equal(await editor.locator('input[data-color="hairAccent"]').count(), 0);
  await editor.locator('input[data-color="hair"]').fill('#C44F90');
  await editor.locator('[data-category="facialHair"]').click();
  await editor.locator('[data-part="goatee"]').click();
  await editor.locator('[data-category="accessories"]').click();
  await editor.locator('[data-part="earrings"]').click();
  await editor.getByRole('button', {name: '방진복', exact: true}).click();
  await stage.waitFor();
  await editor.getByRole('combobox', {name: '미리보기 동작'}).selectOption('wave');
  await editor.getByRole('button', {name: '사무실', exact: true}).click();
  await stage.waitFor();
  await editor.getByRole('combobox', {name: '미리보기 동작'}).selectOption('idle');
  const picker = editor.getByRole('group', {name: '방진복 착용 동작'});
  assert.equal(await picker.locator('input[value="gown_wave"]').isChecked(), true);
  assert.equal(await picker.locator('.gowning-loop').first().evaluate(el => getComputedStyle(el).animationName), 'none');
  assert.equal(await picker.locator('.gowning-loop').count(), 5);
  await picker.locator('input[value="gown_boots"]').check();
  await editor.locator('[data-category="top"]').click();
  const fabric = editor.locator('input[data-color="top"]');
  await fabric.fill('#685188');
  await fabric.press('Tab');
  await editor.locator('[data-category="hair"]').click();
  await editor.locator('[data-part="shaved-lines"]').scrollIntoViewIfNeeded();
  await mkdir(screenshots, {recursive: true});
  await stage.waitFor();
  await page.screenshot({path: join(screenshots, 'bn-avatar-editor.png'), timeout: 60_000});
  const saved = page.waitForResponse(r => new URL(r.url()).pathname === '/office/config' && r.request().method() === 'PUT');
  await editor.locator('#avatar-apply').click();
  const response = await saved;
  assert.equal(response.status(), 200, await response.text());
  const config = JSON.parse(await readFile(join(data, 'office-config.json'), 'utf8'));
  assert.equal(config.choices.leader.gowning, 'gown_boots');
  assert.equal(config.choices.leader.avatar.hair, 'mohawk');
  assert.equal(config.choices.leader.avatar.facialHair, 'goatee');
  assert.ok(config.choices.leader.avatar.accessories.includes('earrings'));
  assert.equal(config.choices.leader.avatar.colors.hair.toLowerCase(), '#c44f90');
  assert.equal(config.choices.leader.avatar.colors.top.toLowerCase(), '#685188');
  await page.getByRole('button', {name: '설정 닫기'}).click();
  const actor = page.locator('.member-feedback[data-member="leader"][data-avatar-hair="mohawk"][data-avatar-top-color="#685188" i][data-suit="false"]');
  await actor.waitFor({state: 'attached'});
  await page.reload({waitUntil: 'domcontentloaded'});
  await actor.waitFor({state: 'attached'});
  await page.waitForFunction(() => document.querySelectorAll('.member-feedback[data-avatar-hair]').length >= 8);
  const view = page.locator('#viewport');
  await view.evaluate(canvas => {
    const keys = ['Home','+','+','+', ...Array(8).fill('ArrowLeft'), ...Array(4).fill('ArrowUp'), '+','+'];
    for (const key of keys) canvas.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
  });
  await page.screenshot({path: join(screenshots, 'bn-avatar-office.png'), timeout: 60_000});

  // Drive a real fab visit through the collector and inspect the rendered actor on both sides of the swap.
  await page.emulateMedia({reducedMotion: 'no-preference'});
  await view.press('Home');
  for (let i = 0; i < 7; i++) await view.press('+');
  await page.locator('#follow-view').click();
  const event = {schema_version: 1, session_id: 'bm-preview', run_id: 'bm-airlock', step_id: 'sql',
    tool_call_id: 'sql', agent_id: agents[0].id, role: 'analyst', step_type: 'tool', stage: 3,
    tool_kind: 'sql', tool_name: 'clickhouse_query', label: '방진복 전환 확인'};
  async function post(status) {
    const res = await page.request.post(api + '/events', {data: {...event, status,
      event_id: 'bm-' + status, occurred_at: new Date().toISOString()}});
    assert.equal(res.status(), 200, await res.text());
  }
  // Read the finished scene canvas on the render frame itself. A full-page screenshot
  // can take longer than a complete costume transition on a software renderer.
  await page.evaluate(() => {
    const actor = document.querySelector('.member-feedback[data-member="leader"]');
    const view = document.querySelector('#viewport');
    const world = view.querySelector('canvas');
    const labels = view.querySelector('canvas.map-labels');
    window.airlockFrames = {};
    function sample() {
      const {clip, suit} = actor.dataset;
      const phase = clip?.startsWith('air_shower_') && suit === 'false' ? 'shower'
        : clip === 'gown_boots' ? (suit === 'true' ? 'after' : 'before')
        : clip === 'degown_boots' ? (suit === 'true' ? 'exit-before' : 'exit') : '';
      if (phase && !window.airlockFrames[phase]) {
        const frame = document.createElement('canvas');
        frame.width = world.width;
        frame.height = world.height;
        const ctx = frame.getContext('2d');
        ctx.drawImage(world, 0, 0);
        ctx.drawImage(labels, 0, 0, frame.width, frame.height);
        window.airlockFrames[phase] = frame.toDataURL('image/png').split(',')[1];
      }
      if (!window.airlockFrames.exit) requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  await post('started');
  await page.waitForFunction(() => window.airlockFrames.after, null, {timeout: 90_000});
  await post('succeeded');
  await page.waitForFunction(() => window.airlockFrames.exit, null, {timeout: 120_000});
  const frames = await page.evaluate(() => window.airlockFrames);
  assert.deepEqual(Object.keys(frames), ['shower', 'before', 'after', 'exit-before', 'exit']);
  for (const [phase, png] of Object.entries(frames)) {
    await writeFile(join(screenshots, 'bn-airlock-' + phase + '.png'), Buffer.from(png, 'base64'));
  }
  await page.emulateMedia({reducedMotion: 'reduce'});

  // A collector serving the original team panel still uses the full choices payload.
  await rm(join(data, 'team.json'));
  await page.route('**/studio/runtime', route => route.fulfill({status: 404}));
  await page.reload({waitUntil: 'domcontentloaded'});
  await page.getByRole('button', {name: '설정', exact: true}).click();
  await page.locator('#office-agent').selectOption('leader');
  const teamPicker = page.locator('#office-panel .gowning-picker');
  assert.equal(await teamPicker.locator('input[value="gown_boots"]').isChecked(), true);
  await teamPicker.locator('input[value="gown_wave"]').check();
  await openEditor.click();
  await stage.waitFor();
  assert.equal(await picker.locator('input[value="gown_wave"]').isChecked(), true);
  assert.equal(await editor.locator('[data-part="mohawk"]').getAttribute('aria-pressed'), 'true');
  await editor.locator('[data-category="facialHair"]').click();
  assert.equal(await editor.locator('[data-part="goatee"]').getAttribute('aria-pressed'), 'true');
  await editor.locator('[data-category="accessories"]').click();
  assert.equal(await editor.locator('[data-part="earrings"]').getAttribute('aria-pressed'), 'true');
  await editor.locator('#avatar-reset').click();
  await editor.locator('#avatar-apply').click();
  const reset = page.waitForResponse(r => new URL(r.url()).pathname === '/office/config' && r.request().method() === 'PUT');
  await page.locator('#office-save').click();
  const result = await reset;
  assert.equal(result.status(), 200);
  const resetChoice = (await result.json()).choices.leader;
  assert.equal(resetChoice.avatar, undefined);
  assert.equal(resetChoice.gowning, 'gown_wave');
  assert.deepEqual(errors, []);
});
