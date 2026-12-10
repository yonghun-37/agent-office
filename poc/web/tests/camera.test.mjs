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

test('presets orbit around a fitted orthographic view and floor rays follow arbitrary angles', t => {
  globalThis.matchMedia = () => ({ matches: true });
  t.after(() => { delete globalThis.matchMedia; });
  const rect = { left: 10, top: 20, width: 600, height: 500 };
  const element = Object.assign(new EventTarget(), { style: {}, clientWidth: rect.width, clientHeight: rect.height });
  const camera = new OrthographicCamera();
  const view = new FloorCamera(camera, element);
  const preview = new ScenePreview(async () => new Group());
  const bounds = new Box3(new Vector3(-10,-1,-20), new Vector3(50,4,19));
  view.resize(rect.width, rect.height, [bounds]);
  for (const preset of ['iso','top','front']) {
    view.setPreset(preset);
    const direction = camera.getWorldDirection(new Vector3());
    if (preset === 'iso') assert.ok(Math.abs(direction.x) > .3);
    if (preset === 'top') assert.ok(-direction.y > .97);
    for (const x of [-10, 50]) for (const z of [-20, 19]) for (const y of [-1, 4]) {
      const ndc = new Vector3(x,y,z).project(camera);
      assert.ok([ndc.x,ndc.y,ndc.z].every(v => Math.abs(v) < 1));
    }
    const point = preview.screenPoint(camera, rect, -1, 9);
    const hit = preview.worldPoint(camera, rect, point.x, point.y);
    assert.ok(Math.hypot(hit.x + 1, hit.z - 9) < 1e-6);
  }
  view.orbitBy(Math.PI * 3, 9);
  const up = -camera.getWorldDirection(new Vector3()).y;
  assert.ok(up <= Math.sin(80 * Math.PI / 180) + 1e-8 && up > .98);
  view.setDefaultPreset('iso');
  view.reset();
  assert.ok(Math.abs(camera.getWorldDirection(new Vector3()).x) > .3);
});

test('only walls that a viewer ray meets between a person and the camera are lowered', async () => {
  const { updateCutaways } = await import('../src/wall-cutaway.ts');
  const front = { root: new Group(), bounds: new Box3(new Vector3(-3,0,.9), new Vector3(3,2,1.1)) };
  const back = { root: new Group(), bounds: new Box3(new Vector3(-3,0,-1.1), new Vector3(3,2,-.9)) };
  const person = new Vector3(0,0,0);
  updateCutaways([front,back], [person], new Vector3(0,.5,1).normalize());
  assert.ok(front.root.scale.y < .4);
  assert.equal(back.root.scale.y, 1);
  updateCutaways([front,back], [person], new Vector3(0,.5,-1).normalize());
  assert.equal(front.root.scale.y, 1);
  assert.ok(back.root.scale.y < .4);
  updateCutaways([front,back], [person], new Vector3(0,.99,.01).normalize());
  assert.equal(front.root.scale.y, 1);
  assert.equal(back.root.scale.y, 1);
});

test('a personal preset survives an immediate reload and reset adopts the admin default', t => {
  const values = new Map();
  globalThis.localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key,value),
    removeItem: key => values.delete(key),
  };
  globalThis.matchMedia = () => ({matches: false});
  t.after(() => { delete globalThis.localStorage; delete globalThis.matchMedia; });
  function make() {
    const element = Object.assign(new EventTarget(), { style: {}, clientWidth: 600, clientHeight: 400 });
    const view = new FloorCamera(new OrthographicCamera(), element);
    view.resize(600,400,[new Box3(new Vector3(-10,0,-10), new Vector3(10,5,10))]);
    return view;
  }
  const view = make();
  view.setPreset('iso');
  view.update(.12);
  assert.equal(view.preset, undefined, 'moves through intermediate angles');
  const reloaded = make();
  reloaded.setDefaultPreset('top');
  reloaded.update(1);
  assert.equal(reloaded.preset, 'iso');
  reloaded.reset();
  reloaded.update(1);
  assert.equal(reloaded.preset, 'top');
  assert.equal(values.size, 0);
  reloaded.setFollow(true);
  const following = make();
  following.update(1, new Vector3());
  assert.ok(following.zoom > 1, 'follow mode is restored for the next active person');
});

test('Alt drag, right drag, touch twist and keyboard operate the same camera', t => {
  globalThis.matchMedia = () => ({ matches: true });
  t.after(() => { delete globalThis.matchMedia; });
  const rect = { left: 0, top: 0, width: 800, height: 400 };
  const element = Object.assign(new EventTarget(), { style: {}, dataset: {}, closest: () => null, setPointerCapture() {},
    getBoundingClientRect: () => rect, clientWidth: rect.width, clientHeight: rect.height });
  const camera = new OrthographicCamera();
  const view = new FloorCamera(camera, element);
  view.resize(800,400,[new Box3(new Vector3(-10,0,-10), new Vector3(10,5,10))]);
  const send = (type, props) => element.dispatchEvent(Object.assign(new Event(type),props));
  for (const press of [{button: 0, altKey: true}, {button: 2}]) {
    view.editing = true;
    view.reset();
    send('pointerdown', { pointerId: 1, clientX: 200, clientY: 200, ...press });
    send('pointermove', { pointerId: 1, clientX: 260, clientY: 200 });
    send('pointerup', { pointerId: 1 });
    assert.ok(Math.abs(camera.getWorldDirection(new Vector3()).x) > .25);
  }
  view.editing = false;
  view.reset();
  for (const [pointerId,clientX] of [[1,200],[2,260]]) {
    send('pointerdown', {pointerId, clientX, clientY: 200, button: 0, pointerType: 'touch'});
  }
  send('pointermove', {pointerId: 2, clientX: 280, clientY: 260});
  assert.ok(view.zoom > 1.5);
  assert.ok(Math.abs(camera.getWorldDirection(new Vector3()).x) > .25);
  assert.ok(-camera.getWorldDirection(new Vector3()).y > .65);
  send('keydown', {key: 'Home'});
  send('keydown', {key: 'e'});
  assert.ok(Math.abs(camera.getWorldDirection(new Vector3()).x) > .15);
});

test('a left drag on empty editor floor pans without claiming a furniture or wall drag', t => {
  globalThis.matchMedia = () => ({ matches:true });
  t.after(()=>{delete globalThis.matchMedia;});
  const element = Object.assign(new EventTarget(),{style:{},dataset:{},closest:()=>null,
    setPointerCapture(){},getBoundingClientRect:()=>({left:0,top:0}),clientWidth:800,clientHeight:400});
  const camera = new OrthographicCamera(), view = new FloorCamera(camera,element);
  view.resize(800,400,[new Box3(new Vector3(-10,0,-10),new Vector3(10,5,10))]);
  view.editing = true; view.zoomBy(2);
  const x = camera.position.x;
  for (const [type,clientX] of [['pointerdown',300],['pointermove',370],['pointerup',370]]) {
    element.dispatchEvent(Object.assign(new Event(type),{pointerId:1,pointerType:'mouse',button:0,clientX,clientY:120}));
  }
  assert.notEqual(camera.position.x,x);
});
