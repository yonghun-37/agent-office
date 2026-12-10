import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AnimationMixer, Box3, Triangle, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { equipmentAsset, equipmentTag, reltestEquipment } from '../src/props/catalog.ts';
import { processPorts } from '../src/oht-ports.ts';
import { OHT_HEIGHT } from '../src/oht-network.ts';
import { instrumentPose } from '../src/character-motion.ts';
import { catalog } from '../src/editor/catalog.ts';
import { validateManifest } from '../src/manifest.ts';

const json = path => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const manifest = json('../public/manifest.json');
const schema = json('../public/manifest.schema.json');
const families = {
  'tag:test': ['memory-ate', 'tray-handler', 'turret-handler', 'slt-rack', 'bib-loader', 'wafer-prober', 'laser-repair', 'tape-reel'],
  'tag:reliability': ['burn-in-oven', 'htol-rack', 'thermal-shock', 'hast-vessel', 'thb-chamber', 'esd-tester', 'vibration-shaker', 'fa-bench', 'curve-tracer'],
};

test('all test and reliability tools can be placed, operated and selected by tag', () => {
  const config = structuredClone(manifest);
  const terminal = config.stations.find(s => s.id === 'terminal');
  terminal.fab_pool = Object.keys(families);
  const choices = catalog(config);
  for (const [tag, machines] of Object.entries(families)) {
    for (const machine of machines) {
      const type = 'rt-' + machine;
      assert.equal(equipmentTag(type), tag, type);
      const item = choices.find(entry => entry.type === type);
      assert.ok(item?.addable, type);
      assert.equal(item.label, reltestEquipment[type].label);
      assert.match(item.label, /[가-힣]/);
      assert.equal(item.tag, tag);
      assert.equal(item.defaultMotion, 'operate_panel');
      assert.deepEqual([0, 3, 5].map(t => instrumentPose(type, t, false, false)),
        ['operate_panel', 'inspect_crouch', 'clipboard_check']);
      assert.equal(instrumentPose(type, 3, false, true), 'idle');
    }
  }
  assert.equal(validateManifest(config, schema), config);
  config.cleanroom.equipment[0].prop.type = 'rt-missing';
  assert.throws(() => validateManifest(config, schema), /cleanroom\/equipment\/0\/prop\/type/);
});

test('each shipped work clip drives named parts and each compressed file matches its pinned hash', () => {
  const pack = json('../../tools/assets/sources.json').reltest;
  for (const slug of Object.values(families).flat()) {
    const path = equipmentAsset('rt-' + slug);
    assert.equal(path, '/assets/reltest/' + slug + '.glb');
    const data = readFileSync(new URL('../public' + path, import.meta.url));
    assert.ok(data.length < 70000, slug);
    assert.equal(createHash('sha256').update(data).digest('hex'), pack.files[slug + '.glb'], slug);
    const gltf = JSON.parse(data.toString('utf8', 20, 20 + data.readUInt32LE(12)));
    assert.ok(gltf.extensionsRequired.includes('EXT_meshopt_compression'), slug);
    assert.ok(gltf.materials.some(m => m.name === 'pkg-signal'), slug);
    const clip = gltf.animations.find(a => a.name === 'Work');
    assert.ok(clip?.channels.length, slug);
    for (const { target } of clip.channels) {
      assert.ok(gltf.nodes[target.node].name && gltf.nodes[target.node].name !== 'Body', slug);
    }
  }
});

test('working equipment leaves the lowering path clear for its destination carrier', async () => {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  async function load(path) {
    const bytes = readFileSync(new URL('../public' + path, import.meta.url));
    return loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  }
  const carriers = new Map();
  for (const kind of ['magazine', 'wafer-frame-cassette']) {
    const { scene } = await load('/assets/pkg/' + kind + '.glb');
    carriers.set(kind, new Box3().setFromObject(scene, true));
  }
  for (const machine of manifest.cleanroom.equipment.filter(item => item.prop.type in reltestEquipment)) {
    // Compare in the cabinet's local frame. The hoist and its load rotate with the port at handoff.
    const spec = { ...manifest.cleanroom, equipment: [{ ...machine, position: [0, 0, 0], yaw: 0 }] };
    const port = processPorts(spec).find(item => item.id === machine.id);
    if (!port) continue;
    const shaft = carriers.get(port.carrier).clone().translate(new Vector3(...port.position));
    shaft.min.y += .005; // Allow contact with the loading deck and GLB quantization.
    shaft.max.y = OHT_HEIGHT;
    const { scene, animations } = await load(equipmentAsset(machine.prop.type));
    const clip = animations.find(animation => animation.name === 'Work');
    const mixer = new AnimationMixer(scene);
    mixer.clipAction(clip).play();
    const triangle = new Triangle();
    const meshBounds = new Box3();
    for (let frame = 0; frame <= 48; frame++) {
      mixer.setTime(clip.duration * frame / 48);
      scene.updateMatrixWorld(true);
      scene.traverse(mesh => {
        if (!mesh.isMesh) return;
        const geometry = mesh.geometry;
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        if (!meshBounds.copy(geometry.boundingBox).applyMatrix4(mesh.matrixWorld).intersectsBox(shaft)) return;
        const indices = geometry.index;
        const vertex = (out, index) => out.fromBufferAttribute(geometry.attributes.position, indices.getX(index))
          .applyMatrix4(mesh.matrixWorld);
        for (let i = 0; i < indices.count; i += 3) {
          vertex(triangle.a, i);
          vertex(triangle.b, i + 1);
          vertex(triangle.c, i + 2);
          assert.ok(!shaft.intersectsTriangle(triangle), machine.id + ' carrier path at frame ' + frame);
        }
      });
    }
  }
});
