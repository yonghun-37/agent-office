import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Group, OrthographicCamera, Vector2, Vector3 } from 'three';
import { FloorCamera } from '../src/camera.ts';
import { ScenePreview } from '../src/editor/scene-preview.ts';

test('the straight orthographic view fits both floors and preserves editor coordinates through camera controls', t => {
  globalThis.matchMedia = () => ({ matches: true });
  t.after(() => { delete globalThis.matchMedia; });
  const rect = { left: 26, top: 177, width: 1004, height: 578 };
  const element = Object.assign(new EventTarget(), { style: {}, clientWidth: rect.width, clientHeight: rect.height });
  const camera = new OrthographicCamera();
  const view = new FloorCamera(camera, element);
  const preview = new ScenePreview(async () => new Group());
  const floors = [
    new Box3(new Vector3(-31.65, -.20, -13.95), new Vector3(0, 3.58, 15.13)),
    new Box3(new Vector3(0, -.20, -17.15), new Vector3(50, 5.4, 60.5)),
  ];
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' differs from ' + b);
  function checkFloor() {
    const point = preview.screenPoint(camera, rect, -8, 4);
    near(point.y, preview.screenPoint(camera, rect, 15, 4).y);
    near(point.x, preview.screenPoint(camera, rect, -8, 19).x);
    const hit = preview.worldPoint(camera, rect, point.x, point.y);
    near(hit.x, -8);
    near(hit.z, 4);
    return point;
  }

  view.resize(rect.width, rect.height, floors);
  checkFloor();
  view.reset();
  for (const { min, max } of floors) {
    for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
      const ndc = new Vector3(x, y, z).project(camera);
      assert.ok([ndc.x, ndc.y, ndc.z].every(value => Math.abs(value) < 1), 'whole view fits every room corner');
    }
  }
  const anchor = checkFloor();
  view.zoomBy(1.65, new Vector2(anchor.x - rect.left, anchor.y - rect.top));
  near(checkFloor().x, anchor.x);
  near(checkFloor().y, anchor.y);
  const key = new Event('keydown');
  Object.assign(key, { key: 'ArrowRight' });
  element.dispatchEvent(key);
  assert.ok(checkFloor().x < anchor.x);
  view.setFollow(true);
  view.update(1, new Vector3(8, 0, 19));
  const tracked = preview.screenPoint(camera, rect, 8, 19);
  near(tracked.x, rect.left + rect.width / 2);
  near(tracked.y, rect.top + rect.height / 2);
  checkFloor();
});
