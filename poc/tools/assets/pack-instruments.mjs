// Input is the directory of raw Blender exports from fab-instruments.py.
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
const raw = process.argv[2];
if (!raw) throw new Error('Pass the directory with the seven raw Blender exports.');
const output = fileURLToPath(new URL('../../web/public/assets/instruments/', import.meta.url));
await mkdir(output, { recursive: true });
const files = (await readdir(raw)).filter(file => file.endsWith('.glb')).sort();
assert.equal(files.length, 7);
let size = 0;
for (const file of files) {
  const doc = await io.read(join(raw, file));
  await doc.transform(resample(), weld(), dedup(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  const path = join(output, file);
  await io.write(path, doc);
  const check = (await io.read(path)).getRoot();
  assert(check.listExtensionsRequired().some(ext => ext.extensionName === 'EXT_meshopt_compression'));
  assert.equal(check.listAnimations().length, 1);
  assert(check.listAnimations()[0].listChannels().length > 0);
  assert.equal(check.listMeshes().flatMap(mesh => mesh.listPrimitives()).length, 2);
  const { min, max } = getBounds(check.listScenes()[0]);
  assert(max[0] - min[0] <= 4.4 && max[2] - min[2] <= 3.2, file);
  const bytes = (await stat(path)).size;
  size += bytes;
  console.log(file, bytes, 'bytes');
}
assert(size <= 1500000);
console.log(size, 'bytes total');
