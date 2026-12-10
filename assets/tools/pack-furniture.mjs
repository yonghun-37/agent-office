// Pack the raw, Y-up GLBs emitted by office-furniture.py and check the deployed geometry.
import assert from 'node:assert/strict';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, getBounds, meshopt, prune, resample, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sources from './sources.json' with { type: 'json' };

const raw = process.argv[2];
if (!raw) throw new Error('Pass the directory of raw office-furniture.py exports.');
const output = process.argv[3] ?? fileURLToPath(new URL('../../' + sources.furniture.repositoryDirectory + '/', import.meta.url));
const files = (await readdir(raw)).filter(file => file.endsWith('.glb')).sort();
assert.deepEqual(files, Object.keys(sources.furniture.files).sort(), 'Raw furniture inventory');
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder,
});

const packed = new Map();
for (const file of files) {
  const doc = await io.read(join(raw, file));
  await doc.transform(resample(), weld(), dedup(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  const bytes = await io.writeBinary(doc);
  const root = (await io.readBinary(bytes)).getRoot();
  assert(root.listExtensionsRequired().some(ext => ext.extensionName === 'EXT_meshopt_compression'), file);
  assert(root.listMaterials().some(material => material.getName() === 'Accent'), file + ' accent');
  const { min, max } = getBounds(root.listScenes()[0]);
  assert(min.every(Number.isFinite) && max.every(Number.isFinite), file + ' geometry');
  assert(Math.abs(min[1]) < .001, file + ' base height ' + min[1]);
  for (const axis of [0, 2]) assert(Math.abs(min[axis] + max[axis]) < .002, file + ' base center');
  if (['serverRack.glb', 'wallClock.glb', 'vendingMachine.glb'].includes(file)) {
    assert(root.listAnimations().some(clip => clip.listChannels().length), file + ' loop');
  }
  if (file === 'speedGate.glb') {
    const clip = root.listAnimations().find(clip => clip.getName() === 'Open');
    const wings = clip?.listChannels().map(channel => channel.getTargetNode().getName()).sort();
    assert.deepEqual(wings, ['WingLeft', 'WingRight'], 'Gate clip must move both wings');
  }
  if (file === 'speedGate.glb' || file === 'glassPartition.glb') {
    assert.equal(root.listMaterials().find(mat => mat.getName() === 'Tinted glass')?.getAlphaMode(), 'BLEND');
  }
  assert(bytes.byteLength <= 250000, file + ' exceeds 250 KB');
  packed.set(file, bytes);
}

await mkdir(output, { recursive: true });
for (const [file, bytes] of packed) {
  await writeFile(join(output, file), bytes);
  console.log(file, bytes.byteLength, 'bytes');
}
