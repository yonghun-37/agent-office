import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { loadModel } from '../dist/models.js';
test('two placements of an authored clock share a download and independently tint and animate', async t => {
  const { OfficeFurnitureModels } = await import('../dist/props/furniture-models.js');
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
