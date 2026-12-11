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
