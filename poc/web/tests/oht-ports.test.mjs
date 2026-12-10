import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Raycaster, Vector3 } from 'three';
import { equipmentAsset } from '../src/props/catalog.ts';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { processPorts } from '../src/oht-ports.ts';

const publicRoot = new URL('../public/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', publicRoot)));
const fab = manifest.cleanroom;

test('process docks serve the stocker and material handling cells in manifest order', () => {
  const ports = processPorts(fab);
  assert.deepEqual(ports.map(port => port.id), ['instrument-stocker', 'pkg-back-grinder', 'pkg-wafer-mounter',
    'pkg-dicing-saw', 'pkg-die-bonder', 'pkg-wire-bonder', 'pkg-mold-press', 'pkg-laser-marker', 'pkg-trim-form',
    'pkg-ball-attach', 'pkg-reflow-oven', 'pkg-final-test-handler', 'hbm-tsv-etcher', 'hbm-tsv-ecp', 'hbm-cmp',
    'hbm-temporary-bonder', 'hbm-backside-reveal', 'hbm-micro-bump', 'hbm-tc-bonder', 'hbm-hybrid-bonder',
    'hbm-mr-muf', 'hbm-kgd-prober', 'rt-tray-handler', 'rt-turret-handler', 'rt-slt-rack', 'rt-bib-loader',
    'rt-wafer-prober', 'rt-laser-repair', 'rt-tape-reel', 'rt-burn-in-oven', 'rt-htol-rack', 'rt-thermal-shock',
    'rt-hast-vessel', 'rt-thb-chamber']);
  for (const {id, position, approach: [x,,z]} of ports) {
    const [west, north, east, south] = manifest.office.navigation.obstacles.find(item => item.id === id).bounds;
    assert.ok(Math.hypot(Math.max(west-x, x-east, 0), Math.max(north-z, z-south, 0)) > .8, id);
    assert.ok(x === position[0] || z === position[2], id + ' has a straight approach');
  }
  const shelf = ports[0].position;
  assert.ok(shelf[0] + 1.16 <= Math.min(...fab.stocker.slots.map(item => item.position[0])));
  assert.equal(shelf[2], fab.stocker.position[2]);
});

test('the load surface on each shipped GLB is directly beneath its process port', async () => {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const ports = processPorts(fab);
  for (const machine of fab.equipment) {
    const port = ports.find(item => item.id === machine.id);
    if (!port) continue;
    const file = await readFile(new URL('.' + equipmentAsset(machine.prop.type), publicRoot));
    const { scene } = await loader.parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), '');
    scene.position.set(...machine.position);
    scene.updateMatrixWorld(true);
    const [x,y,z] = port.position;
    const hit = new Raycaster(new Vector3(x, y + .02, z), new Vector3(0,-1,0), 0, .04).intersectObject(scene)[0];
    assert.ok(hit && Math.abs(hit.point.y - y) < .003, machine.id + ' load surface at ' + port.position);
  }
});

test('the rendered mount and the port share local scale, yaw and placement', () => {
  const spec = structuredClone(fab);
  const bonder = spec.equipment.find(item => item.id === 'pkg-die-bonder');
  bonder.position = [15, 2, 4];
  bonder.yaw = Math.PI / 2;
  bonder.prop.params = {scale: [2, .5, 3]};
  const port = processPorts(spec).find(item => item.id === bonder.id);
  const expected = [20.30712, 2.64152, 5.72368];
  for (let axis = 0; axis < 3; axis++) assert.ok(Math.abs(port.position[axis] - expected[axis]) < .0001);
  assert.ok(port.approach[0] > port.position[0] + .8);
  assert.ok(Math.abs(port.approach[2] - port.position[2]) < 1e-9);
});

test('an individual placement can opt out without disabling other instances of its type', () => {
  const spec = structuredClone(fab);
  const [first] = spec.equipment;
  spec.equipment.push({...first, id: 'second-grinder'});
  first.oht_port = false;
  spec.instruments.find(item => item.prop.type === 'stocker').oht_port = false;
  assert.ok(processPorts(spec).some(item => item.id === 'second-grinder'));
  assert.ok(!processPorts(spec).some(item => [first.id,'instrument-stocker'].includes(item.id)));
});

test('a diagonal dock approach clears the rotated cabinet navigation box', () => {
  const spec = structuredClone(fab);
  const grinder = spec.equipment[0];
  grinder.position = [0,0,0];
  grinder.yaw = Math.PI/4;
  const { approach: [x,,z] } = processPorts(spec).find(port => port.id === grinder.id);
  // Rotate the four corners of its authored navigation pad about the machine mount.
  const corners = [[-2.15,-1.8], [-2.15,2.17], [2.15,-1.8], [2.15,2.17]]
    .map(([x,z]) => [(x+z)/Math.SQRT2, (z-x)/Math.SQRT2]);
  const east = Math.max(...corners.map(([x]) => x)), south = Math.max(...corners.map(([,z]) => z));
  assert.ok(Math.hypot(Math.max(0, x-east), Math.max(0, z-south)) > .8);
});

test('the destination equipment type selects the load even when placements have custom IDs', () => {
  const spec = structuredClone(fab);
  spec.equipment.forEach((tool, i) => { tool.id = 'station-' + i; });
  const ports = processPorts(spec);
  const waferStages = ['pkg-back-grinder', 'pkg-wafer-mounter', 'pkg-dicing-saw', 'rt-wafer-prober', 'rt-laser-repair'];
  for (const port of ports) {
    const type = spec.equipment.find(tool => tool.id === port.id)?.prop.type;
    assert.equal(port.carrier, (waferStages.includes(type) || type?.startsWith('hbm-')) ? 'wafer-frame-cassette' : 'magazine', type ?? 'stocker');
  }
});
