// Pack the Blender cuts in their original bind space. All parts share the exact same inverse binds.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, dequantize, prune, quantize, reorder, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const raw = process.argv[2];
const checkOnly = raw === '--check';
const record = raw === '--record';
const exportGeometry = !checkOnly && !record;
const review = process.argv[3];
if (!raw) throw new Error('Usage: node avatar/pack.mjs RAW_DIRECTORY [DECODED_REVIEW_DIR] | --record | --check');
const tools = fileURLToPath(new URL('../', import.meta.url));
const out = join(tools, '../../web/public/assets/characters');
const catalog = JSON.parse(await readFile(join(exportGeometry ? raw : out, 'avatar-catalog.json'), 'utf8'));
const parts = catalog.thumbnails.order.filter(id => !['hair/bald','facialHair/none'].includes(id));
parts.push(...Object.values(catalog.suits).map(suit => 'uniform/'+suit.overlay));
parts.push(...catalog.parts.body.map(id => 'body/' + id + '-suit'));
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder,
});
const files = {};
const sizes = {};
const canonical = (await io.read(join(out, 'leader.glb'))).getRoot().listSkins()[0];
const bindLocal = canonical.listJoints().map(joint => joint.getMatrix());
const joints = canonical.listJoints().map(joint => joint.getName());
const inverseBind = canonical.getInverseBindMatrices().getArray();
assert.equal(joints.length, 19);
const slots = ['skin','hair','hairAccent','hairGradient','top','topAccent','bottom','shoes','accessory','shell'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
for (const id of parts.sort()) {
  const file = 'parts/' + id + '.glb';
  const path = join(out, file);
  if (exportGeometry) {
    const doc = await io.read(join(raw, id + '.glb'));
    const root = doc.getRoot();
    const scene = root.listScenes()[0];
    for (const node of root.listNodes().filter(n => n.getSkin())) {
      const bind = node.getWorldMatrix();
      scene.addChild(node);
      assert.deepEqual(node.getWorldMatrix(), bind);
    }
    // Keep original local coordinates and skeleton matrices, including the three prop sockets.
    for (const prim of root.listMeshes().flatMap(mesh => mesh.listPrimitives())) {
      if (prim.getMaterial().getName() !== 'trim') prim.setAttribute('COLOR_0', null);
      prim.setAttribute('TEXCOORD_0', null);
    }
    await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: .44, error: .002 }),
      prune({keepLeaves:true, keepAttributes:true}), dedup({keepUniqueNames:true}),
      reorder({encoder:MeshoptEncoder,target:'size'}),
      quantize({pattern:/^(NORMAL|COLOR_0|WEIGHTS_0)$/, quantizeNormal:8,quantizeColor:8,quantizeWeight:8}));
    // The left-hand sides of geometry seams have independent streams across different part files.
    // Rounding positions on one common 0.122 mm grid improves compression without introducing cracks.
    for (const prim of root.listMeshes().flatMap(m => m.listPrimitives())) {
      const values = prim.getAttribute('POSITION').getArray();
      for (let i=0; i<values.length; i++) values[i] = Math.round(values[i]*8192)/8192;
      if (prim.getMaterial().getName() === 'hairGradient') {
        // Root-to-tip UVs stay attached to the pony during animation. Each
        // performer supplies a small 1D texture for its current dye palette.
        const positions = prim.getAttribute('POSITION');
        const top = positions.getMax([])[1], bottom = positions.getMin([])[1];
        const uv = new Uint8Array(positions.getCount() * 2);
        for (let i = 0; i < positions.getCount(); i++) {
          uv[i * 2] = Math.round(255 * (top - values[i * 3 + 1]) / (top - bottom));
          uv[i * 2 + 1] = 128;
        }
        prim.setAttribute('TEXCOORD_0', doc.createAccessor('root-to-tip', positions.getBuffer())
          .setType('VEC2').setArray(uv).setNormalized(true));
      }
      const indices = prim.getIndices();
      if (indices.getArray() instanceof Uint8Array) indices.setArray(Uint16Array.from(indices.getArray()));
    }
    doc.createExtension(EXTMeshoptCompression).setRequired(true);
    await mkdir(dirname(path), {recursive:true});
    await io.write(path,doc);
  }
  const bytes = await readFile(path);
  const decoded = await io.readBinary(bytes);
  const root = decoded.getRoot();
  const [skin] = root.listSkins();
  assert.deepEqual(joints,skin.listJoints().map(j => j.getName()),id);
  assert.deepEqual(bindLocal,skin.listJoints().map(j => j.getMatrix()),id);
  assert.deepEqual(inverseBind,skin.getInverseBindMatrices().getArray(),id);
  assert(root.listExtensionsRequired().some(ext => ext.extensionName === 'EXT_meshopt_compression'),id);
  for (const prim of root.listMeshes().flatMap(m => m.listPrimitives())) {
    const name = prim.getMaterial().getName();
    assert(name==='trim' || slots.includes(name), id+' material '+name);
    if (name==='hairGradient') assert(prim.getAttribute('TEXCOORD_0'),id+' missing root-to-tip UVs');
    if (name!=='trim') assert(!prim.getAttribute('COLOR_0'),id+' should use a plain material slot');
    assert(prim.getAttribute('JOINTS_0') && prim.getAttribute('WEIGHTS_0'), id);
  }
  const category = id.split('/')[0];
  const requiredSlots = {hair:['hair'],facialHair:['hair'],brows:['hair'],top:['top','topAccent'],body:['skin'],
    accessories:['accessory'],bottom:['bottom'],shoes:['shoes']};
  const materials = new Set(root.listMaterials().map(m => m.getName()));
  for (const slot of requiredSlots[category] ?? []) assert(materials.has(slot),id+' missing '+slot);
  if (category === 'hair' && catalog.twoToneHair.includes(id.split('/')[1])) {
    assert(materials.has('hairAccent') && materials.has('hairGradient'), id+' missing two-tone materials');
  }
  if (id.endsWith('-suit')) assert(materials.has('shell') && materials.has('topAccent'),id);
  if (review) await writeReview(decoded, join(review, file));
  files[file] = hash(bytes);
  sizes[id] = bytes.length;
  const limit = ['hair', 'facialHair', 'accessories'].includes(category) ? 40000 : 120000;
  assert(bytes.length < limit, id+' exceeds '+limit+' bytes');
}
const budget = {office: [], suit: []};
for (const look of Object.values(catalog.presets)) {
  const worn = Object.entries(look).filter(([k]) => k !== 'colors').flatMap(([k,item]) =>
    (Array.isArray(item) ? item : [item]).map(id=>sizes[k+'/'+id] ?? 0));
  const suited = ['body/'+look.body+'-suit', 'uniform/'+catalog.suits[look.top].overlay,
    'eyes/'+look.eyes,'brows/'+look.brows,...look.accessories.filter(id => ['round-glasses','square-glasses'].includes(id))
      .map(id => 'accessories/'+id)];
  budget.office.push(worn.reduce((a,b)=>a+b,0));
  budget.suit.push(suited.reduce((sum,id) => sum+sizes[id],0));
}
const total = Object.values(sizes).reduce((a,b)=>a+b,0);
assert(total < 2500000);
for (const sizes of Object.values(budget)) assert(Math.max(...sizes)<150000,'Preset exceeds 150 KB');
if (exportGeometry) await writeFile(join(out,'avatar-catalog.json'),await readFile(join(raw,'avatar-catalog.json')));
// Blender's GLB importer consumes these temporary, losslessly decoded evaluation copies.
async function writeReview(doc, path) {
  doc.getRoot().listExtensionsUsed().find(e => e.extensionName==='EXT_meshopt_compression')?.dispose();
  await doc.transform(dequantize());
  await mkdir(dirname(path),{recursive:true});
  await io.write(path,doc);
}
if (review) {
  for (const role of Object.keys(catalog.presets)) {
    for (const suffix of ['', '-suit']) {
      const file = role+suffix+'.glb';
      await writeReview(await io.read(join(out,file)),join(review,'original',file));
    }
  }
}
console.log(parts.length+' skinned Meshopt parts, '+total+' bytes. All bind matrices and socket names match leader.glb.');
for (const [kind, sizes] of Object.entries(budget)) {
  console.log(kind+' preset bytes: '+Math.min(...sizes)+'–'+Math.max(...sizes));
}
if (exportGeometry) process.exit(0); // Render thumbnail WebP before recording release hashes.
for (const file of ['avatar-catalog.json','parts/thumbnails.webp']) {
  const bytes = await readFile(join(out,file));
  files[file]=hash(bytes);
}
const deployed = (await readdir(join(out,'parts'),{recursive:true,withFileTypes:true}))
  .filter(file => file.isFile()).map(file => relative(out,join(file.parentPath,file.name)));
assert.deepEqual(deployed.sort(),Object.keys(files).filter(file => file.startsWith('parts/')).sort());
const libraryBytes = total + (await readFile(join(out,'avatar-catalog.json'))).length +
  (await readFile(join(out,'parts/thumbnails.webp'))).length;
assert(libraryBytes < 2500000,'Full part library including picker thumbnails exceeds 2.5 MB.');
const manifestPath=join(tools,'sources.json');
const sources=JSON.parse(await readFile(manifestPath));
if (checkOnly) {
  assert.deepEqual(sources.avatarParts.files,files);
} else {
  sources.avatarParts = {title:'모듈형 캐릭터 외형·미리보기',author:'Agent Office',
    credit:'Agent Office original, our own work',generator:'poc/tools/assets/avatar/export.py',
    repositoryDirectory:'poc/web/public/assets/characters',files};
  await writeFile(manifestPath,JSON.stringify(sources,null,2)+'\n');
}
console.log(libraryBytes+' bytes including catalog and thumbnails; '+Object.keys(files).length+' SHA-256 records.');
