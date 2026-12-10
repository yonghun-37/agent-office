import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { hbmEquipment, equipmentAsset } from '../src/props/catalog.ts';
import { instrumentPose } from '../src/character-motion.ts';
import { validateManifest } from '../src/manifest.ts';

const json = path => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const manifest = json('../public/manifest.json');
const schema = json('../public/manifest.schema.json');

test('HBM catalog entries can be placed, selected by tag, and operated', () => {
  const config = structuredClone(manifest);
  const template = config.cleanroom.equipment[0];
  const entries = Object.entries(hbmEquipment);
  assert.equal(entries.length, 11);
  config.cleanroom.equipment = entries.map(([type, def]) => {
    assert.match(def.label, /[가-힣]|CMP/);
    assert.equal(def.tag, 'tag:hbm');
    assert.equal(def.oht, type !== 'hbm-xray-sat');
    assert.deepEqual([0, 4].map(t => instrumentPose(type, t, false, false)), ['operate_panel', 'inspect_crouch']);
    assert.equal(instrumentPose(type, 4, false, true), 'idle');
    const path = equipmentAsset(type);
    assert.equal(path, '/assets/hbm/' + type.slice(4) + '.glb');
    const bytes = readFileSync(new URL('../public' + path, import.meta.url));
    assert.ok(bytes.length <= 250000);
    return { id: type, label: def.label, linked_instrument: template.linked_instrument, position: [0, 0, 0],
      prop: { type, params: { colors: { '#E8F0EB': '#AABBCC' }, accent: '#228877', label: def.label, scale: 1 } } };
  });
  config.cleanroom.equipment[0].spot = template.spot;
  const station = config.stations.find(s => s.id === 'terminal');
  station.fab_pool = ['tag:hbm'];
  assert.equal(validateManifest(config, schema), config);
  station.fab_pool = ['tag:missing'];
  assert.throws(() => validateManifest(config, schema), /fab_pool/);
  assert.equal(equipmentAsset('pkg-back-grinder'), '/assets/pkg/back-grinder.glb');
});

test('the shipped TC bonder deposits eight individual layers under the shared busy animation', async () => {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
  const { PkgEquipment } = await import('../src/pkg-equipment.ts');
  const bytes = readFileSync(new URL('../public/assets/hbm/tc-bonder.glb', import.meta.url));
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  const machine = new PkgEquipment({
    id: 'press-a', position: [0, 0, 0], label: 'TC 본더', linked_instrument: 'terminal', prop: { type: 'hbm-tc-bonder' },
  }, gltf, { add: () => ({}) });
  const dies = machine.mount.children[0].children.filter(node => node.name.startsWith('Stack_die_'))
    .sort((a, b) => a.name.localeCompare(b.name));
  assert.equal(dies.length, 8);
  const active = new Set(['terminal']);
  const layers = () => dies.filter(die => die.position.x > 0);
  machine.update(1, new Set(), false);
  machine.update(1, active, true);
  assert.equal(layers().length, 0);
  for (let placed = 1; placed <= 8; placed++) {
    // One transfer per second. At the end of each stroke the head has released the die.
    machine.update(1, active, false);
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

test('floor arrows start a new process line at the PKG / HBM boundary', async () => {
  const { packagingLinks } = await import('../src/office-layout.ts');
  const machine = type => ({ id: type, prop: { type } });
  const cells = ['pkg-final-test-handler', 'hbm-tsv-etcher', 'hbm-tsv-ecp'].map(machine);
  assert.deepEqual([...packagingLinks(cells)], [[cells[1], cells[2]]]);
  cells[1].process_from = cells[0].id;
  assert.deepEqual([...packagingLinks(cells)], [[cells[0], cells[1]], [cells[1], cells[2]]]);
});
