import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { PkgEquipment } from '../src/pkg-equipment.ts';

function model() {
  const scene = new THREE.Group();
  const frame = new THREE.Group();
  frame.name = 'Body';
  scene.add(frame);
  for (const [name, color] of [['pkg-body', '#e8f0eb'], ['pkg-accent', '#559b97'], ['pkg-signal', '#e0a21b']]) {
    const material = new THREE.MeshStandardMaterial({ color });
    material.name = name;
    const part = new THREE.Mesh(new THREE.BoxGeometry(), material);
    part.name = name;
    (name === 'pkg-body' ? frame : scene).add(part);
  }
  const motion = new THREE.NumberKeyframeTrack('pkg-accent.position[x]', [0, 1], [0, 2]);
  return { scene, animations: [new THREE.AnimationClip('Standby', 1, []), new THREE.AnimationClip('Work', 1, [motion])] };
}

test('two machines loaded from one model retain independent panels, tower lights and work motion', () => {
  const source = model();
  const record = {
    id: 'a', label: '다이 본더', position: [11, 0, 8], yaw: Math.PI / 2, linked_instrument: 'terminal',
    prop: { type: 'pkg-die-bonder', params: {
      scale: [2, 1, .5], colors: { '#E8F0EB': '#444444' }, accent: '#336699', label: '본딩 1호기',
    } },
  };
  const nameplates = [];
  const labels = { add(text, anchor) {
    const label = { text, anchor };
    nameplates.push(label);
    return label;
  } };
  const a = new PkgEquipment(record, source, labels);
  const b = new PkgEquipment({ ...record, id: 'b', linked_instrument: 'validation', prop: { type: 'pkg-die-bonder' } }, source, labels);
  const color = (root, name) => root.getObjectByName(name).material.color.getHexString();
  const travel = root => root.getObjectByName('pkg-accent').position.x;
  assert.deepEqual(nameplates.map(label => label.text), ['본딩 1호기', '다이 본더']);
  assert.deepEqual(nameplates.map(label => label.minPixelsPerUnit), [10, 10]);
  assert.ok(a.mount.getObjectByName('pkg-body').castShadow);
  assert.equal(a.mount.getObjectByName('pkg-accent').castShadow, false);
  assert.deepEqual(a.mount.position.toArray(), [11, 0, 8]);
  assert.equal(a.mount.rotation.y, Math.PI / 2);
  assert.deepEqual(a.mount.scale.toArray(), [2, 1, .5]);
  assert.equal(color(a.mount, 'pkg-body'), '444444');
  assert.equal(color(b.mount, 'pkg-body'), 'e8f0eb');
  assert.equal(color(a.mount, 'pkg-accent'), '336699');
  assert.equal(color(b.mount, 'pkg-accent'), '559b97');

  for (const machine of [a, b]) machine.update(.25, new Set(['terminal']), false);
  assert.equal(travel(a.mount), .5);
  assert.equal(travel(b.mount), 0);
  assert.deepEqual(nameplates.map(label => label.minPixelsPerUnit), [0, 10]);
  assert.equal(color(a.mount, 'pkg-signal'), '2f9e5f');
  assert.equal(color(b.mount, 'pkg-signal'), 'e0a21b');
  assert.equal(color(source.scene, 'pkg-signal'), 'e0a21b');

  a.update(.25, new Set(['terminal']), true);
  assert.equal(travel(a.mount), .5);
  a.update(.25, new Set(), true);
  assert.equal(color(a.mount, 'pkg-signal'), 'e0a21b');
  a.update(.25, new Set([record.id]), false);
  assert.equal(color(a.mount, 'pkg-signal'), '2f9e5f');
  assert.ok(travel(a.mount) > .5);
  const signal = a.mount.getObjectByName('pkg-signal').material;
  const dayBrightness = signal.emissiveIntensity;
  a.update(0, new Set([record.id]), true, 1);
  assert.ok(signal.emissiveIntensity > dayBrightness);
  assert.equal(color(a.mount, 'pkg-signal'), '2f9e5f');
  const parked = travel(a.mount);
  a.update(.25, new Set(), false);
  assert.equal(travel(a.mount), parked);
  b.update(.25, new Set(['validation']), true);
  assert.equal(travel(b.mount), 0);
  assert.equal(color(b.mount, 'pkg-signal'), '2f9e5f');
});
