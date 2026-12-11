import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { createDefaultOffice } from '@agent-office/world'
import { siteAccess } from '@agent-office/world/scene'
import { buildSiteGround } from '../dist/site-ground.js'

function groundScene(office, theme = 'default', entrance = siteAccess(office).entrance) {
  const scene = new T.Scene()
  const ground = buildSiteGround(scene, office, entrance, theme)
  scene.updateMatrixWorld(true)
  const lawn = scene.getObjectByName('site-ground')
  const { data, width, height } = lawn.material.map.image
  function pixel(x, z) {
    // Read the surface via its real UVs, temporarily bypassing the site's pick exclusion.
    const ray = new T.Raycaster(new T.Vector3(x, 5, z), new T.Vector3(0, -1, 0))
    const hits = []
    T.Mesh.prototype.raycast.call(lawn, ray, hits)
    const { uv } = hits[0]
    const offset = 4 * (Math.floor(uv.y * height) * width + Math.floor(uv.x * width))
    return Array.from(data.subarray(offset, offset + 3))
  }
  return { office, scene, ground, lawn, pixel }
}

function campus() {
  const office = createDefaultOffice()
  office.world.rooms.annex = { kind: 'office', bounds: [127, -68, 139, -58] }
  return groundScene(office)
}

test('site fades smoothly from the whole campus to a transparent plane edge', () => {
  const { office, scene, ground, lawn } = campus()
  const box = new T.Box3().setFromObject(lawn)
  for (const { bounds: [x, z, r, b] } of Object.values(office.world.rooms)) {
    assert.ok(box.min.x < x - 10 && box.min.z < z - 10)
    assert.ok(box.max.x > r + 10 && box.max.z > b + 10)
  }
  const { position, color } = lawn.geometry.attributes
  for (let i = 0; i < position.count; i++) {
    const p = new T.Vector3().fromBufferAttribute(position, i).applyMatrix4(lawn.matrixWorld)
    if (p.x === box.min.x || p.x === box.max.x || p.z === box.min.z || p.z === box.max.z)
      assert.equal(color.getW(i), 0)
  }
  const stride = lawn.geometry.parameters.widthSegments + 1
  const center = Math.floor(stride / 2) * stride + Math.floor(stride / 2)
  assert.equal(color.getW(center + 4 + 4 * stride), 1, 'open space between floors stays fully covered')
  const eastFade = Array.from({ length: Math.floor(stride / 2) + 1 }, (_, i) => color.getW(center + i))
  assert.ok(eastFade.every((alpha, i) => i === 0 || alpha <= eastFade[i - 1]))
  assert.ok(eastFade.filter(alpha => alpha > 0 && alpha < 1).length >= 4)
  const middleFade = eastFade.findIndex(alpha => alpha > 0.25 && alpha < 0.75)
  assert.ok(middleFade > 0)
  assert.equal(color.getW(center + middleFade - 4 * stride), eastFade[middleFade])
  assert.equal(color.getW(center + middleFade + 4 * stride), eastFade[middleFade])
  assert.ok(box.max.y < 0)
  ground.dispose()
  assert.equal(scene.children.length, 0)
})

test('terrain and foundations are invisible to picking at an oblique editor floor point', () => {
  const { scene, ground } = campus()
  for (const [x,z] of [[-17,0], [15,16], [-19,8], [132,-60]]) {
    const floor = new T.Vector3(x, 0, z)
    const origin = floor.clone().add(new T.Vector3(-2, 18, 12))
    const ray = new T.Raycaster(origin, floor.clone().sub(origin).normalize())
    assert.deepEqual(ray.intersectObjects(scene.children, true), [])
    const point = ray.ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0)), new T.Vector3())
    assert.ok(point.distanceTo(floor) < 1e-9)
  }
  ground.dispose()
})

test('a rotated gate has painted crossing bars and the contact shade falls away from the wall', () => {
  const office = { world: { rooms: { office: { bounds: [0, 0, 20, 16] } } } }
  const entrance = { x: 20, z: 8, yaw: Math.PI / 2 }
  const { ground, pixel } = groundScene(office, 'winter', entrance)
  assert.ok(pixel(22.35, 8)[0] > pixel(22.80, 8)[0] + 50, 'light bar against asphalt')
  assert.deepEqual(pixel(22.80, 8), pixel(22.35, 10), 'paint stays within the entrance width')
  assert.ok(pixel(20.22, 7.3)[0] < pixel(21.41, 7.3)[0] - 30, 'soft contact darkens the pavement at the wall')
  assert.ok(pixel(34, 3)[2] > pixel(34, 3)[0], 'snow has the cool window-park tint')
  ground.dispose()
})

for (const theme of ['default', 'spring', 'summer', 'autumn', 'winter']) {
  test(`${theme} lawn has a muted, cool sRGB palette`, () => {
    const office = { world: { rooms: { office: { bounds: [0, 0, 20, 16] } } } }
    const { ground, lawn, pixel } = groundScene(office, theme, null)
    assert.equal(lawn.material.map.colorSpace, T.SRGBColorSpace)
    const frosted = theme === 'winter'
    const samples = [[15, -13], [32, 8], [10, 28]].map(([x, z]) => pixel(x, z))
    for (const sample of samples) {
      const [r, g, b] = sample.map(channel => channel / 255)
      const { h, s, l } = new T.Color().setRGB(r, g, b, T.SRGBColorSpace).getHSL({}, T.SRGBColorSpace)
      assert.ok(h * 360 >= (frosted ? 170 : 95) && h * 360 <= (frosted ? 215 : 155), `hue ${h * 360}`)
      assert.ok(s >= 0.06 && s <= 0.23, `saturation ${s}`)
      assert.ok(l >= (frosted ? 0.77 : 0.55) && l <= (frosted ? 0.88 : 0.73), `lightness ${l}`)
    }
    const canopyShade = pixel(9.8, -12.6)
    for (const sample of samples) {
      assert.ok(sample.every((channel, i) => Math.abs(channel - samples[0][i]) <= 1))
      assert.ok(sample.every((channel, i) => Math.abs(channel - canopyShade[i]) <= 13))
    }
    ground.dispose()
  })
}

test('widening the office moves the loop road and curb beyond the new west wall', () => {
  const office = createDefaultOffice()
  const [west, north, east, south] = office.world.rooms.office.bounds
  const baseline = groundScene(office)
  const road = baseline.pixel(west - 4, -18)
  const curb = baseline.pixel(west - 6.66, -18)
  assert.ok(curb[0] > road[0] + 30)
  baseline.ground.dispose()

  const newWest = west - 12
  office.world.rooms.office.bounds = [newWest, north, east, south]
  const { ground, pixel } = groundScene(office)
  assert.deepEqual(pixel(newWest - 4, -18), road)
  assert.deepEqual(pixel(newWest - 6.66, -18), curb)
  assert.notDeepEqual(pixel(west - 4, -18), road, 'former road is inside the floor')
  assert.notDeepEqual(pixel(west - 6.66, -18), curb, 'former curb is inside the floor')
  ground.dispose()
})

test('a detached south wing gets its own ring and the service drive moves to its frontage', () => {
  const office = createDefaultOffice()
  const oldDrive = 46 * 0.30
  const baseline = groundScene(office)
  const road = baseline.pixel(oldDrive, 66)
  const curb = baseline.pixel(oldDrive + 2.45, 66)
  assert.ok(curb[0] > road[0] + 30)
  baseline.ground.dispose()

  const [west, north, east, south] = [63, 64, 93, 88]
  office.world.rooms.annex = { kind: 'office', bounds: [west, north, east, south] }
  const { ground, pixel } = groundScene(office)
  const midX = (west + east) / 2, midZ = (north + south) / 2
  for (const d of [4, 6.66]) {
    for (const [x, z] of [[west - d, midZ], [east + d, midZ], [midX, north - d], [midX, south + d]])
      assert.deepEqual(pixel(x, z), d === 4 ? road : curb)
  }
  for (const { bounds: [l, n, r, s] } of Object.values(office.world.rooms)) {
    for (const x of [l + 0.5, (l + r) / 2, r - 0.5]) {
      for (const z of [n + 0.5, (n + s) / 2, s - 0.5]) assert.notDeepEqual(pixel(x, z), road)
    }
  }
  const newDrive = west + (east - west) * 0.30
  assert.deepEqual(pixel(newDrive, south + 6.66), road, 'drive joins the loop through the curb')
  assert.deepEqual(pixel(newDrive, south + 14), road)
  assert.deepEqual(pixel(newDrive + 2.45, south + 14), curb)
  assert.notDeepEqual(pixel(oldDrive, 66), road, 'old service drive returns to lawn')
  ground.dispose()
})
