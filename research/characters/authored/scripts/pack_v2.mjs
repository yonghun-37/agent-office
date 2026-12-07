// node pack_v2.mjs [relative GLB names]; no arguments builds the entire catalog.
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { raw, out, codec, requireAsset, costumes, props, bank } from './assets_v2.mjs';
const { EXTMeshoptCompression, KHRMeshQuantization } = requireAsset('@gltf-transform/extensions');
const { dedup, prune, reorder, quantize, resample, weld } = requireAsset('@gltf-transform/functions');
const {io, MeshoptEncoder} = await codec();
const files = process.argv.length > 2 ? process.argv.slice(2) : [...costumes, ...props, bank];

for (const file of files) {
  const doc = await io.read(join(raw,file));
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (file === bank) {
    await doc.transform(resample({tolerance:0.00001}));
  } else {
    // Blender writes skinned geometry under an identity armature. A scene root avoids
    // NODE_SKINNED_MESH_NON_ROOT and preserves the unmodified rest space.
    for (const node of root.listNodes().filter(n => n.getSkin() && n.getParentNode())) {
      const previous = node.getWorldMatrix();
      scene.addChild(node);
      assert.deepEqual(node.getWorldMatrix(),previous);
    }
    for (const mesh of root.listMeshes()) {
      for (const prim of mesh.listPrimitives()) {
        prim.setAttribute('TEXCOORD_0',null);
        // Blender also exports the active color layer on solid-color fabric slots.
        // Three multiplies it into the material tint, so remove it on recolorable fabric.
        if (['Primary','Secondary','Accent'].includes(prim.getMaterial()?.getName())) {
          prim.setAttribute('COLOR_0',null);
        }
      }
    }
    await doc.transform(weld(), prune({keepLeaves:true, keepAttributes:true}), dedup({keepUniqueNames:true}));
  }
  const plain = join(out,file), compact = join(out,'meshopt',file);
  await mkdir(dirname(plain),{recursive:true});
  await mkdir(dirname(compact),{recursive:true});
  await io.write(plain,doc);
  if (file !== bank) {
    // Preserve every triangle, garment rim and strand. Keep float positions and
    // inverse binds so the plain and compressed rigs have identical transforms.
    await doc.transform(reorder({encoder:MeshoptEncoder,target:'size'}),
      quantize({pattern:/^(NORMAL|COLOR_0|WEIGHTS_0)$/,quantizeNormal:14,quantizeColor:12,quantizeWeight:12}));
    doc.createExtension(KHRMeshQuantization).setRequired(true);
  }
  const compression = doc.createExtension(EXTMeshoptCompression).setRequired(true);
  if (file === bank) compression.setEncoderOptions({method:EXTMeshoptCompression.EncoderMethod.FILTER});
  await io.write(compact,doc);
  if (file === bank) await copyFile(join(raw,'clips.json'),join(out,'clips.json'));
}
