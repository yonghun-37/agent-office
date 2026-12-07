// Share the exact Three.js and glTF Transform builds already installed by the PoC.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
export const home = fileURLToPath(new URL('../', import.meta.url));
export const raw = join(home, '.work-v2/raw');
export const out = join(home, 'export2');
export const requireAsset = createRequire(new URL('../../../../poc/tools/assets/package.json', import.meta.url));
export const members = ['leader','steward','query','research','structure','spc','equipment','qa','junior','senior','infra','generic'];
export const costumes = members.flatMap(name => [name + '.glb', name + '-suit.glb']);
export const props = ['coffee-cup','tablet','clipboard','foup','laptop'].map(name => 'props/' + name + '.glb');
export const bank = 'animations.glb';

export async function codec() {
  const { NodeIO } = requireAsset('@gltf-transform/core');
  const { ALL_EXTENSIONS } = requireAsset('@gltf-transform/extensions');
  const { MeshoptDecoder, MeshoptEncoder } = requireAsset('meshoptimizer');
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({'meshopt.decoder':MeshoptDecoder, 'meshopt.encoder':MeshoptEncoder});
  return {io, MeshoptEncoder};
}
