import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, BoxGeometry, Mesh, MeshStandardMaterial, Scene, Vector3 } from 'three';
import { FloorLighting } from '../src/floor-lighting.ts';

test('rebuilding the layout at night lights new windows and restoring day restores their opacity', () => {
  const scene = new Scene();
  const rig = new FloorLighting(scene);
  const room = new Box3(new Vector3(-20, 0, -10), new Vector3(0, 3, 10));
  const fab = new Box3(new Vector3(0, 0, -10), new Vector3(30, 5, 10));
  const layout = new Scene();
  const window = new MeshStandardMaterial({name:'outside window', color:'#80b9c3', opacity:.43});
  layout.add(new Mesh(new BoxGeometry(), window));
  rig.setNightMix(1);
  rig.bind(layout, [room, fab]);
  const afterDark = window.color.clone();
  const dim = rig.sun.intensity;
  assert.ok(window.opacity > .7);
  rig.setNightMix(0);
  assert.equal(window.color.getHexString(), '80b9c3');
  assert.equal(window.opacity, .43);
  assert.ok(dim < rig.sun.intensity);
  assert.ok(!window.color.equals(afterDark));
});
