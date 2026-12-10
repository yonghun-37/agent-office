import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { placedItems, emptyOverlay } from '../src/editor/model.ts';
import { resolveSceneTask } from '../src/editor/scene-activities.ts';

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
const station = manifest.stations.find((s) => s.id === 'terminal');
const task = {
  id: 'call',
  member: { id: 'query' },
  event: { run_id: 'r', tool_kind: 'sql' },
  station,
  zone: 'terminal',
};
const items = manifest.cleanroom.equipment.slice(0, 3).map((m, i) => ({
  id: m.id,
  spot: m.spot,
  label: m.label,
  x: m.position[0],
  z: m.position[2],
  yaw: 0,
  type: m.prop.type,
  group: 'pkg',
  zone: 'cleanroom',
  defaultMotion: 'operate_panel',
  visitable: i !== 1,
}));
const activity = { id: 'inspect', label: '검사', zone: 'cleanroom', places: ['tag:pkg'] };

test('a bound activity visits only enabled matching machines with a stable destination and clip', () => {
  const bound = resolveSceneTask(task, manifest, items, [activity], 'inspect');
  assert.deepEqual(bound.station.fab_pool, [items[0].id, items[2].id]);
  assert.ok(items.filter((i) => i.visitable).some((i) => i.spot === bound.station.spot));
  assert.equal(bound.motions.working, 'operate_panel');
  assert.deepEqual(bound, resolveSceneTask(task, manifest, items, [activity], 'inspect'));
  assert.equal(task.station.id, 'terminal');
});

test('an office binding overrides the query route and uses its configured motion', () => {
  const shelf = {
    id: 'resource-library',
    type: 'libraryShelf',
    label: '서가',
    zone: 'office',
    spot: 'zone-library',
    x: -12,
    z: -12,
    yaw: 0,
    group: 'station',
    defaultMotion: 'read_screen',
    boundStation: 'terminal',
  };
  const bound = resolveSceneTask(task, manifest, [shelf], [], undefined);
  assert.equal(bound.zone, 'library');
  assert.equal(bound.station.requires_cleanroom, false);
  assert.equal(bound.station.spot, 'zone-library');
  assert.equal(bound.motions.working, 'read_screen');
  const explicit = { ...activity, zone: 'office', places: ['type:bookshelf'], motion: 'take_notes' };
  assert.equal(resolveSceneTask(task, manifest, [shelf], [explicit], 'inspect').motions.working, 'take_notes');
});

test('an activity with only disabled places stays at the member’s office desk', () => {
  const bound = resolveSceneTask(
    task,
    manifest,
    items.map((i) => ({ ...i, visitable: false })),
    [activity],
    'inspect',
  );
  assert.equal(bound.station.requires_cleanroom, false);
  assert.equal(bound.workSpot, 'home-query');
});

test('clicking an elevated shelf through a cutaway wall picks the shelf face', async () => {
  const THREE = await import('three');
  const { ScenePreview } = await import('../src/editor/scene-preview.ts');
  const scene = new THREE.Group();
  const shelf = new THREE.Mesh(new THREE.BoxGeometry(2, 3, 0.6));
  shelf.position.y = 1.5;
  scene.add(shelf);
  const { cutawayWall } = await import('../src/wall-cutaway.ts');
  const wall = new THREE.Group();
  const pane = new THREE.Mesh(new THREE.BoxGeometry(8, 6, .12));
  pane.position.set(0, 3, 1.2);
  wall.add(pane);
  scene.add(cutawayWall(wall).root);
  scene.updateMatrixWorld();
  const camera = new THREE.OrthographicCamera(-6, 6, 6, -6, 0.1, 60);
  camera.position.set(0, 7, 10);
  camera.lookAt(0, 2, 0);
  camera.updateMatrixWorld();
  const view = new ScenePreview(async () => new THREE.Group());
  const rect = { left: 0, top: 0, width: 400, height: 400 };
  const floor = view.worldPoint(camera, rect, 200, 200);
  assert.ok(Math.abs(floor.z) > 1);
  const hit = view.surfacePoint(camera, rect, 200, 200, scene);
  assert.ok(hit && Math.abs(hit.z) < 0.31);
});

test('built-in station bindings retain the authored tour while custom activities can target a single terminal', () => {
  const terminal = placedItems(manifest, emptyOverlay()).find(item => item.type === 'queryTool');
  const activity = { id: 'terminal', zone: 'cleanroom', places: ['terminal'] };
  assert.equal(resolveSceneTask(task, manifest, [terminal], [activity], 'terminal').station, station);
  const direct = resolveSceneTask(task, manifest, [terminal], [{ ...activity, id: 'inspect' }], 'inspect');
  assert.deepEqual(direct.station.fab_pool, ['terminal']);
});
