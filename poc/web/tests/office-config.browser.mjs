import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fixture } from '../../../opencode/fixtures/plugin-harness.mjs';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const python = join(repo, 'poc/.venv/bin/python');
const common = execFileSync('git',['rev-parse','--path-format=absolute','--git-common-dir'],{cwd:repo,encoding:'utf8'}).trim();
const screenshots = join(dirname(common), '.dev-archive/screenshots');

test('saved casting and display names apply to the office and replayed chat', { timeout: 240_000 }, async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'bg-browser-'));

  const map = JSON.parse(await readFile(join(repo, 'opencode/activity-map.example.json'), 'utf8'));
  // The recorded timeline has document and catalog MCPs. Route its exact document tool to the fab.
  map.rules.unshift({ match: 'plant_docs:doc_search', activity: 'terminal' });
  const mapFile = join(scratch, 'map.json');
  await writeFile(mapFile, JSON.stringify(map));
  const rosterFile = join(scratch, 'roster.json');
  const agentId = 'office-researcher';
  const defaultName = '탐색 담당자';
  const displayName = '문서 분석 · 지민';
  await writeFile(rosterFile, JSON.stringify({ default_agent: 'office-analyst', agents: [
    { name: 'office-analyst', role: 'leader', model_alias: 'lead', model_id: 'test/lead', tools: [], delegates_to: [agentId] },
    { name: agentId, role: 'subagent', model_alias: 'research', model_id: 'test/research', tools: [], delegates_to: [] },
  ] }));
  const service = spawn(python, ['-m', 'uvicorn', 'collector.app:app', '--host', '127.0.0.1', '--port', '8900'], {
    cwd: join(repo, 'poc'), env: { ...process.env, AGENT_OFFICE_DATA_DIR: scratch, AGENT_OFFICE_DISABLE_DOTENV: '1',
      AGENT_OFFICE_ACTIVITY_MAP: mapFile, AGENT_OFFICE_ADMIN_TOKEN: '',
      AGENT_OFFICE_OFFICE_CONFIG: join(scratch, 'config.json'), AGENT_OFFICE_UI_EDIT: '1',
      AGENT_OFFICE_TEAM_ROSTER: rosterFile }, stdio: ['ignore', 'ignore', 'pipe'],
  });
  const closed = new Promise(resolve => service.once('close', resolve));
  let web;
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
      await web?.close();
    } finally {
      service.kill();
      await closed;
      await rm(scratch, { recursive: true, force: true });
    }
  });
  const url = await new Promise((resolve, reject) => {
    let log = '';
    service.stderr.on('data', chunk => {
      log += chunk;
      const match = log.match(/Uvicorn running on (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) resolve(match[1]);
    });
    service.once('error', reject);
    service.once('exit', () => reject(new Error(log)));
  });
  web = await createServer({ configFile: false, envDir: false, server: { host: '127.0.0.1', port: 8901, strictPort: true, hmr: false,
    proxy: Object.fromEntries(['/team', '/stream', '/ask', '/office/config'].map(path => [path, url])) } });
  await web.listen();
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const draw = CanvasRenderingContext2D.prototype.fillText;
    window.drawnOfficeLabels = new Set();
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (this.canvas.classList.contains('map-labels')) window.drawnOfficeLabels.add(text);
      return draw.call(this, text, ...args);
    };
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(web.resolvedUrls.local[0] + 'admin#agents', {waitUntil: 'domcontentloaded'});
  const agent = page.locator('#office-agent');
  const name = page.getByRole('textbox', { name: '표시 이름' });
  const reset = page.getByRole('button', { name: '기본값으로' });
  await agent.selectOption(agentId);
  assert.equal(await name.inputValue(), defaultName);
  assert.equal(await name.getAttribute('placeholder'), defaultName);
  await name.fill(` ${displayName} `);
  assert.equal(await agent.locator('option:checked').textContent(), displayName);
  const fab = page.locator('#office-activities input[value="terminal"]');
  await agent.selectOption('research');
  assert.equal(await fab.isDisabled(), true);
  await agent.selectOption('query');
  await name.fill('조회 담당 지민');
  await agent.selectOption('research');
  await page.getByText('조회 담당 지민 담당', { exact: true }).waitFor();
  await agent.selectOption('query');
  await reset.click();
  await fab.uncheck();
  await agent.selectOption('research');
  await page.locator('#office-role').selectOption('equipment');
  await fab.check();
  await agent.selectOption(agentId);
  await mkdir(screenshots, { recursive: true });
  await page.screenshot({ path: join(screenshots, 'bg-panel.png') });
  await page.setViewportSize({width: 390, height: 844});
  const bounds = await page.locator('#office-panel').boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
  await page.screenshot({ path: join(screenshots, 'bg-panel-mobile.png') });
  await page.setViewportSize({width: 1280, height: 850});
  const saving = page.waitForResponse(r => r.url().endsWith('/office/config') && r.request().method() === 'PUT');
  await page.locator('#office-save').click();
  const saved = await saving;
  assert.equal(saved.status(), 200);
  assert.equal((await saved.json()).choices[agentId].name, displayName);
  await page.getByText('팀 구성을 저장했습니다.', { exact: true }).waitFor();
  assert.equal(await name.inputValue(), displayName);
  await page.getByRole('link',{name:'현장 보기'}).click();
  await page.locator('.member-feedback[data-member="research"][data-role="equipment"]').waitFor({ state: 'attached' });

  async function post(batch) {
    for (const event of batch) {
      const result = await page.request.post(url + '/events', { data: event });
      assert.equal(result.status(), 200);
    }
  }

  async function replay(events, opening, name) {
    const index = events.findIndex(event => event.tool_name === opening && event.status === 'started');
    assert.ok(index >= 0);
    await post(events.slice(0, index + 1));
    await page.locator('#viewport[data-instruments*="research:terminal"]').waitFor({ timeout: 30000 });
    // The suit flag is written on a render frame after the instrument claim, so wait for it.
    await page.locator('[data-member="research"].member-feedback[data-suit="true"]').waitFor({ state: 'attached', timeout: 15000 });
    await page.screenshot({ path: join(screenshots, 'bg-' + name + '.png') });
    await post(events.slice(index + 1));
    await page.locator('#viewport[data-tours=""]').waitFor({ timeout: 30000 });
  }
  // Generate the complete simulator scenario, without network timing hiding short stays at the terminal.
  const scenario = JSON.parse(execFileSync(python, ['-c', [
    'import contextlib, io, json', 'from poc.collector import simulator as sim', 'events = []',
    'sim.post = lambda url, event: events.append(event)', 'sim.sleep = lambda seconds: None',
    'with contextlib.redirect_stdout(io.StringIO()): sim.simulate_analysis("", 1, 0, 1, "bond_lift", "2026-12-07")',
    'print(json.dumps(events))',
  ].join('\n')], { cwd: repo, encoding: 'utf8' }));
  await replay(scenario, 'clickhouse_query', 'simulator');
  let recorded;
  await t.test('translate original opencode 2.3.2 fixture through the plugin', async child => {
    const harness = await fixture(child);
    const timeline = await readFile(join(repo, 'opencode/fixtures/v2.3.2-timeline.jsonl'), 'utf8');
    for (const row of timeline.trim().split('\n')) await harness.replay(JSON.parse(row));
    recorded = harness.events;
  });
  await replay(recorded, 'plant_docs_doc_search', 'fixture');
  await t.test('replay the research agent’s recorded speech through the opencode plugin', async child => {
    const harness = await fixture(child);
    const capture = await readFile(join(repo, 'opencode/fixtures/v2.3.2-speech.jsonl'), 'utf8');
    for (const row of capture.trim().split('\n')) await harness.replay(JSON.parse(row));
    await post(harness.events);
  });
  const report = page.locator('.message').filter({ hasText: '기준과 표본을 확인했습니다.' });
  for (let i = 0; i < 4; i++) await page.locator('#zoom-in').click();
  async function checkSpeaker(speaker) {
    const button = report.getByRole('button', { name: `지도에서 ${speaker} 따라가기`, exact: true });
    await button.click();
    assert.equal(await button.textContent(), speaker);
    await page.locator('.member-feedback[data-member="junior"]').getByText(speaker, { exact: true }).waitFor();
    await page.evaluate(() => window.drawnOfficeLabels.clear());
    await page.waitForFunction(label => window.drawnOfficeLabels.has(label), speaker);
  }
  await checkSpeaker(displayName);
  await page.screenshot({ path: join(screenshots, 'bg-nameplate-chat.png') });
  await page.locator('#agent-select').selectOption('junior');
  assert.equal(await page.locator('#agent-name').textContent(), displayName);
  await page.locator('#agent-close').click();
  await page.locator('#agent-select').selectOption('leader');
  assert.equal(await page.locator('#agent-delegates').textContent(), displayName);
  await page.locator('#agent-close').click();

  // A second viewer's save must update the current page without a navigation.
  const remote = await (await page.request.get(url + '/office/config')).json();
  remote.choices.research.role = 'infra';
  remote.choices[agentId].name = '원격에서 바꾼 이름';
  await page.evaluate(() => { window.configViewer = true; });
  assert.ok((await page.request.put(url + '/office/config', { data: { choices: remote.choices } })).ok());
  await page.locator('.member-feedback[data-member="research"][data-role="infra"]').waitFor({ state: 'attached' });
  await checkSpeaker(remote.choices[agentId].name);
  assert.equal(await page.evaluate(() => window.configViewer), true);

  await page.goto(web.resolvedUrls.local[0] + 'admin#agents', {waitUntil: 'domcontentloaded'});
  await agent.selectOption(agentId);
  assert.equal(await name.inputValue(), remote.choices[agentId].name);
  await reset.click();
  assert.equal(await name.inputValue(), defaultName);
  const resetting = page.waitForResponse(r => r.url().endsWith('/office/config') && r.request().method() === 'PUT');
  await page.locator('#office-save').click();
  const restored = await resetting;
  assert.equal(restored.status(), 200);
  assert.equal((await restored.json()).choices[agentId].name, undefined);
  await page.getByText('팀 구성을 저장했습니다.', { exact: true }).waitFor();
  await page.getByRole('link',{name:'현장 보기'}).click();
  await checkSpeaker(defaultName);

  await page.route('**/office/config', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), editable: false } });
  });
  await page.goto(web.resolvedUrls.local[0] + 'admin#agents', {waitUntil: 'domcontentloaded'});
  await agent.selectOption(agentId);
  await page.getByText('읽기 전용입니다.', { exact: true }).waitFor();
  assert.equal(await name.isEditable(), false);
  assert.equal(await reset.isDisabled(), true);
  assert.deepEqual(errors, []);
});
