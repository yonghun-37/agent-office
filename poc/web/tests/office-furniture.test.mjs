import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { loadModel } from '../src/models.ts';
import { validateManifest } from '../src/manifest.ts';
import * as catalog from '../src/props/catalog.ts';

const json = name => JSON.parse(readFileSync(new URL('../public/' + name, import.meta.url)));
const models = [
  'binderBookcase', 'chartBoard', 'waterPurifier', 'officeCopier', 'staffLockers', 'fileCabinet',
  'pinPartition', 'coatRack', 'wallClock', 'tallPalm', 'floorLamp', 'loungeChair', 'serverRack',
  'vendingMachine', 'umbrellaStand', 'recycleBins',
];

test('named furniture can be placed in the layout, a zone and a tool station', () => {
  const manifest = json('manifest.json');
  [...models, 'waferPrint'].forEach((type, i) => {
    const id = 'furniture-test-' + i;
    const prop = { type, params: { scale: [1, .8, 1], colors: { '#123456': '#345678' }, accent: '#abcdef' } };
    const position = [-8, 0, 7];
    manifest.office.layout.furniture.push({ id, prop, position, yaw: .3 });
    manifest.office.zones[id] = { label: type, position, prop };
    manifest.stations.push({
      id, label: type, zone: id, prop, member: 'leader', spot: 'home-leader',
      requires_cleanroom: false, tool_kinds: [], tool_name_patterns: [],
    });
  });
  assert.equal(validateManifest(manifest, json('manifest.schema.json')), manifest);
  assert.deepEqual(models.filter(type => catalog.isFurnitureModel(type)), models);
  assert.equal(catalog.isFurnitureModel('glb'), false);
});

test('workstation accessories are distinct per shipped member and stable across roster order', () => {
  const members = json('manifest.json').team.members;
  const choices = members.map(member => catalog.deskAccessories(member.id));
  assert.equal(new Set(choices.map(value => JSON.stringify(value))).size, members.length);
  assert.deepEqual(members.toReversed().map(member => catalog.deskAccessories(member.id)), choices.toReversed());
});

test('two placements of an authored clock share a download and independently tint and animate', async t => {
  const { OfficeFurnitureModels } = await import('../src/props/furniture-models.ts');
  const NativeRequest = globalThis.Request;
  t.mock.method(globalThis, 'Request', class extends NativeRequest {
    constructor(input, options) { super(new URL(input, 'https://office.invalid'), options); }
  });
  globalThis.ProgressEvent ??= class ProgressEvent {};
  const requests = [];
  t.mock.method(globalThis, 'fetch', async request => {
    const path = new URL(request.url).pathname;
    requests.push(path);
    return new Response(readFileSync(new URL('../public' + path, import.meta.url)));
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
