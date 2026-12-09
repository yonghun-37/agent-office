// Use the same glTF Transform and meshoptimizer versions as the product asset build.
import { createRequire } from 'node:module';
import { mkdir, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(new URL('../../../../poc/tools/assets/package.json', import.meta.url));
const { NodeIO } = require('@gltf-transform/core');
const { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } = require('@gltf-transform/extensions');
const { inspect, quantize, reorder, simplify } = require('@gltf-transform/functions');
const { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } = require('meshoptimizer');
const [source, dest] = process.argv.slice(2);
if (!source || !dest) throw new Error('Usage: node pack.mjs RAW_DIR EXPORT_DIR');
await mkdir(dest, { recursive: true });
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder,
});
let sharedBind;
const files = (await readdir(source)).filter(n => n.endsWith('.glb')).sort();
assert.equal(files.length, 10);
for (const file of files) {
  const doc = await io.read(join(source,file));
  const initial = inspect(doc).meshes.properties[0].glPrimitives;
  await doc.transform(
    simplify({simplifier: MeshoptSimplifier, ratio: Math.min(1,5390/initial), error: .0018}),
    reorder({encoder: MeshoptEncoder, target:'size'}),
    // Leave positions and inverse-bind matrices in a common coordinate system.
    quantize({pattern: /^(COLOR|WEIGHTS)_0$/, quantizeColor: 12}),
  );
  // The OCTAHEDRAL filter decodes normals to normalized signed bytes.
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({method: EXTMeshoptCompression.EncoderMethod.FILTER});
  const path = join(dest,file);
  await io.write(path,doc);
  const decoded = await io.read(path);
  const root = decoded.getRoot();
  const report = inspect(decoded);
  assert.equal(root.listSkins().length,1);
  const skin = root.listSkins()[0];
  const bind = skin.listJoints().map((node,i) => [
    node.getName(),node.getParentNode()?.getName(),node.getMatrix(),
    skin.getInverseBindMatrices().getElement(i,[]),
  ]);
  if (!sharedBind) sharedBind=bind;
  assert.deepEqual(bind,sharedBind);
  assert.equal(bind.length,16);
  assert.equal(root.listMeshes().length,1);
  assert.equal(root.listAnimations().length,0);
  const mesh = root.listMeshes()[0];
  const primitive = mesh.listPrimitives()[0];
  assert.equal(mesh.listPrimitives().length,1);
  const weights = primitive.getAttribute('WEIGHTS_0');
  const joints = primitive.getAttribute('JOINTS_0');
  assert.ok(primitive.getAttribute('COLOR_0'));
  let blended = 0;
  for (let i=0; i<weights.getCount(); i++) {
    const w=weights.getElement(i,[]);
    assert.ok(Math.abs(w.reduce((a,b)=>a+b,0)-1)<.008);
    assert.ok(joints.getElement(i,[]).every(j=>j>=0 && j<bind.length));
    if (w.filter(v=>v>0).length>1) blended++;
  }
  assert.ok(blended>0);
  const bytes=(await stat(path)).size;
  const tris=report.meshes.properties[0].glPrimitives;
  assert.ok(bytes<400000);
  assert.ok(tris>=3000 && tris<=6000);
  console.log(file,tris,bytes,blended);
}
