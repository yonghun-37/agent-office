import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Bounds, Office, OfficeTheme, Point, siteAccess } from '@agent-office/world/scene'

type Entrance = ReturnType<typeof siteAccess>['entrance']

// Authored in sRGB. The scene's cool night lighting also shades these Lambert surfaces.
const lawn = {
  default: 0x9eafa2, spring: 0xa2b3a1, summer: 0x98aa9e, autumn: 0x9eafa2, winter: 0xc7d4d9,
} satisfies Record<OfficeTheme, number>
const canopy = {
  default: 0x758d75, spring: 0x799377, summer: 0x6d886e, autumn: 0x8a8b72, winter: 0xabbcc2,
} satisfies Record<OfficeTheme, number>
const asphalt = 0x777a7b
const outerCurb = 0xacaea8

// Small groups of verge trees sit clear of the loop road, including after moving a wing.
function vergeTrees(floors: Bounds[], entrance: Entrance, drive: Point) {
  const trees: { x: number; z: number; radius: number }[] = []
  for (const [l, n, r, s] of floors) {
    for (const [x, z] of [
      [l + (r - l) * 0.28, n - 11.4], [l + (r - l) * 0.28 + 4.2, n - 12.6],
      [r + 10.9, n + (s - n) * 0.6], [l + (r - l) * 0.76, s + 11.6],
    ]) {
      if (floors.some(([a, b, c, d]) => Math.hypot(Math.max(a - x, 0, x - c), Math.max(b - z, 0, z - d)) < 10)
        || (z > drive[1] && Math.abs(x - drive[0]) < 4)
        || trees.some(t => Math.hypot(t.x - x, t.z - z) < 3.8)
        || (entrance && Math.hypot(x - entrance.x, z - entrance.z) < 12)) continue
      trees.push({ x, z, radius: [1.45, 1.08, 1.24][trees.length % 3] })
    }
  }
  return trees
}

// Bake distance to the union of the floors once. A shared office/FAB wall never gets a curb,
// and an edited L-shaped wing or detached annex gets the same treatment as the default site.
function surfaceMap(
  floors: Bounds[], bounds: Bounds, entrance: Entrance, drive: Point,
  theme: OfficeTheme, trees: ReturnType<typeof vergeTrees>,
) {
  const [left, north, right, south] = bounds
  const density = Math.min(8, 1536 / Math.max(right - left, south - north))
  const width = Math.ceil((right - left) * density), height = Math.ceil((south - north) * density)
  const dx = (right - left) / width, dz = (south - north) / height
  const distance2 = new Float32Array(width * height).fill(Infinity)
  for (const [l, n, r, s] of floors) {
    const x0 = Math.max(0, Math.floor((l - 10 - left) / dx))
    const x1 = Math.min(width, Math.ceil((r + 10 - left) / dx))
    const y0 = Math.max(0, Math.floor((south - s - 10) / dz))
    const y1 = Math.min(height, Math.ceil((south - n + 10) / dz))
    for (let row = y0; row < y1; row++) {
      const z = south - (row + 0.5) * dz, vz = Math.max(n - z, 0, z - s)
      for (let col = x0; col < x1; col++) {
        const x = left + (col + 0.5) * dx, vx = Math.max(l - x, 0, x - r)
        const i = row * width + col
        distance2[i] = Math.min(distance2[i], vx * vx + vz * vz)
      }
    }
  }

  const grass = lawn[theme]
  const pixels = new Uint8Array(width * height * 4)
  const forwardX = Math.sin(entrance?.yaw ?? 0), forwardZ = Math.cos(entrance?.yaw ?? 0)
  for (let row = 0; row < height; row++) {
    const z = south - (row + 0.5) * dz
    for (let col = 0; col < width; col++) {
      const x = left + (col + 0.5) * dx, i = row * width + col
      const d = Math.sqrt(distance2[i])
      let color = grass, shade = 1
      if (d < 1.65) {
        color = 0xc7c5be
        const joint = Math.min(Math.abs(x - 2 * Math.round(x / 2)), Math.abs(z - 2 * Math.round(z / 2)))
        // Ambient contact is part of the albedo and also works with shadow maps disabled.
        shade = (0.64 + 0.36 * T.MathUtils.smoothstep(d, 0, 1.35)) * (joint < 0.045 ? 0.93 : 1)
      } else if (d < 1.88) color = 0xd8d5cb
      else if (d < 6.55) {
        color = d > 6.18 && d < 6.32 ? 0xb8b8b0 : asphalt
        if (entrance) {
          const ex = x - entrance.x, ez = z - entrance.z
          const along = ex * forwardX + ez * forwardZ
          const across = ex * forwardZ - ez * forwardX
          if (Math.abs(across) < 1.42 && along > 2.15 && along < 6.17 && (along - 2.15) % 0.76 < 0.44)
            color = 0xdcd9c6
        }
      } else if (d < 6.77) color = outerCurb
      else if (d < 8.08) color = 0xc0bdb5
      else {
        // A one-level variation at texel scale disappears into the mipmaps.
        const grain = Math.imul(col + 1, 0x9e3779b1) ^ Math.imul(row + 1, 0x85ebca6b)
        shade = 1 - (grain >>> 31) / 255
      }
      const driveEdge = Math.abs(x - drive[0])
      if (z > drive[1] + 3.8 && driveEdge < 2.55) {
        color = driveEdge < 2.31 || d < 6.18 ? asphalt : outerCurb
        shade = 1
      }
      pixels[i * 4] = ((color >> 16) & 255) * shade
      pixels[i * 4 + 1] = ((color >> 8) & 255) * shade
      pixels[i * 4 + 2] = (color & 255) * shade
      pixels[i * 4 + 3] = 255
    }
  }
  // Local, baked canopy shadows keep the trees grounded in lightweight mode as well.
  for (const { x, z, radius } of trees) {
    const reach = radius * 1.45
    const x0 = Math.max(0, Math.floor((x - reach - left) / dx))
    const y0 = Math.max(0, Math.floor((south - z - reach) / dz))
    for (let row = y0; row < height && south - (row + 0.5) * dz > z - reach; row++) {
      for (let col = x0; col < width && left + (col + 0.5) * dx < x + reach; col++) {
        const d = Math.hypot(left + (col + 0.5) * dx - x, south - (row + 0.5) * dz - z)
        const shade = 0.95 + 0.05 * T.MathUtils.smoothstep(d, 0, reach)
        const i = (row * width + col) * 4
        for (let c = 0; c < 3; c++) pixels[i + c] *= shade
      }
    }
  }
  const map = new T.DataTexture(pixels, width, height)
  // Texels contain sRGB bytes, which Three.js decodes before applying scene lighting.
  map.colorSpace = T.SRGBColorSpace
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.anisotropy = 4
  map.needsUpdate = true
  return map
}

export function buildSiteGround(scene: T.Scene, office: Office, entrance: Entrance, theme: OfficeTheme) {
  const floors = Object.values(office.world.rooms).filter(room => !room.parent).map(room => room.bounds)
  if (!floors.length) return { dispose() {} }
  const margin = 17
  const bounds: Bounds = [
    Math.min(...floors.map(b => b[0])) - margin, Math.min(...floors.map(b => b[1])) - margin,
    Math.max(...floors.map(b => b[2])) + margin, Math.max(...floors.map(b => b[3])) + margin,
  ]
  const w = bounds[2] - bounds[0], h = bounds[3] - bounds[1]
  const fade = Math.max(24, Math.max(w, h) * 0.48)
  // A service drive meets the outermost south frontage and continues off site.
  const frontage = floors.reduce((front, floor) => floor[3] > front[3] ? floor : front)
  const drive: Point = [frontage[0] + (frontage[2] - frontage[0]) * 0.30, frontage[3]]
  const trees = vergeTrees(floors, entrance, drive)
  const map = surfaceMap(floors, bounds, entrance, drive, theme, trees)
  const plane = new T.PlaneGeometry(w + 2 * fade, h + 2 * fade, 32, 32).rotateX(-Math.PI / 2)
  const { position, uv } = plane.attributes
  const colors = new Float32Array(position.count * 4).fill(1)
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i)
    uv.setXY(i, x / w + 0.5, 0.5 - z / h)
    // One rounded fade follows the campus perimeter, including gaps between floors.
    const distance = Math.hypot(Math.max(Math.abs(x) - w / 2 + margin, 0), Math.max(Math.abs(z) - h / 2 + margin, 0))
    colors[i * 4 + 3] = 1 - T.MathUtils.smoothstep(distance, 14, fade)
  }
  plane.setAttribute('color', new T.BufferAttribute(colors, 4))
  const ground = new T.Mesh(plane, new T.MeshLambertMaterial({
    map, vertexColors: true, transparent: true, depthWrite: false,
  }))
  ground.name = 'site-ground'
  ground.position.set((bounds[0] + bounds[2]) / 2, -0.38, (bounds[1] + bounds[3]) / 2)
  ground.renderOrder = -10
  ground.receiveShadow = true

  // All raised exterior geometry shares one opaque draw, with a separate translucent lawn below.
  const pieces: T.BufferGeometry[] = []
  function piece(geometry: T.BufferGeometry, color: T.Color) {
    const mesh = geometry.index ? geometry.toNonIndexed() : geometry
    const colors = new Float32Array(mesh.attributes.position.count * 3)
    for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i)
    mesh.setAttribute('color', new T.BufferAttribute(colors, 3))
    pieces.push(mesh)
  }
  const concrete = new T.Color('#89938c'), bark = new T.Color('#746554')
  for (const [l, n, r, s] of floors)
    piece(new T.BoxGeometry(r - l + 0.24, 0.33, s - n + 0.24).translate((l + r) / 2, -0.225, (n + s) / 2), concrete)
  const foliage = new T.Color(canopy[theme])
  for (const { x, z, radius } of trees) {
    piece(new T.CylinderGeometry(0.14, 0.21, 1.85, 6).translate(x, 0.5, z), bark)
    piece(new T.IcosahedronGeometry(radius, 0).rotateY(x * 0.31).scale(1, 1.24, 0.91)
      .translate(x, radius + 1.04, z), foliage)
  }
  const raised = new T.Mesh(mergeGeometries(pieces), new T.MeshLambertMaterial({ vertexColors: true }))
  raised.name = 'site-foundations'
  raised.receiveShadow = true
  ground.raycast = raised.raycast = () => {}
  scene.add(ground, raised)
  return {
    dispose() {
      scene.remove(ground, raised)
      plane.dispose()
      ground.material.dispose()
      map.dispose()
      raised.geometry.dispose()
      raised.material.dispose()
    },
  }
}
