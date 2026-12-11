import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { loadModel } from '../dist/models.js';
function mockAssets(t) {
  globalThis.document = { baseURI: 'https://office.invalid/' };
  globalThis.location = new URL(document.baseURI);
  const NativeRequest = globalThis.Request;
  t.mock.method(globalThis, 'Request', class extends NativeRequest {
    constructor(input, options) { super(new URL(input, 'https://office.invalid'), options); }
  });
  globalThis.ProgressEvent ??= class ProgressEvent {};
  const requests = [];
  t.mock.method(globalThis, 'fetch', async request => {
    const path = new URL(request.url).pathname;
    requests.push(path);
    return new Response(readFileSync(new URL('../../../assets/runtime/' + path.slice('/assets/'.length), import.meta.url)));
  });
  return requests;
}

test('two placements of an authored clock share a download and independently tint and animate', async t => {
  const { OfficeFurnitureModels } = await import('../dist/props/furniture-models.js');
  const requests = mockAssets(t);
  const furniture = new OfficeFurnitureModels(() => {});
  const first = new THREE.Group(), second = new THREE.Group();
  const path = '/assets/furniture/wallClock.glb';
  const gltf = await loadModel(path);
  function paints(root) {
    const result = new Map();
    root.traverse(node => {
      if (node.isMesh) for (const material of [node.material].flat()) {
        result.set(material.name, '#' + material.color.getHexString());
      }
    });
    return result;
  }
  const originals = paints(gltf.scene);
  const [name, color] = [...originals].find(([name]) => name !== 'Accent');
  await Promise.all([
    furniture.add(first, 'wallClock', { colors: { [color]: '#123456' }, accent: '#efba19', scale: [2, 1, 3] }),
    furniture.add(second, 'wallClock'),
  ]);
  assert.deepEqual(requests, [path]);
  assert.deepEqual(first.scale.toArray(), [2, 1, 3]);
  assert.equal(paints(first).get(name), '#123456');
  assert.equal(paints(first).get('Accent'), '#efba19');
  assert.deepEqual(paints(second), originals);
  const pose = () => {
    const values = [];
    first.traverse(node => values.push(...node.quaternion.toArray()));
    return values;
  };
  const rest = pose();
  furniture.update(1.0, true);
  assert.deepEqual(pose(), rest, 'reduced motion freezes the clock');
  furniture.update(1.0, false);
  assert.notDeepEqual(pose(), rest, 'the clock hands advance');
});

test('the gate clip clears the passage, reverses on approach and snaps with reduced motion', async t => {
  const { SpeedGate } = await import('../dist/speed-gate.js');
  mockAssets(t);
  const mount = new THREE.Group();
  const gate = new SpeedGate(mount, () => {});
  await loadModel('/assets/furniture/speedGate.glb');
  const wings = ['WingLeft', 'WingRight'].map(name => mount.getObjectByName(name));
  function clearance() {
    const bounds = wings.map(wing => new THREE.Box3().setFromObject(wing, true));
    return bounds[1].min.x - bounds[0].max.x;
  }
  const closed = clearance();
  assert.ok(closed < 0.1);
  gate.update(true, 1, false);
  const open = clearance();
  assert.ok(open > 1, 'more than one metre of clear passage');
  gate.update(false, 0.25, false);
  const closing = clearance();
  assert.ok(closing > closed && closing < open);
  gate.update(true, 0.1, false);
  assert.ok(clearance() > closing);
  gate.update(false, 0, true);
  assert.equal(clearance(), closed);
  gate.update(true, 0, true);
  assert.equal(clearance(), open);
});

test('the two lobby sculptures fit their catalog bounds and share a desk-scale doll design', async t => {
  mockAssets(t);
  const { world } = JSON.parse(readFileSync(new URL('../../world/data/office.json', import.meta.url)));
  for (const name of ['query-launcher', 'wren']) {
    const item = world.items[name + '-statue'];
    const statue = await loadModel(item.asset);
    const bounds = new THREE.Box3().setFromObject(statue.scene, true);
    const [l, n, r, s] = item.footprint;
    const tolerance = .001; // Millimetre precision after Meshopt quantization.
    assert.ok(bounds.min.x >= l-tolerance && bounds.min.z >= n-tolerance);
    assert.ok(bounds.max.x <= r+tolerance && bounds.max.z <= s+tolerance);
    assert.ok(bounds.max.y >= 1.2 && bounds.max.y <= 1.5);
    for (const variant of ['doll', 'winter']) {
      const doll = await loadModel('/assets/seasons/' + name + '-' + variant + '.glb');
      assert.ok(doll.parser.json.extensionsRequired.includes('EXT_meshopt_compression'));
      const size = new THREE.Box3().setFromObject(doll.scene, true).getSize(new THREE.Vector3());
      assert.ok(size.y > .2 && size.y < .32);
    }
  }
});

test('winter tree lamps follow twilight and both rocket displays freeze their plume under reduced motion', async t => {
  mockAssets(t);
  const { createDefaultOffice } = await import('@agent-office/world');
  const { themeAnchors } = await import('@agent-office/world/scene');
  const { seasonalDecor } = await import('../dist/season-decor.js');
  const office = createDefaultOffice(['agent/a', 'agent/b']);
  const scene = new THREE.Scene();
  const decor = seasonalDecor(scene, office, 'winter', () => {});
  t.after(() => decor.dispose());
  // Initial lighting can arrive before the compressed GLBs finish loading.
  decor.setLampPower(1);
  await Promise.all(themeAnchors(office, 'winter').map(a => loadModel('/assets/seasons/' + a.asset + '.glb')));
  const meshes = [];
  scene.traverse(o => { if (o.isMesh) meshes.push(o); });
  const bulb = meshes.find(o => o.name === 'tree' && o.material.name === 'Warm bulbs');
  const night = bulb.material.emissiveIntensity;
  decor.setLampPower(0);
  assert.ok(bulb.material.emissiveIntensity < night);

  const source = (await loadModel('/assets/seasons/query-launcher-statue.glb')).scene;
  const statue = source.clone(true);
  const core = root => {
    let found;
    root.traverse(o => { if (o.material?.name === 'Exhaust core') found = o; });
    return found;
  };
  statue.traverse(o => { if (o.isMesh) decor.attachPlume(o); });
  const doll = meshes.find(o => o.name === 'query-launcher-winter' && o.material.name === 'Exhaust core');
  const snapshot = () => [doll.material.emissiveIntensity, doll.morphTexture.source.data.data[1],
    core(statue).material.emissiveIntensity, core(statue).morphTargetInfluences[0]];
  const rest = snapshot();
  decor.update(.16, false);
  const animated = snapshot();
  assert.ok(animated.every((v, i) => v !== rest[i]));
  assert.equal(core(source).morphTargetInfluences[0], 0);
  assert.equal(core(source).material.emissiveIntensity, rest[2]);
  decor.update(1, true);
  const staticPose = snapshot();
  decor.update(1, true);
  assert.deepEqual(snapshot(), staticPose);
});
