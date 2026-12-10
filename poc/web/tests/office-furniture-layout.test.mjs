import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Box3, Group, Matrix4, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { buildFurnitureProp } from '../src/office-interior.ts';
import { furnitureModelTypes, propScale } from '../src/props/catalog.ts';

const publicDir = new URL('../public/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', publicDir)));
const { layout, navigation } = manifest.office;
const decoratedTypes = new Set([...furnitureModelTypes, 'waferPrint']);
const placed = layout.furniture.filter(item => decoratedTypes.has(item.prop.type));
const rectangles = new Map(navigation.obstacles.map(({ id, bounds }) => [id, bounds]));

function contains([l, t, r, b], [x, z, u, v], tolerance = 0) {
  return x >= l - tolerance && z >= t - tolerance && u <= r + tolerance && v <= b + tolerance;
}

test('the work floor reaches the fab entrance and has no reception fixtures', () => {
  const { work, archive, reception } = layout.rooms;
  assert.equal(reception, undefined);
  assert.equal(work.finish, 'carpet');
  assert.equal(work.bounds[2], archive.bounds[2], 'work and archive share the fab-side boundary');
  const [x,, z] = navigation.nodes['airlock-entry'];
  assert.ok(contains(work.bounds, [x, z, x, z]));
  assert.ok(!layout.furniture.some(item => item.prop.type === 'reception'));
  assert.ok(!rectangles.has('reception-counter'));
});

test('every furnished room has a new fixture and every fixed furnishing has its own obstacle', () => {
  assert.deepEqual(new Set(placed.map(item => item.prop.type)), decoratedTypes);
  assert.equal(rectangles.size, navigation.obstacles.length, 'obstacle IDs must be unique');
  assert.equal(new Set(layout.furniture.map(item => item.id)).size, layout.furniture.length);
  for (const item of layout.furniture) assert.ok(rectangles.has(item.id), item.id);
  for (const [name, room] of Object.entries(layout.rooms)) {
    assert.ok(placed.some(item => contains(room.bounds, rectangles.get(item.id))), name);
  }
});

// Box3 uses an enclosing box for each instance. Inspect transformed vertices so angled
// cushions and plant leaves count exactly as they do on screen.
function meshBounds(group) {
  group.updateMatrixWorld(true);
  const bounds = new Box3(), transform = new Matrix4(), vertex = new Vector3();
  group.traverse(mesh => {
    if (!mesh.isMesh) return;
    const vertices = mesh.geometry.getAttribute('position');
    for (let i = 0; i < (mesh.isInstancedMesh ? mesh.count : 1); i++) {
      if (mesh.isInstancedMesh) {
        mesh.getMatrixAt(i, transform);
        transform.premultiply(mesh.matrixWorld);
      } else {
        transform.copy(mesh.matrixWorld);
      }
      for (let j = 0; j < vertices.count; j++) {
        bounds.expandByPoint(vertex.fromBufferAttribute(vertices, j).applyMatrix4(transform));
      }
    }
  });
  return [bounds.min.x, bounds.min.z, bounds.max.x, bounds.max.z];
}

test('every furniture footprint fits its obstacle at the displayed scale and yaw', async t => {
  // Screen and print use a canvas for their surface texture. Only geometry is measured here.
  const context = { clearRect() {}, fillRect() {}, fillText() {}, save() {}, restore() {}, beginPath() {}, arc() {}, rect() {}, clip() {} };
  globalThis.document = { createElement: () => ({ getContext: () => context }), fonts: { ready: Promise.resolve() } };
  t.after(() => { delete globalThis.document; });
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  for (const { id, prop, position, yaw } of layout.furniture) {
    const group = new Group();
    group.position.set(...position);
    group.rotation.y = yaw;
    if (furnitureModelTypes.includes(prop.type)) {
      const file = await readFile(new URL('assets/furniture/' + prop.type + '.glb', publicDir));
      const model = await loader.parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), '');
      // Exercise the production mount and nameplate with an offline GLB source.
      buildFurnitureProp(group, prop, '', { async add(mount) {
        mount.scale.set(...propScale(prop.params?.scale));
        mount.add(model.scene);
      } });
    } else {
      buildFurnitureProp(group, prop, '');
    }
    const footprint = meshBounds(group);
    // Allow 1 mm for GLB position quantization and manifest coordinate rounding.
    assert.ok(contains(rectangles.get(id), footprint, .001), id + ' extends to ' + footprint.join(', '));
  }
});

test('new fixtures stay inside their rooms and clear other fixtures, seats, and walls', () => {
  for (const item of placed) {
    const bounds = rectangles.get(item.id);
    assert.ok(Object.values(layout.rooms).some(room => contains(room.bounds, bounds)), item.id);
    const [l, t, r, b] = bounds;
    for (const [other, [x, z, u, v]] of rectangles) {
      if (other === item.id) continue;
      assert.ok(r <= x || u <= l || b <= z || v <= t, item.id + ' overlaps ' + other);
    }
  }
});

test('every aisle clears a full walking character, including turns and the print pickup', () => {
  // The last short approach to a seat passes alongside its own desk and chair back.
  const seatFixtures = new Map(manifest.team.members.map(({ id }) =>
    ['home-' + id, ['desk-' + id, 'home-' + id + '-chair-back']]));
  seatFixtures.set('zone-glossary', ['resource-glossary', 'zone-glossary-chair-back']);
  for (const id of ['catalog', 'library']) {
    seatFixtures.set('zone-' + id, [id + '-reading-ledge', 'zone-' + id + '-chair-back']);
  }
  for (const [a, b] of navigation.edges) {
    const [x,, z] = navigation.nodes[a], [u,, v] = navigation.nodes[b];
    assert.ok(x === u || z === v, a + ' → ' + b);
    for (const [fixture, [left, top, right, bottom]] of rectangles) {
      const dx = Math.max(left - Math.max(x, u), Math.min(x, u) - right, 0);
      const dz = Math.max(top - Math.max(z, v), Math.min(z, v) - bottom, 0);
      const besideSeat = seatFixtures.get(a)?.includes(fixture) || seatFixtures.get(b)?.includes(fixture);
      const clearance = besideSeat ? .35 : 1.318 / 2;
      assert.ok(Math.hypot(dx, dz) >= clearance, a + ' → ' + b + ' clips ' + fixture);
    }
  }
});
