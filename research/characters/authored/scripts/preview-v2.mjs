// Generate PNG frames in authored's scratch directory, then finish the sheets with preview-sheets-v2.py.
import { createRequire } from 'node:module';
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { costumes, members } from './assets_v2.mjs';
import { execFileSync } from 'node:child_process';
const here = path.dirname(fileURLToPath(import.meta.url));
const home = path.dirname(here), repo = path.resolve(home, '../../..');
const requireWeb = createRequire(path.join(repo, 'poc/web/package.json'));
const { chromium } = requireWeb('playwright');
const sceneOnly = process.argv.includes('--scene');
const scratch = path.join(home, '.work-v2', 'preview');
await mkdir(scratch, {recursive:true});
const lib = path.join(repo, 'poc/web/node_modules');
// Pin the product reference used for this measurement. Product work proceeds in parallel.
const productRevision = 'e3c6a87da1da0bbc6f9a1f5bfb3c58b5da89bd00';
const snapshot = file => execFileSync('git',['show',productRevision + ':' + file],{cwd:repo,maxBuffer:4*1024*1024});
const reference = {name:'product-reference',setup(build) {
  build.onResolve({filter:/poc\/web\/src\/.*\.ts$/}, args => ({
    path:path.basename(args.path),namespace:'product',
  }));
  build.onResolve({filter:/^\./,namespace:'product'}, args => ({
    path:path.join(path.dirname(args.importer),args.path.replace(/(?:\.ts)?$/,'.ts')),namespace:'product',
  }));
  build.onLoad({filter:/.*/,namespace:'product'}, args => ({
    contents:snapshot('poc/web/src/' + args.path).toString(),loader:'ts',resolveDir:lib,
  }));
}};
const bundle = await requireWeb('esbuild').build({
  entryPoints:[path.join(here,'preview-stage-v2.js')], nodePaths:[lib], plugins:[reference], bundle:true,
  format:'iife', write:false, logLevel:'silent', target:'es2022',
});
const exportsDir = path.join(home, 'export2/meshopt');
const files = members.slice(0,5).map(id => '/' + id + '.glb');
const bankUrl = '/animations.glb';
const costumeUrls = costumes.map(f => '/' + f);
const allowed = new Map([...costumeUrls, '/animations.glb', '/props/coffee-cup.glb', '/props/foup.glb']
  .map(key => [key, path.join(exportsDir, key)]));
const productFiles = new Map(['/manifest.json','/assets/office-chair.glb','/assets/operator.glb'].map(url =>
  [url,snapshot('poc/web/public'+url)]));
const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), '.cache/ms-playwright');
let executablePath = process.env.CHROMIUM;
if (!executablePath) {
  const shells = (await readdir(cache)).filter(n => /^chromium_headless_shell-\d+$/.test(n)).sort().reverse();
  for (const shell of shells) {
    const candidate = path.join(cache, shell, 'chrome-headless-shell-linux64/chrome-headless-shell');
    try { await access(candidate); executablePath = candidate; break; } catch {}
  }
}
const browser = await chromium.launch({executablePath, headless:true,
  args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--renderer-process-limit=2']});
try {
  const viewport = [920,560], scale = 1.35;
  const page = await browser.newPage({viewport:{width:viewport[0],height:viewport[1]},deviceScaleFactor:1});
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', msg => { if (msg.type() === 'error' || msg.text().includes('No target node')) errors.push(msg.text()); });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'character-preview.invalid') throw Error('Unexpected external request: ' + url);
    if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'});
    if (productFiles.has(url.pathname)) return route.fulfill({body:productFiles.get(url.pathname)});
    const f = allowed.get(url.pathname);
    if (!f) throw Error('Unknown resource ' + url);
    return route.fulfill({path:f});
  });
  await page.goto('http://character-preview.invalid/');
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  const source = snapshot('poc/web/src/scene.ts').toString();
  const floor = source.match(/const floorBounds = \[([\s\S]*?)\];/)?.[1];
  const corners = Array.from(floor.matchAll(/new THREE\.Vector3\(([^)]*)\)/g), m => m[1].split(',').map(Number));
  if (corners.length !== 4 || corners.flat().some(n => !Number.isFinite(n))) throw Error('Check product floor bounds');
  const floorBounds = [[corners[0],corners[1]],[corners[2],corners[3]]];
  const runScene = () => page.evaluate(args => window.sceneTest(args), {files,bankUrl,floorBounds,viewport,scale,costumeUrls});
  const {source:raw,scaled,thumbs,...measures} = await runScene();
  for (const [n,b64] of [['source',raw],['scaled',scaled],...Object.entries(thumbs).map(([k,v])=>['thumb-'+k,v])]) await writeFile(path.join(scratch,n+'.png'),Buffer.from(b64,'base64'));
  await writeFile(path.join(scratch,'measurements.json'),JSON.stringify({productRevision,viewport,scale,...measures},null,2));
  console.log('Default camera', measures.pixelsPerUnit, 'px/unit', measures.measurements.map(m=>m.pixels.toFixed(2)), measures.chair);
  if (!sceneOnly) {
    const clips = await page.evaluate(({model,bankUrl}) => window.setupMotion(model,bankUrl),
      {model:'/leader.glb',bankUrl});
    const catalog = JSON.parse(await readFile(path.join(home,'export2/clips.json'),'utf8')).clips;
    for (const meta of catalog) {
      const name = meta.name;
      const clip = clips.find(c => c.name === name);
      if (!clip) throw Error('Missing animation ' + name);
      const duration = clip.duration;
      const frames = Math.max(2, Math.round(duration * 10));
      const dir = path.join(scratch,name);
      await mkdir(dir,{recursive:true});
      const sampleFrame = async (t, target) => {
        const b64 = await page.evaluate(({name,t})=>window.frame(name,t),{name,t});
        await writeFile(path.join(dir,target+'.png'),Buffer.from(b64,'base64'));
      };
      for (let i=0; i<frames; i++) {
        await sampleFrame(i/(meta.loop ? frames : frames-1), String(i).padStart(3,'0'));
      }
      await sampleFrame(meta.representative,'representative');
      console.log(name, frames + ' frames');
    }
  }
  if (errors.length) throw Error([...new Set(errors)].join('\n'));
} finally {
  await browser.close();
}
