// Run after npm run build. Compare both character paths in the same built office.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {chromium} from 'playwright';

const dist = new URL('../dist/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', dist)));
const roles = ['leader', 'steward', 'query', 'research', 'structure', 'spc', 'equipment', 'junior'];
const agents = roles.map((_, i) => ({
  name: 'a' + i, role: i ? 'subagent' : 'leader', model_alias: 'demo', model_id: 'demo/demo',
  tools: [], delegates_to: [],
}));
const roster = {default_agent: agents[0].name, agents};
const choices = Object.fromEntries(roles.map((role, i) => [
  i ? agents[i].name : 'leader', {role, activities: []},
]));
const config = {editable: false, catalog: [], mapping: [], unmapped: [], roster, choices};
const types = {
  '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json',
  '.glb': 'model/gltf-binary', '.woff2': 'font/woff2', '.webp': 'image/webp', '.svg': 'image/svg+xml',
};

async function sample(browser, mode) {
  const page = await browser.newPage({viewport: {width: 1200, height: 780}, reducedMotion: 'reduce'});
  try {
    const world = structuredClone(manifest);
    if (mode === 'legacy') {
      // A custom URL selects the supported single-outfit loader. Serve the original GLB bytes.
      for (const spec of Object.values(world.characters)) if (spec.asset) spec.asset += '?legacy';
    }
    await page.route('http://office-perf.invalid/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/manifest.json') return route.fulfill({json: world});
      if (path === '/office/config') return route.fulfill({json: config});
      if (path === '/team') return route.fulfill({json: roster});
      if (path === '/stream') return route.fulfill({status: 204});
      if (path === '/ask/config') return route.fulfill({json: {enabled: false}});
      if (path.startsWith('/studio/')) return route.fulfill({status: 404});
      const name = path === '/' ? 'index.html' : path.slice(1);
      const body = await readFile(new URL(name, dist));
      return route.fulfill({contentType: types[extname(name)], body});
    });
    await page.goto('http://office-perf.invalid/', {waitUntil: 'networkidle'});
    await page.waitForFunction(mode => {
      const ready = [...document.querySelectorAll('.member-feedback')].filter(el => el.dataset.clip);
      return ready.length === 8 && ready.every(el => Boolean(el.dataset.avatarHair) === (mode === 'parts'));
    }, mode);
    return await page.evaluate(async () => {
      const view = document.querySelector('#viewport');
      const keys = ['Home', '+', '+', '+', ...Array(8).fill('ArrowLeft'), ...Array(4).fill('ArrowUp')];
      for (const key of keys) view.dispatchEvent(new KeyboardEvent('keydown', {key}));
      const intervals = [];
      let previous = 0;
      for (let i = 0; i < 68; i++) {
        const time = await new Promise(requestAnimationFrame);
        if (i >= 20) intervals.push(time - previous);
        previous = time;
      }
      return intervals;
    });
  } finally {
    await page.close();
  }
}

const browser = await chromium.launch({args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']});
try {
  const samples = {legacy: [], parts: []};
  for (const mode of ['legacy', 'parts', 'parts', 'legacy']) samples[mode].push(...await sample(browser, mode));
  for (const [mode, times] of Object.entries(samples)) {
    assert.equal(times.length, 96);
    times.sort((a, b) => a - b);
    const mean = times.reduce((sum, value) => sum + value, 0) / times.length;
    console.log(mode, {frames: times.length, meanMs: +mean.toFixed(1), medianMs: times[48], p90Ms: times[86]});
  }
} finally {
  await browser.close();
}
