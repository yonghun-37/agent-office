// Pack the raw Blender exports for fab instruments, process, reliability and test equipment, and carriers.
import { mkdir, readdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { NodeIO } = require('@gltf-transform/core');
const { ALL_EXTENSIONS } = require('@gltf-transform/extensions');
const { dedup, getBounds, meshopt, prune, resample, weld } = require('@gltf-transform/functions');
const { MeshoptDecoder, MeshoptEncoder } = require('meshoptimizer');
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder,
});
const counts = { instruments: 7, pkg: 12, hbm: 11, reltest: 17, metrology: 12, carriers: 2 };
const raw = process.argv[2];
const pack = process.argv[3] ?? 'instruments';
if (!raw || !Object.hasOwn(counts, pack)) {
  throw new Error('Usage: node pack-instruments.mjs RAW_DIRECTORY [instruments|pkg|hbm|reltest|metrology|carriers]');
}
const output = fileURLToPath(new URL(`../runtime/${pack === 'carriers' ? 'pkg' : pack}/`, import.meta.url));
await mkdir(output, { recursive: true });
const files = (await readdir(raw)).filter(file => file.endsWith('.glb')).sort();
assert.equal(files.length, counts[pack], `Incomplete ${pack} exports`);
if (pack === 'carriers') assert.deepEqual(files, ['magazine.glb', 'wafer-frame-cassette.glb']);
let size = 0;
for (const file of files) {
  const doc = await io.read(join(raw, file));
  await doc.transform(resample(), weld(), dedup(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  const path = join(output, file);
  await io.write(path, doc);
  const check = (await io.read(path)).getRoot();
  assert(check.listExtensionsRequired().some(ext => ext.extensionName === 'EXT_meshopt_compression'));
  if (pack === 'carriers') {
    const meshes = check.listNodes().filter(node => node.getMesh()).map(node => node.getName()).sort();
    assert.deepEqual(meshes, ['Body', ...Array.from({ length: 8 }, (_, i) => 'Payload0' + (i + 1))]);
    const { min, max } = getBounds(check.listScenes()[0]);
    assert(Math.abs(min[1]) < .001 && Math.abs(max[1] - 1) < .001, file + ' base and grip');
    for (const axis of [0, 2]) assert(Math.abs(min[axis] + max[axis]) < .001, file + ' base center');
    const bytes = (await stat(path)).size;
    assert(bytes < 40000, file + ' exceeds carrier size limit');
    size += bytes;
    console.log(file, bytes, 'bytes');
    continue;
  }
  assert.equal(check.listAnimations().length, 1);
  assert(check.listAnimations()[0].listChannels().length > 0);
  if (pack !== 'instruments') {
    const [clip] = check.listAnimations();
    assert.equal(clip.getName(), 'Work', file);
    const body = check.listNodes().find(node => node.getName() === 'Body');
    assert(body?.getMesh(), `${file}: missing fixed body`);
    const meshNames = new Set(check.listNodes().filter(node => node.getMesh()).map(node => node.getName()));
    for (const side of ['front','back','left','right','roof']) {
      for (const kind of ['panel','glass','frame']) {
        assert(meshNames.has(`housing_${kind}_${side}`), `${file}: missing ${kind} on ${side}`);
      }
    }
    const materials = new Set(check.listMaterials().map(material => material.getName()));
    for (const name of ['pkg-body', 'pkg-accent', 'pkg-signal']) assert(materials.has(name), `${file}: ${name}`);
    for (const channel of clip.listChannels()) {
      const part = channel.getTargetNode();
      assert(part?.getName().startsWith('mechanism_'), `${file}: expected a named moving part`);
    }
  } else {
    assert.equal(check.listMeshes().flatMap(mesh => mesh.listPrimitives()).length, 2);
  }
  const { min, max } = getBounds(check.listScenes()[0]);
  if (pack !== 'instruments') {
    // Full query station, including its keyboard shelf: width, height, depth in metres.
    for (const [axis, target] of [4.4, 3.8, 3.845].entries()) {
      assert(Math.abs((max[axis] - min[axis]) / target - 1) <= .15, `${file}: equipment axis ${axis} vs queryTool`);
    }
  } else {
    assert(max[0] - min[0] <= 4.4 && max[2] - min[2] <= 3.2, file);
  }
  const bytes = (await stat(path)).size;
  if (pack !== 'instruments') assert(bytes <= 90000, file + ' exceeds 90,000 bytes');
  size += bytes;
  console.log(file, bytes, 'bytes');
}
if (pack === 'instruments') assert(size <= 1500000);
console.log(size, 'bytes total');
