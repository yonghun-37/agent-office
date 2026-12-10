// node gowning/pack.mjs RAW_DIRECTORY OUTPUT_GLB
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { resample } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

const [work, output] = process.argv.slice(2);
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions([EXTMeshoptCompression])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(join(work, 'animations.glb'));
const metadata = JSON.parse(await readFile(join(work, 'clips.json'), 'utf8'));
for (const clip of doc.getRoot().listAnimations()) {
  const { suitSwapFrame } = metadata.clips.find(c => c.name === clip.getName());
  if (Number.isInteger(suitSwapFrame)) clip.setExtras({ ...clip.getExtras(), suitSwapFrame });
}
await doc.transform(resample({ tolerance: .00001 }));
doc.createExtension(EXTMeshoptCompression).setRequired(true)
  .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
await io.write(output, doc);
