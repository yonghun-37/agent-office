import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { createDefaultOffice } from '@agent-office/world'
import { buildSiteGround } from '../dist/site-ground.js'
import { cityUniforms, sceneLighting } from '../dist/lighting.js'

test('the flat site reaches beyond the far clip and matches the clear color in every lighting phase', () => {
  const office = createDefaultOffice()
  office.world.rooms.annex = { kind: 'office', bounds: [127, -68, 139, -58] }
  const scene = new T.Scene()
  const site = buildSiteGround(scene, office)
  scene.updateMatrixWorld(true)
  const ground = scene.getObjectByName('site-ground')
  const bounds = new T.Box3().setFromObject(ground)
  assert.ok(bounds.min.x < -700 && bounds.max.x > 839)
  assert.ok(bounds.min.z < -768 && bounds.max.z > 700)
  assert.ok(bounds.max.y < -0.3)
  assert.ok(ground.material.isMeshBasicMaterial)
  assert.equal(ground.material.map, null)
  assert.equal(ground.material.transparent, false)
  assert.deepEqual(scene.children.map(mesh => mesh.name).sort(), ['site-foundations', 'site-ground'])

  const windows = cityUniforms()
  const light = sceneLighting(scene, office, new T.HemisphereLight(), new T.DirectionalLight(),
    100, { windows, setLampPower() {} }, () => {})
  const horizons = new Set()
  for (const phase of ['day', 'sunset', 'night', 'dawn']) {
    light(phase, 0, 1, true)
    assert.equal(scene.background.getHex(), 0x0b0d10)
    assert.ok(ground.material.color.equals(scene.background))
    horizons.add(windows.horizon.value.getHex())
  }
  assert.equal(horizons.size, 4)
  site.dispose()
  assert.equal(scene.children.length, 0)
})

test('the ground and building foundations stay out of scene picking', () => {
  const scene = new T.Scene()
  const site = buildSiteGround(scene, createDefaultOffice())
  scene.updateMatrixWorld(true)
  const ray = new T.Raycaster(new T.Vector3(-17, 5, 0), new T.Vector3(0, -1, 0))
  assert.deepEqual(ray.intersectObjects(scene.children, true), [])
  site.dispose()
})
