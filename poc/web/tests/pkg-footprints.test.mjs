import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Box3, Vector3 } from 'three';
import { equipmentAsset } from '../src/props/catalog.ts';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { PkgEquipment } from '../src/pkg-equipment.ts';

test('the shipped machines stay on their navigation pads throughout a work cycle', async () => {
  const publicRoot = new URL('../public/', import.meta.url);
  const manifest = JSON.parse(await readFile(new URL('manifest.json', publicRoot)));
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  for (const record of manifest.cleanroom.equipment) {
    const name = record.prop.type.slice(4);
    const file = await readFile(new URL('.' + equipmentAsset(record.prop.type), publicRoot));
    const source = await loader.parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), '');
    const machine = new PkgEquipment(record, source, { add: () => ({}) });
    const duration = source.animations.find(clip => clip.name === 'Work').duration;
    assert(duration > 0, name);
    const active = new Set([record.linked_instrument]);
    const sweep = new Box3();
    const pose = new Box3();
    for (let i = 0; i <= 32; i++) {
      if (i) machine.update(duration / 32, active, false);
      sweep.union(pose.setFromObject(machine.mount, true));
    }
    // Visible queryTool meshes in the app, including its keyboard ledge and stack light.
    const size = sweep.getSize(new Vector3());
    for (const [axis, reference] of [['x', 4.4], ['z', 3.845], ['y', 3.8]]) {
      assert.ok(Math.abs(size[axis] / reference - 1) <= .15, `${name} ${axis} = ${size[axis]} m vs ${reference} m`);
    }
    const { bounds } = manifest.office.navigation.obstacles.find(item => item.id === record.id);
    const [left, north, right, south] = bounds;
    const tolerance = .002; // Quantized vertices and millimeter-rounded manifest coordinates.
    assert(Math.abs(sweep.min.y - record.position[1]) < tolerance, name + ' base elevation');
    assert(sweep.min.x >= left - tolerance && sweep.max.x <= right + tolerance
      && sweep.min.z >= north - tolerance && sweep.max.z <= south + tolerance, name + ' exceeds its pad');
  }
});
