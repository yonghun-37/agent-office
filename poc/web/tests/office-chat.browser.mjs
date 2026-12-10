import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const poc = fileURLToPath(new URL('../../', import.meta.url));
const python = `${poc}.venv/bin/python`;
const collector = 'http://127.0.0.1:8907';

test('a complete bond_lift run fits the chat, seven stages, and verdict card', { timeout: 90_000 }, async t => {
  const service = spawn(python, ['-m', 'uvicorn', 'collector.app:app', '--host', '127.0.0.1', '--port', '8907'], {
    cwd: poc, stdio: ['ignore', 'ignore', 'pipe'],
  });
  const exited = new Promise(resolve => service.once('close', resolve));
  let browser;
  let web;
  t.after(async () => {
    try {
      await browser?.close();
      await web?.close();
    } finally {
      service.kill();
      await exited;
    }
  });
  await new Promise((resolve, reject) => {
    let log = '';
    service.stderr.on('data', chunk => {
      log += chunk;
      if (log.includes(`Uvicorn running on ${collector}`)) resolve();
    });
    service.on('error', reject);
    service.on('exit', () => reject(new Error(log || 'Collector exited before opening its port')));
  });

  web = await createServer({
    configFile: false, envDir: false,
    server: { host: '127.0.0.1', port: 8908, hmr:false, strictPort: true, proxy: { '/stream': collector } },
  });
  await web.listen();
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 970 }, reducedMotion: 'reduce' });
  await page.goto(web.resolvedUrls.local[0]);
  await page.locator('#connection[data-state=live]').waitFor();
  const toggle = page.locator('#sheet-toggle');
  const panel = page.locator('#messenger');
  const scene = page.locator('#viewport');
  const openBounds = await scene.boundingBox();
  await toggle.press('Space');
  assert.ok(await panel.isHidden());
  assert.deepEqual(await scene.boundingBox(), openBounds, 'chat must preserve the map bounds');
  await page.locator('#team-shift .stack-light').first().waitFor();
  await page.reload();
  await page.locator('#connection[data-state=live]').waitFor();
  assert.ok(await panel.isHidden());
  assert.ok(await page.locator('#chat-unread').isHidden());

  await promisify(execFile)(python, ['collector/simulator.py', '--scenario', 'bond_lift', '--runs', '1',
    '--date', '2026-12-07', '--speed', '12', '--url', `${collector}/events`], { cwd: poc, timeout: 25_000 });
  await page.locator('#chat-unread').waitFor();
  await toggle.press('Enter');
  assert.ok(await panel.isVisible() && await page.locator('#chat-unread').isHidden());
  const verdict = page.locator('.message[data-kind=verdict]');
  await verdict.getByText('이상 확인', { exact: true }).waitFor();
  assert.equal(await page.locator('#route-progress').textContent(), '7 / 7단계');
  assert.equal(await page.locator('.message[data-kind=question]').count(), 1);

  for (const viewport of [{ width: 1440, height: 970 }, { width: 1920, height: 1080 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    if (viewport.width < 761) {
      await panel.waitFor({ state: 'hidden' });
      const closedBounds = await scene.boundingBox();
      await toggle.click();
      assert.deepEqual(await scene.boundingBox(), closedBounds, 'mobile chat must preserve the map bounds');
    }
    await verdict.scrollIntoViewIfNeeded();
    const layout = await page.evaluate(() => {
      const scroll = document.querySelector('#chat-scroll');
      const panel = document.querySelector('#messenger');
      const stages = [...document.querySelectorAll('#route-stages > li')];
      const card = document.querySelector('.message[data-kind=verdict]');
      const bubble = card.querySelector('.bubble');
      const reason = card.querySelector('.verdict-reason');
      const drawer = card.querySelector('.verdict-evidence');
      const fits = (child, parent) => {
        const a = child.getBoundingClientRect();
        const b = parent.getBoundingClientRect();
        return a.left >= b.left - 1 && a.right <= b.right + 1;
      };
      return {
        chatWidth: scroll.clientWidth, chatScrollWidth: scroll.scrollWidth,
        panelWidth: panel.clientWidth, panelScrollWidth: panel.scrollWidth,
        stageCount: stages.length, stagesFit: stages.every(stage => fits(stage, panel)),
        leftTrack: stages.every((stage, i) => stage.getBoundingClientRect().right <= scroll.getBoundingClientRect().left &&
          (i === 0 || stage.offsetTop > stages[i-1].offsetTop)),
        cardFits: [bubble, reason, drawer].every(part => fits(part, scroll) && fits(part, panel)),
        cardVisible: bubble.getBoundingClientRect().top >= scroll.getBoundingClientRect().top - 1 &&
          drawer.getBoundingClientRect().bottom <= scroll.getBoundingClientRect().bottom + 1,
        reasonWraps: getComputedStyle(reason).whiteSpace !== 'nowrap',
        reasonLines: reason.clientHeight / parseFloat(getComputedStyle(reason).lineHeight),
      };
    });
    assert.ok(layout.chatScrollWidth <= layout.chatWidth, JSON.stringify(layout));
    assert.ok(layout.panelScrollWidth <= layout.panelWidth, JSON.stringify(layout));
    assert.equal(layout.stageCount, 7);
    assert.ok(layout.stagesFit && layout.leftTrack && layout.cardFits && layout.cardVisible, JSON.stringify(layout));
    assert.ok(layout.reasonWraps && layout.reasonLines >= 2 && layout.reasonLines <= 3.05, JSON.stringify(layout));
  }

  await verdict.locator('.verdict-evidence > summary').click();
  const reason = await verdict.locator('.full-reason').textContent();
  assert.equal(reason, await verdict.locator('.verdict-reason').textContent());
  assert.match(reason, /1\.104%[\s\S]*0\.8%/);
  await page.locator('#chat-scroll').press('Escape');
  assert.ok(await panel.isHidden());
  assert.equal(await page.evaluate(() => document.activeElement.id), 'sheet-toggle');
});
