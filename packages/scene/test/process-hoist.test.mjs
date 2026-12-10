import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Group, Vector3 } from 'three';
import { ProcessHoist, lotModel } from '../dist/process-hoist.js';

test('both default lines carry lots between their process docks', async () => {
  const { createDefaultOffice, deriveOht } = await import('@agent-office/world');
  const { OhtFleet } = await import('../dist/oht-fleet.js');
  const office = createDefaultOffice();
  const network = deriveOht(office);
  const fleet = new OhtFleet(network);
  assert.ok(fleet.poses.length > 0);
  const visited = new Set();
  for (let second = 0; second < 360; second++) {
    fleet.update(1, false);
    for (const pose of fleet.poses) {
      assert.ok(office.world.items[pose.carrierPort]?.oht);
      if (!pose.attached) visited.add(pose.port);
    }
  }
  assert.ok(visited.has('instrument-stocker'));
  for (const line of office.lines)
    assert.ok([...visited].some(port => line.bayIds.includes(office.world.items[port]?.bay)));
});

test('a released lot stays on the nest while the gripper retracts, then rejoins the same trolley', () => {
  const car = new Group(), mount = new Group();
  mount.position.set(4, 1.25, 8);
  mount.rotation.y = Math.PI / 2;
  const hoist = new ProcessHoist(car, 'PKG-001', '#667788');
  const pose = { x: 4, z: 8, yaw: 0, port: 'nest', carrierPort: 'nest', attached: true, hoist: 1 };
  const world = object => object.getWorldPosition(new Vector3());
  hoist.update(pose, 'magazine', mount);
  assert.ok(world(hoist.lot).distanceTo(mount.position) < 1e-8);
  hoist.update({...pose, attached: false, hoist: 0}, 'magazine', mount);
  assert.equal(hoist.lot.parent, mount);
  assert.equal(hoist.lot.name, 'PKG-001');
  assert.ok(world(hoist.lot).distanceTo(mount.position) < 1e-8);
  assert.ok(world(hoist.gripper).y > mount.position.y + 1.5);
  hoist.update({...pose, x: 6, port: undefined, hoist: 0}, 'wafer-frame-cassette');
  assert.equal(hoist.lot.parent, car);
  assert.equal(mount.children.length, 0);
  assert.equal(world(hoist.lot).x, 6);
  assert.equal(hoist.bodies.magazine.visible, false);
  assert.equal(hoist.bodies['wafer-frame-cassette'].visible, true);
});

test('the shipped carriers keep separate reproducible strip or frame loads for simultaneous lots', async () => {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  for (const kind of ['magazine', 'wafer-frame-cassette']) {
    const bytes = await readFile(new URL('../../../assets/runtime/pkg/' + kind + '.glb', import.meta.url));
    const { scene } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
    const fill = group => {
      const names = [];
      group.traverse(node => { if (/^Payload\d+$/.test(node.name) && node.visible) names.push(node.name); });
      return names.sort();
    };
    const first = lotModel(scene, 'PKG-001');
    const second = lotModel(scene, 'PKG-002');
    assert.ok(fill(first).length >= 3 && fill(second).length >= 3);
    assert.notDeepEqual(fill(first), fill(second));
    assert.deepEqual(fill(lotModel(scene, 'PKG-001')), fill(first));
    assert.equal(fill(scene).length, 8, 'template retains every authored payload');
  }
});
