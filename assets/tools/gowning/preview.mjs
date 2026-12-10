// Generate picker strips from the shipped bank. Optionally export a labeled contact sheet.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const web = new URL('../../../apps/web/', import.meta.url);
const requireWeb = createRequire(new URL('package.json', web));
const { chromium } = requireWeb('playwright');
const assets = new URL('../../runtime/characters/', import.meta.url);
const three = new URL('../', import.meta.resolve('three'));
const importMap = {imports: {three: '/three/build/three.module.js', 'three/addons/': '/three/examples/jsm/'}};
const shell = '<!doctype html><meta charset=utf-8><script type="importmap">' + JSON.stringify(importMap) + '</script>';
const browser = await chromium.launch({executablePath: process.env.CHROMIUM, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage();
  await page.route('http://kit.invalid/**', route => {
    const name = new URL(route.request().url()).pathname.slice(1);
    if (!name) return route.fulfill({contentType: 'text/html', body: shell});
    if (name.startsWith('three/')) return route.fulfill({path: fileURLToPath(new URL(name.slice(6), three))});
    if (name === 'preview-stage.js') return route.fulfill({path: fileURLToPath(new URL(name, import.meta.url))});
    if (!['leader.glb', 'leader-suit.glb', 'animations.glb'].includes(name)) throw Error(name);
    return route.fulfill({path: fileURLToPath(new URL(name, assets))});
  });
  await page.goto('http://kit.invalid/');
  const {sheet, strips} = await page.evaluate(async () => {
    await import('/preview-stage.js');
    return window.renderGowning();
  });
  const decode = uri => Buffer.from(uri.split(',')[1], 'base64');
  const output = new URL('gowning/', assets);
  await mkdir(output, {recursive: true});
  for (const [id, uri] of Object.entries(strips)) await writeFile(new URL(id + '.webp', output), decode(uri));
  if (process.argv[2]) await writeFile(process.argv[2], decode(sheet));
} finally {
  await browser.close();
}
