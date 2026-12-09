// Validate the shipped bytes, decoded attributes, shared bind and actual mixer playback.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { home, out, requireAsset, costumes, props, bank, codec } from './assets_v2.mjs';
const { inspect } = requireAsset('@gltf-transform/functions');
const validator = requireAsset('gltf-validator');
const {io} = await codec();
const { AnimationMixer, LoopOnce, PropertyBinding, Vector3 } = await import(
  join(dirname(requireAsset.resolve('three')), 'three.module.js')
);
const { GLTFLoader } = await import(requireAsset.resolve('three/addons/loaders/GLTFLoader.js'));
const { MeshoptDecoder } = await import(requireAsset.resolve('three/addons/libs/meshopt_decoder.module.js'));
const { clone } = await import(requireAsset.resolve('three/addons/utils/SkeletonUtils.js'));
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const names = ('idle idle_look_around idle_stretch walk walk_fast run sit_down sit_idle stand_up typing typing_fast mouse_click read_screen ' +
  'think talk talk_listen nod_yes shake_no wave point present cheer celebrate_jump sad error_shock facepalm coffee_drink carry_box ' +
  'push_cart scan_badge air_shower_spin gown_up wait_tap_foot sleep_doze').split(' ');
const spec = JSON.parse(await readFile(join(out,'clips.json')));
const metadata = new Map(spec.clips.map(c => [c.name,c]));
assert.deepEqual([...metadata.keys()].sort(), names.toSorted());
assert.equal(spec.fps,24);
const report = {validator:validator.version(),files:{},playbacks:0};
const validation = async (bytes, path) => {
  const {issues} = await validator.validateBytes(bytes,{uri:path,maxIssues:30});
  assert.equal(issues.numErrors,0, path+' '+JSON.stringify(issues));
  return issues.numWarnings;
};
let bind;
const slotParents = {hand_L_prop:'Hand.L',hand_R_prop:'Hand.R',head_top:'Head'};
const requiredSlots = new Set(['Primary','Secondary','Accent']);
const p = new Vector3();

function sampleSkin(instance, selected, time, mixer) {
  mixer.setTime(time);
  instance.updateMatrixWorld(true);
  const coords = [];
  for (const [mesh,index] of selected) {
    mesh.getVertexPosition(index,p).applyMatrix4(mesh.matrixWorld);
    coords.push(...p.toArray());
  }
  assert(coords.every(Number.isFinite));
  return coords;
}

function play(loaded, animations, file) {
  const instance = clone(loaded.scene);
  const meshes = [];
  instance.traverse(obj => { if (obj.isSkinnedMesh) meshes.push(obj); });
  assert(meshes.length > 0,file);
  const mixer = new AnimationMixer(instance);
  // Sample actual surfaces spread across all material primitives, including the face and shoes.
  const selected = meshes.flatMap(mesh => Array.from({length:64},(_,i) =>
    [mesh,Math.floor(i*mesh.geometry.getAttribute('position').count/64)]));
  for (const clip of animations) {
    for (const track of clip.tracks) {
      const target = PropertyBinding.parseTrackName(track.name);
      assert(instance.getObjectByName(target.nodeName)?.isBone, file+' '+track.name);
    }
    const meta = metadata.get(clip.name);
    const action = mixer.clipAction(clip).setLoop(LoopOnce,1);
    action.clampWhenFinished=true;
    action.reset().play();
    const start = sampleSkin(instance,selected,0,mixer);
    const poses = [.21,meta.representative,.77].map(t => sampleSkin(instance,selected,t*clip.duration,mixer));
    assert(poses.some(pose => start.some((v,i)=>Math.abs(v-pose[i])>.0001)), file+' static '+clip.name);
    if (meta.loop) {
      const end = sampleSkin(instance,selected,clip.duration,mixer);
      assert(start.every((v,i)=>Math.abs(v-end[i])<.001),file+' loop seam '+clip.name);
    }
    action.stop();
    report.playbacks++;
  }
  mixer.uncacheRoot(instance);
}

for (const encoding of ['', 'meshopt']) {
  let clips, bankNodes;
  for (const file of [bank,...costumes,...props]) {
    const relative = join(encoding,file), path = join(out,relative);
    const bytes = await readFile(path), doc = await io.read(path), root = doc.getRoot();
    const metrics = inspect(doc);
    const warnings = await validation(bytes,relative);
    let decodedWarnings = 0;
    if (encoding) {
      const ext = root.listExtensionsUsed().find(e=>e.extensionName==='EXT_meshopt_compression');
      assert(ext,relative);
      ext.dispose();
      decodedWarnings = await validation(await io.writeBinary(doc),relative+' decoded');
    }
    const loaded = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
    report.files[relative] = {bytes:bytes.length,warnings,decodedWarnings,
      triangles:metrics.meshes.properties.reduce((n,m)=>n+m.glPrimitives,0)};
    if (file === bank) {
      assert.equal(root.listMeshes().length,0);
      bankNodes = new Map(root.listNodes().map(node=>[node.getName(),node]));
      clips = loaded.animations;
      assert.deepEqual(clips.map(c=>c.name).sort(),names.toSorted());
      for (const clip of clips) {
        const meta = metadata.get(clip.name);
        assert(Math.abs(clip.duration-meta.frames/spec.fps)<.0001, clip.name);
        assert(clip.tracks.length>0);
        for (const track of clip.tracks) {
          if (track.name === 'Hips.position') {
            // Vertical bounce and seat drop are local, horizontal displacement stays zero.
            assert(track.values.every((v,i)=>i%3===1 || Math.abs(v)<.00001),'root motion '+clip.name);
          }
        }
      }
    } else if (costumes.includes(file)) {
      assert.equal(loaded.animations.length,0);
      assert.equal(root.listSkins().length,1);
      const skin = root.listSkins()[0];
      const joints=skin.listJoints();
      assert.equal(joints.length,19,file);
      for (const joint of joints) {
        const reference = bankNodes.get(joint.getName());
        assert.equal(reference.getParentNode()?.getName(),joint.getParentNode()?.getName());
        assert(joint.getMatrix().every((v,i)=>Math.abs(v-reference.getMatrix()[i])<.000001),
          file+' bank bind mismatch on '+joint.getName());
      }
      const signature=joints.map((j,i)=>[j.getName(),j.getParentNode()?.getName(),j.getMatrix(),skin.getInverseBindMatrices().getElement(i,[])]);
      if (!bind) bind=signature;
      assert.deepEqual(signature,bind,file);
      for (const [name,parent] of Object.entries(slotParents)) {
        assert.equal(joints.find(j=>j.getName()===name)?.getParentNode()?.getName(),parent);
      }
      const prims=root.listMeshes().flatMap(m=>m.listPrimitives());
      const mats=prims.map(prim=>prim.getMaterial()?.getName());
      for (const name of file.startsWith('generic') ? requiredSlots : ['Accent']) assert(mats.includes(name),file+' '+name);
      for (const prim of prims) {
        if (requiredSlots.has(prim.getMaterial()?.getName())) assert(!prim.getAttribute('COLOR_0'),file+' tinted slot');
      }
      play(loaded,clips,relative);
    } else {
      assert(root.listMeshes().length>0);
      assert.equal(root.listSkins().length,0);
    }
  }
}
const work = join(home,'.work-v2');
await mkdir(work,{recursive:true});
await writeFile(join(work,'validation.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({files:Object.keys(report.files).length,clips:names.length,playbacks:report.playbacks,
  warnings:Object.values(report.files).reduce((sum,f)=>sum+f.warnings+f.decodedWarnings,0)}));
