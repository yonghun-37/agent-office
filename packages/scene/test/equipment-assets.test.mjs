import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AnimationMixer, Box3, Triangle, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { furnitureModelTypes, isFurnitureModel } from '../dist/props/catalog.js';
import { createDefaultOffice } from '@agent-office/world';
import { equipmentDock, itemBounds, OHT_HEIGHT } from '@agent-office/world/scene';
const office = createDefaultOffice();
const runtime = new URL('../../../assets/runtime/', import.meta.url);
const pack = JSON.parse(readFileSync(new URL('../../../assets/tools/sources.json', import.meta.url))).reltest;
test('each shipped work clip drives named parts and each compressed file matches its pinned hash', () => {
  for (const file of Object.keys(pack.files)) {
    const slug = file.slice(0, -4);
    const path = 'reltest/' + file;
    const data = readFileSync(new URL(path, runtime));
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
    const bytes = readFileSync(new URL(path, runtime));
    return loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  }
  const carriers = new Map();
  for (const kind of ['magazine', 'wafer-frame-cassette']) {
    const { scene } = await load('pkg/' + kind + '.glb');
    carriers.set(kind, new Box3().setFromObject(scene, true));
  }
  let checked = 0;
  for (const [id, machine] of Object.entries(office.world.items)) {
    if (!machine.type.startsWith('rt-')) continue;
    const port = equipmentDock(id, { ...machine, pose: [0, 0, 0, 0] });
    if (!port) continue;
    checked++;
    const kind = ['rt-wafer-prober', 'rt-laser-repair'].includes(machine.type) ? 'wafer-frame-cassette' : 'magazine';
    const shaft = carriers.get(kind).clone().translate(new Vector3(...port.position));
    shaft.min.y += .005; // Allow contact with the loading deck and GLB quantization.
    shaft.max.y = OHT_HEIGHT;
    const { scene, animations } = await load('reltest/' + machine.type.slice(3) + '.glb');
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
          assert.ok(!shaft.intersectsTriangle(triangle), id + ' carrier path at frame ' + frame);
        }
      });
    }
  }
  assert.equal(checked, 12);
});

test('the shipped TC bonder deposits eight individual layers under the shared busy animation', async () => {
  const bytes = readFileSync(new URL('hbm/tc-bonder.glb', runtime));
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  const mixer = new AnimationMixer(gltf.scene);
  mixer.clipAction(gltf.animations.find(clip => clip.name === 'Work')).play();
  const dies = gltf.scene.children.filter(node => node.name.startsWith('Stack_die_'))
    .sort((a, b) => a.name.localeCompare(b.name));
  assert.equal(dies.length, 8);
  const layers = () => dies.filter(die => die.position.x > 0);
  assert.equal(layers().length, 0);
  for (let placed = 1; placed <= 8; placed++) {
    // One transfer per second. At the end of each stroke the head has released the die.
    mixer.update(1);
    assert.deepEqual(layers(), dies.slice(0, placed));
    const top = layers().at(-1);
    if (placed > 1) {
      const below = dies[placed - 2];
      assert.ok(Math.abs(top.position.x - below.position.x) < .002);
      assert.ok(Math.abs(top.position.z - below.position.z) < .002);
      assert.ok(top.position.y - below.position.y > .09);
    }
  }
});


test('deployed furnishings and working machines stay inside their default navigation footprint', async () => {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  let machines = 0;
  const furniture = new Set();
  for (const [id, item] of Object.entries(office.world.items)) {
    const fixture = isFurnitureModel(item.type);
    const equipment = /^(pkg|hbm|rt)-(.+)$/.exec(item.type);
    if (!fixture && !equipment) continue;
    const file = fixture ? 'furniture/' + item.type :
      (equipment[1] === 'rt' ? 'reltest' : equipment[1]) + '/' + equipment[2];
    const bytes = readFileSync(new URL(file + '.glb', runtime));
    const { scene, animations } = await loader.parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
    scene.position.fromArray(item.pose);
    scene.rotation.y = item.pose[3] * Math.PI / 180;
    scene.scale.fromArray(item.scale ?? [1, 1, 1]);
    const sweep = new Box3().setFromObject(scene, true);
    if (equipment) {
      machines++;
      const clip = animations.find(clip => clip.name === 'Work');
      assert.ok(clip?.duration > 0, id);
      const mixer = new AnimationMixer(scene);
      mixer.clipAction(clip).play();
      for (let i = 0; i < 32; i++) {
        mixer.update(clip.duration / 32);
        sweep.union(new Box3().setFromObject(scene, true));
      }
      const size = sweep.getSize(new Vector3());
      for (const [axis, expected] of [['x', 4.4], ['y', 3.8], ['z', 3.845]])
        assert.ok(Math.abs(size[axis] / expected - 1) <= .15, id + ' ' + axis);
    } else furniture.add(item.type);
    const [west, north, east, south] = itemBounds(item);
    const mm = .002;
    assert.ok(sweep.min.x >= west - mm && sweep.max.x <= east + mm &&
      sweep.min.z >= north - mm && sweep.max.z <= south + mm, id + ' exceeds its pad');
    if (item.tags.includes('partition')) {
      const actual = [sweep.min.x, sweep.min.z, sweep.max.x, sweep.max.z];
      assert.ok(item.footprint && [west, north, east, south].every((value, i) =>
        Math.abs(value - actual[i]) < mm), id + ' footprint must match the modeled base');
      assert.equal(item.visitable, false);
    }
  }
  assert.equal(machines, 40);
  assert.deepEqual(furniture, new Set(furnitureModelTypes));
});
