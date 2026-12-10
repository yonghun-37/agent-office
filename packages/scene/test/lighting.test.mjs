import test from 'node:test'
import assert from 'node:assert/strict'
import { cityUniforms, daylightWeights, sceneLighting } from '../dist/lighting.js'

test('local sunrise and sunset anchor the four lighting phases, including midnight sunrise', () => {
  const samples = [
    [3, 'night'],
    [7, 'dawn'],
    [12, 'day'],
    [19, 'sunset'],
    [23, 'night'],
  ]
  for (const [hour, phase] of samples) assert.equal(daylightWeights(hour, 7, 19)[phase], 1)
  assert.equal(daylightWeights(0, 0, 18).dawn, 1)
  assert.ok(daylightWeights(23.8, 0, 18).dawn > 0.4)
})

test('twilight blends continuously and remains normalized even for a one-hour day', () => {
  for (const [sunrise, sunset] of [
    [7, 19],
    [8, 9],
    [0, 23],
  ]) {
    for (let m = 0; m < 1440; m++) {
      const a = daylightWeights(m / 60, sunrise, sunset)
      const b = daylightWeights((m + 1) / 60, sunrise, sunset)
      assert.ok(Math.abs(Object.values(a).reduce((x, y) => x + y, 0) - 1) < 1e-8)
      for (const phase in a) assert.ok(a[phase] >= 0 && Math.abs(a[phase] - b[phase]) < 0.16)
    }
  }
})

test('automatic lighting follows the selected local minute when replay seeks backward', async () => {
  const T = await import('three')
  const windows = cityUniforms()
  const update = sceneLighting(
    new T.Scene(),
    { display: { lighting: { sunrise: 7, sunset: 19 } } },
    new T.HemisphereLight(),
    new T.DirectionalLight(),
    20,
    { windows, setLampPower() {} },
    () => {},
  )
  for (const [hour, phase] of [[23, 'night'], [19, 'dusk'], [7, 'dawn']]) {
    update('auto', 0, 0, true, new Date(2024, 5, 1, hour).getTime())
    assert.equal(windows[phase].value, 1)
  }
})

test('late GLB and outfit attachments inherit the fab fill and recover their original office materials', async () => {
  const T = await import('three')
  const { CleanroomLight } = await import('../dist/cleanroom-light.js')
  const lamp = new CleanroomLight(),
    fab = new T.Group(),
    person = new T.Group()
  const coat = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial())
  const shared = coat.material
  lamp.set(fab, true)
  fab.add(coat.clone())
  lamp.set(person, true)
  person.add(coat)
  assert.notEqual(coat.material, shared)
  assert.equal(coat.material, fab.children[0].material)
  lamp.set(person, false)
  assert.equal(coat.material, shared)
  assert.notEqual(fab.children[0].material, shared)
})

test('interior fixtures follow the time of day with a fixed lighting budget and stay out of the fab', async () => {
  const T = await import('three')
  const { practicalLights } = await import('../dist/practical-lights.js')
  const { createDefaultOffice } = await import('@agent-office/world')
  const office = createDefaultOffice()
  const scene = new T.Scene()
  const lights = practicalLights(scene, office)
  const fixtures = scene.children.filter(node => node.isInstancedMesh)
  const pools = scene.children.find(node => node.material?.transparent)
  const fills = scene.children.filter(node => node.isPointLight)
  assert.ok(fixtures.some(batch => batch.count > 1))
  assert.ok(pools && fills.length > 0 && fills.length <= 2)
  assert.ok(fills.every(fill => !fill.castShadow))
  // The default office lies west of the cleanroom boundary at x=0.
  const vertices = pools.geometry.attributes.position
  for (let i = 0; i < vertices.count; i++) assert.ok(vertices.getX(i) <= 0)
  const update = sceneLighting(scene, office, new T.HemisphereLight(), new T.DirectionalLight(), 40,
    { windows: cityUniforms(), setLampPower: lights.setLampPower }, () => {})
  const power = mode => {
    update(mode, 1000, 1, true)
    return [pools.material.uniforms.power.value, fills[0].intensity]
  }
  const day = power('day'), night = power('night')
  assert.deepEqual(day, [0, 0])
  for (const phase of ['dawn', 'sunset'])
    power(phase).forEach((value, i) => assert.ok(value > day[i] && value < night[i]))
  update('night', 1016, 0.016, false)
  assert.ok(fills[0].intensity < night[1])
  lights.dispose()
})
