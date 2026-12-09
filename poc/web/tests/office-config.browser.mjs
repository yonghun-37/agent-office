import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fixture } from '../../../opencode/fixtures/plugin-harness.mjs';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const python = join(repo, 'poc/.venv/bin/python');
const screenshots = join(repo, '.dev-archive/screenshots');

test('saved casting moves another character into the fab for simulator and recorded MCP calls', { timeout: 120000 }, async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'ak-browser-'));

  const map = JSON.parse(await readFile(join(repo, 'opencode/activity-map.example.json'), 'utf8'));
  // The recorded timeline has document and catalog MCPs. Route its exact document tool to the fab.
  map.rules.unshift({ match: 'plant_docs:doc_search', activity: 'terminal' });
  const mapFile = join(scratch, 'map.json');
  await writeFile(mapFile, JSON.stringify(map));
  const service = spawn(python, ['-m', 'uvicorn', 'collector.app:app', '--host', '127.0.0.1', '--port', '0'], {
    cwd: join(repo, 'poc'), env: { ...process.env, AGENT_OFFICE_ACTIVITY_MAP: mapFile,
      AGENT_OFFICE_OFFICE_CONFIG: join(scratch, 'config.json'), AGENT_OFFICE_UI_EDIT: '1',
      AGENT_OFFICE_TEAM_ROSTER: join(scratch, 'roster.json') }, stdio: ['ignore', 'ignore', 'pipe'],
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
  web = await createServer({ configFile: false, envDir: false, server: { host: '127.0.0.1', port: 0, hmr: false,
    proxy: Object.fromEntries(['/team', '/stream', '/ask', '/office/config'].map(path => [path, url])) } });
  await web.listen();
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(web.resolvedUrls.local[0]);
  await page.locator('#office-open').click();
  const agent = page.locator('#office-agent');
  const fab = page.locator('#office-activities input[value="terminal"]');
  await agent.selectOption('research');
  assert.equal(await fab.isDisabled(), true);
  await agent.selectOption('query');
  await fab.uncheck();
  await agent.selectOption('research');
  await page.locator('#office-role').selectOption('equipment');
  await fab.check();
  await mkdir(screenshots, { recursive: true });
  await page.screenshot({ path: join(screenshots, 'ak-panel.png') });
  await page.setViewportSize({width: 390, height: 844});
  const bounds = await page.locator('#office-panel').boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
  await page.screenshot({ path: join(screenshots, 'ak-panel-mobile.png') });
  await page.setViewportSize({width: 1280, height: 850});
  const saving = page.waitForResponse(r => r.url().endsWith('/office/config') && r.request().method() === 'PUT');
  await page.locator('#office-save').click();
  assert.equal((await saving).status(), 200);
  if (await page.locator('#office-panel').isVisible()) await page.keyboard.press('Escape');
  await page.locator('.member-feedback[data-member="research"][data-role="equipment"]').waitFor({ state: 'attached' });

  async function replay(events, opening, name) {
    const index = events.findIndex(event => event.tool_name === opening && event.status === 'started');
    assert.ok(index >= 0);
    async function post(batch) {
      for (const event of batch) {
        const result = await page.request.post(url + '/events', { data: event });
        assert.equal(result.status(), 200);
      }
    }
    await post(events.slice(0, index + 1));
    await page.locator('#viewport[data-instruments*="research:terminal"]').waitFor({ timeout: 30000 });
    assert.equal(await page.locator('[data-member="research"].member-feedback').getAttribute('data-suit'), 'true');
    await page.screenshot({ path: join(screenshots, 'ak-' + name + '.png') });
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
  // A second viewer's save must update the current page without a navigation.
  const remote = await (await page.request.get(url + '/office/config')).json();
  remote.choices.research.role = 'infra';
  await page.evaluate(() => { window.configViewer = true; });
  assert.ok((await page.request.put(url + '/office/config', { data: { choices: remote.choices } })).ok());
  await page.locator('.member-feedback[data-member="research"][data-role="infra"]').waitFor({ state: 'attached' });
  assert.equal(await page.evaluate(() => window.configViewer), true);
  assert.deepEqual(errors, []);
});
