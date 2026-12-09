import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const roster = { default_agent: 'office-analyst', agents: [
  { name: 'office-analyst', role: 'leader', model_alias: 'strong', model_id: 'hive/analysis-model',
    tools: ['read', 'grep', 'plant_catalog_*'], delegates_to: ['office-researcher'] },
  { name: 'office-researcher', role: 'subagent', model_alias: 'fast', model_id: 'hive/research-model',
    tools: ['read', 'plant_docs_*'], delegates_to: [] },
] };

test('office characters and keyboard roster show the configured agent card', { timeout: 60000 }, async t => {
  const web = await createServer({ configFile: false, envDir: false,
    server: { host: '127.0.0.1', port: 8907, strictPort: true, hmr: false } });
  await web.listen();
  t.after(() => web.close());
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, reducedMotion: 'reduce' });
  await page.route('**/team', route => route.fulfill({ json: roster }));
  await page.route('**/ask/config', route => route.fulfill({ json: { enabled: false } }));
  await page.route('**/stream', route => route.fulfill({ contentType: 'text/event-stream', body: 'event: snapshot\ndata: {"runs":[],"recent":[]}\n\n' }));
  await page.goto(web.resolvedUrls.local[0]);
  const leader = page.getByRole('button', { name: 'office-analyst 팀원 정보' });
  const card = page.locator('#agent-card');
  await leader.hover();
  await card.waitFor();
  assert.match(await card.textContent(), /strong/);
  assert.match(await card.textContent(), /hive\/analysis-model/);
  assert.match(await card.textContent(), /plant_catalog_\*/);
  assert.match(await card.textContent(), /office-researcher/);
  await leader.click();
  await page.mouse.move(0, 0);
  assert.ok(await card.isVisible());
  await page.keyboard.press('Escape');
  assert.ok(await card.isHidden());

  const list = page.getByRole('combobox', { name: '팀원 정보' });
  await list.focus();
  await list.press('End');
  assert.match(await card.textContent(), /hive\/research-model/);
  assert.match(await card.textContent(), /plant_docs_\*/);
  await page.setViewportSize({ width: 390, height: 844 });
  await card.waitFor();
  const bounds = await card.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
  await page.getByRole('button', { name: '팀원 정보 닫기' }).click();
  assert.ok(await card.isHidden());
});
