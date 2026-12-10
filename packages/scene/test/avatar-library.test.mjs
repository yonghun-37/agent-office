import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import test from 'node:test';
import { AnimationMixer, Box3, Vector3 } from 'three';
import { avatarPartPaths } from '../dist/avatar.js';
import { getGltfTools } from '../dist/gltf.js';
import { OHT_HEIGHT } from '@agent-office/world/scene';

const assets = new URL('../../../assets/runtime/characters/', import.meta.url);
const catalog = JSON.parse(await readFile(new URL('avatar-catalog.json', assets)));
const manifest = JSON.parse(await readFile(new URL('../../world/data/v1/manifest.json', import.meta.url)));
const additions = {
  hair: ['mohawk', 'punk-spikes', 'long-dreads', 'dread-bun', 'afro', 'cornrows', 'box-braids',
    'space-buns', 'high-pigtails', 'two-tone-pony', 'pompadour', 'man-bun', 'hime', 'wolf-cut', 'shaved-lines'],
  facialHair: ['moustache', 'beard', 'sideburns', 'goatee'],
  accessories: ['pom-beanie', 'bucket-hat', 'bandana', 'earrings', 'oversize-headphones', 'round-sunglasses'],
};
// In the scene the office ceiling is 3.58 m, and the in-transit OHT payload
// rides 1.57 m below the rail.
const clearance = Math.min(3.58, OHT_HEIGHT - 1.57);

async function decode(file) {
  const bytes = await readFile(new URL(file, assets));
  const { loader } = await getGltfTools();
  return loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
}

test('every catalog choice has a unique picker tile and every modeled tile has a deployed GLB', async () => {
  const { columns, rows, order } = catalog.thumbnails;
  const choices = Object.entries(catalog.parts).flatMap(([slot, ids]) => ids.map(id => slot + '/' + id));
  assert.equal(new Set(order).size, order.length);
  assert.deepEqual([...order].sort(), choices.sort());
  assert.equal(rows, Math.ceil(order.length / columns));
  for (const [slot, ids] of Object.entries(additions)) {
    for (const id of ids) assert.ok(order.includes(slot + '/' + id), slot + '/' + id);
  }
  for (const id of choices.filter(id => !['facialHair/none', 'hair/bald'].includes(id))) {
    assert.ok((await stat(new URL('parts/' + id + '.glb', assets))).isFile(), id);
  }
});

test('bold parts decode on the head joint, fit the office, and stay inside their download budgets', async () => {
  for (const [slot, ids] of Object.entries(additions)) {
    for (const id of ids) {
      const path = slot + '/' + id;
      const file = 'parts/' + path + '.glb';
      assert.ok((await stat(new URL(file, assets))).size < 40_000, path + ' exceeds 40 KB');
      const gltf = await decode(file);
      assert.ok(gltf.parser.json.extensionsRequired.includes('EXT_meshopt_compression'), path);
      gltf.scene.updateMatrixWorld(true);
      const point = new Vector3();
      const materials = new Set();
      let highest = -Infinity;
      gltf.scene.traverse(mesh => {
        if (!mesh.isSkinnedMesh) return;
        materials.add(mesh.material.name);
        const { skinIndex, skinWeight, position } = mesh.geometry.attributes;
        for (let i = 0; i < position.count; i++) {
          assert.equal(mesh.skeleton.bones[skinIndex.getX(i)].name, 'Head', path);
          assert.equal(skinWeight.getX(i), 1, path);
          mesh.localToWorld(mesh.getVertexPosition(i, point));
          highest = Math.max(highest, point.y);
        }
      });
      assert.ok(materials.has(slot === 'accessories' ? 'accessory' : 'hair'), path);
      if (catalog.twoToneHair.includes(id)) {
        assert.ok(materials.has('hairAccent') && materials.has('hairGradient'), path);
      }
      const worldHeight = highest * manifest.characters.default.scale;
      assert.ok(worldHeight > 0 && worldHeight < clearance, path + ' at ' + worldHeight);
      const look = { ...catalog.presets.generic, [slot]: slot === 'accessories' ? [id] : id };
      assert.ok(avatarPartPaths(look, false).includes(path), path);
      assert.ok(!avatarPartPaths(look, true).includes(path), 'hood exposes ' + path);
    }
  }
  const files = await readdir(new URL('parts/', assets), {recursive: true, withFileTypes: true});
  let total = (await stat(new URL('avatar-catalog.json', assets))).size;
  for (const file of files.filter(entry => entry.isFile())) total += (await stat(file.parentPath + '/' + file.name)).size;
  assert.ok(total < 2_500_000, total + ' bytes including atlas and catalog');
});

test('the mohawk and afro clear the overhead load throughout the celebration jump', async t => {
  const bank = await decode('animations.glb');
  const jump = bank.animations.find(clip => clip.name === 'celebrate_jump');
  assert.ok(jump);
  for (const id of ['mohawk', 'afro']) {
    const { scene } = await decode('parts/hair/' + id + '.glb');
    scene.scale.setScalar(manifest.characters.default.scale);
    const mixer = new AnimationMixer(scene);
    mixer.clipAction(jump).play();
    let peak = 0;
    for (let frame = 0; frame <= 48; frame++) {
      mixer.setTime(jump.duration * frame / 48);
      scene.updateMatrixWorld(true);
      peak = Math.max(peak, new Box3().setFromObject(scene, true).max.y);
    }
    assert.ok(peak > 0 && peak < clearance, id + ' reaches ' + peak + ' m');
    t.diagnostic(id + ' peak ' + peak.toFixed(3) + ' m at office scale');
  }
});
