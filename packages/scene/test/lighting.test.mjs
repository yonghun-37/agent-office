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

test('the continuous office shell frames the shared city and preserves doorways and interior glazing', async () => {
  const T = await import('three')
  const { buildWalls } = await import('../dist/windows.js')
  const { siteAccess } = await import('@agent-office/world/scene')
  const office = {
    display: { lighting: { sunrise: 7, sunset: 19 } },
    world: { rooms: { office: { bounds: [-14, -12, 14, 12], kind: 'office' } }, items: {}, walls: {} },
  }
  const wall = (id, kind, from, to, openings = []) => {
    office.world.walls[id] = { from, to, kind, room: 'office', openings }
  }
  wall('north-a', 'window', [-12, -12], [-9, -12])
  wall('north-b', 'window', [-1, -12], [-5, -12])
  wall('legacy-ribbon', 'window', [-13.7, -8], [-13.7, 4])
  wall('service-door', 'low', [4, -12], [10, -12], [{ at: 3, width: 2, toRoom: 'outside' }])
  wall('partition', 'glass', [0, -4], [0, 5], [{ at: 3, width: 2, toRoom: 'office' }])
  const scene = new T.Scene()
  const access = siteAccess(office)
  const windows = buildWalls(scene, office, access.barriers, access.entrance)
  scene.updateMatrixWorld(true)
  const skyline = scene.getObjectByName('office-city-panorama')
  const shell = scene.getObjectByName('wall-structure')
  const glazing = scene.getObjectByName('wall-glazing')
  const spill = scene.getObjectByName('window-daylight')
  assert.ok(skyline && shell && glazing && spill)
  assert.equal(glazing.material.transparent, true)
  const hit = (mesh, x, y, z, dx, dz) => new T.Raycaster(
    new T.Vector3(x, y, z), new T.Vector3(dx, 0, dz), 0, 1,
  ).intersectObject(mesh).length > 0
  for (const x of [-10.8, -3.3]) {
    assert.ok(hit(skyline, x, 1.7, -11.5, 0, -1))
    assert.ok(hit(glazing, x, 1.7, -11.5, 0, -1))
    assert.ok(hit(skyline, x, .2, -11.5, 0, -1))
    assert.equal(hit(shell, x, .2, -11.5, 0, -1), false)
    assert.ok(hit(skyline, x, 3.2, -11.5, 0, -1))
    assert.equal(hit(shell, x, 3.2, -11.5, 0, -1), false)
    assert.equal(hit(shell, x, 1.7, -11.5, 0, -1), false)
    assert.equal(hit(skyline, x, 1.7, -12.5, 0, 1), false)
  }
  assert.ok(hit(skyline, -13.5, 1.7, -6.3, -1, 0))
  // Legacy ribbons are slightly inset and span several structural bays.
  assert.ok(hit(shell, -13.5, 1.7, -3.5, -1, 0), 'a slim mullion spans the glass at 1.5m intervals')
  assert.equal(hit(shell, -13.5, 1.7, -3.4, -1, 0), false)
  assert.ok(hit(skyline, -13.5, 1.7, -4, -1, 0))
  for (const x of [-13.6, -7, 3, 12]) assert.ok(hit(shell, x, 1.7, -11.5, 0, -1))
  assert.equal(hit(shell, 7, .2, -11.5, 0, -1), false)
  assert.equal(hit(shell, access.entrance.x, .4, 11.5, 0, 1), false)
  assert.ok(hit(glazing, -.5, 1.7, 3, 1, 0))
  assert.equal(hit(glazing, -.5, 1.7, -1, 1, 0), false)
  assert.equal(hit(skyline, -.5, 1.7, 3, 1, 0), false)
  const update = sceneLighting(scene, office, new T.HemisphereLight(), new T.DirectionalLight(),
    40, { windows, setLampPower() {} }, () => {})
  const colors = new Set()
  for (const phase of ['day', 'dawn', 'sunset', 'night']) {
    update(phase, 0, 1, true)
    assert.equal(skyline.material.uniforms.night.value, Number(phase === 'night'))
    assert.equal(spill.material.uniforms.daylight.value > 0, phase !== 'night')
    colors.add(windows.horizon.value.getHex())
  }
  assert.equal(colors.size, 4)
})

test('all curtain panes share one seasonal panorama and track the same twilight uniforms', async () => {
  const T = await import('three')
  const { buildWalls } = await import('../dist/windows.js')
  const { createDefaultOffice } = await import('@agent-office/world')
  const { siteAccess } = await import('@agent-office/world/scene')
  const office = createDefaultOffice(), access = siteAccess(office)
  for (const [index, theme] of ['default', 'spring', 'summer', 'autumn', 'winter'].entries()) {
    const scene = new T.Scene()
    const planting = theme === 'default' ? undefined : new T.Texture()
    const light = buildWalls(scene, office, access.barriers, access.entrance, theme, planting)
    const panoramas = scene.children.filter(mesh => mesh.name === 'office-city-panorama')
    assert.equal(panoramas.length, 1)
    const uniforms = panoramas[0].material.uniforms
    assert.equal(uniforms.season.value, index)
    assert.equal(uniforms.planting.value, planting ?? null)
    for (const name of ['dawn', 'dusk', 'night', 'lightBearing']) assert.equal(uniforms[name], light[name])
  }
})
