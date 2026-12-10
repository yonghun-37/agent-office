import * as T from 'three'
import { zoneOf, type Bounds, type Office } from '@agent-office/world/scene'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { deskAccessories } from './props/catalog.js'

export function practicalLights(scene: T.Scene, office: Office) {
  const screen = new T.MeshStandardMaterial({ roughness: 0.44, emissive: '#66b4b0', emissiveIntensity: 0.07 })
  const diffuser = new T.MeshStandardMaterial({ color: '#785f48', emissive: '#ffce91', emissiveIntensity: 0, roughness: 1 })
  const bronze = new T.MeshStandardMaterial({ color: '#78624e', roughness: 0.65 })
  const shades = new Set<T.MeshStandardMaterial>([diffuser])
  const fills: T.PointLight[] = []
  const shells: T.Matrix4[] = [],
    lenses: T.Matrix4[] = [],
    patches: T.PlaneGeometry[] = []
  const pool = new T.ShaderMaterial({
    uniforms: { power: { value: 0 }, tint: { value: new T.Color('#ffca86') } },
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    vertexShader: `
      varying vec2 offset;
      void main() {
        offset = 2. * uv - 1.;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 offset;
      uniform float power;
      uniform vec3 tint;
      void main() {
        float spill = 1. - smoothstep(0., 1., length(offset));
        gl_FragColor = vec4(tint, spill * spill * power);
        #include <colorspace_fragment>
      }`,
  })
  function patch(x: number, z: number, rx: number, rz: number, bounds: Bounds, surface?: T.Matrix4) {
    const left = Math.max(x - rx, bounds[0]),
      right = Math.min(x + rx, bounds[2]),
      top = Math.max(z - rz, bounds[1]),
      bottom = Math.min(z + rz, bounds[3])
    if (right <= left || bottom <= top) return
    const floor = new T.PlaneGeometry(right - left, bottom - top)
    floor.rotateX(-Math.PI / 2).translate((left + right) / 2, 0.04, (top + bottom) / 2)
    const { position, uv } = floor.attributes
    for (let i = 0; i < position.count; i++)
      uv.setXY(i, 0.5 + (position.getX(i) - x) / (2 * rx), 0.5 + (position.getZ(i) - z) / (2 * rz))
    if (surface) floor.applyMatrix4(surface)
    patches.push(floor)
  }
  function cylinder(
    batch: T.Matrix4[], x: number, y: number, z: number, width: number, height: number, depth = width,
  ) {
    batch.push(new T.Matrix4().makeScale(width, height, depth).setPosition(x, y, z))
  }
  function ceiling(x: number, z: number, bounds: Bounds, pendant: boolean) {
    const height = pendant ? 3.05 : 3.58
    if (pendant) cylinder(shells, x, height + 0.33, z, 0.035, 0.62)
    const width = pendant ? 1.25 : 1.1, depth = pendant ? 0.74 : 0.34
    cylinder(shells, x, height, z, width, 0.13, depth)
    cylinder(lenses, x, height + 0.015, z, width * 0.92, 0.17, depth * 0.87)
    patch(x, z, 5, 5, bounds)
  }
  const rooms = Object.entries(office.world.rooms), items = Object.values(office.world.items)
  const filled = new Set<string>()
  for (const [id, room] of rooms) {
    if (zoneOf(office, id) === 'cleanroom') continue
    const [l, t, r, b] = room.bounds
    let cx = (l + r) / 2,
      cz = (t + b) / 2
    if (room.kind === 'meeting') {
      const table = items.find((i) => i.room === id && i.type === 'meetingTable')
      if (table) [cx, , cz] = table.pose
      ceiling(cx, cz, room.bounds, true)
    } else if (
      ['work', 'archive', 'corridor'].includes(room.kind) ||
      (room.kind === 'office' && !rooms.some(([, child]) => child.parent === id))
    ) {
      const nx = Math.min(3, Math.ceil((r - l) / 12))
      const nz = Math.min(3, Math.ceil((b - t) / 12))
      for (let i = 0; i < nx; i++)
        for (let j = 0; j < nz; j++)
          ceiling(l + (i + 0.5) * (r - l) / nx, t + (j + 0.5) * (b - t) / nz, room.bounds, false)
    }
    // Only two shadowless fills in the whole site, even after rooms are duplicated.
    if (['meeting', 'work'].includes(room.kind) && !filled.has(room.kind)) {
      const fill = new T.PointLight('#ffcf9a', 0, 14)
      fill.position.set(cx, 4.7, cz)
      scene.add(fill)
      fills.push(fill)
      filled.add(room.kind)
    }
  }
  for (const item of items) {
    if (zoneOf(office, item.room) === 'cleanroom') continue
    const [x, y, z, yaw] = item.pose
    const [sx, sy, sz] = item.scale ?? [1, 1, 1]
    if (item.type === 'floorLamp') {
      patch(x, z, 3.6 * sx, 3.6 * sz, office.world.rooms[item.room].bounds)
    } else if (
      item.type === 'workstation' && !item.asset && deskAccessories(item.deskOwner ?? item.label).right === 'lamp'
    ) {
      // Clip the small pool to the tabletop in local coordinates before applying the desk pose.
      const surface = new T.Matrix4().makeRotationY(T.MathUtils.degToRad(yaw))
      surface.scale(new T.Vector3(sx, sy, sz)).setPosition(x, y + 0.824 * sy, z)
      patch(0.73, -0.2, 0.65, 0.6, [-1.24, -0.55, 1.24, 0.55], surface)
    }
  }
  for (const wall of Object.values(office.world.walls)) {
    if (wall.kind === 'glass' || zoneOf(office, wall.room) === 'cleanroom') continue
    const bounds = office.world.rooms[wall.room].bounds
    const dx = wall.to[0] - wall.from[0], dz = wall.to[1] - wall.from[1]
    const length = Math.hypot(dx, dz), count = Math.floor(length / 6)
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) / count
      if (wall.openings.some((o) => Math.abs(u * length - o.at) < o.width / 2 + 0.3)) continue
      const x = wall.from[0] + u * dx, z = wall.from[1] + u * dz
      cylinder(lenses, x, 0.58, z, 0.28, 0.075)
      patch(x, z, 3.25, 3.25, bounds)
    }
  }
  const drum = new T.CylinderGeometry(0.43, 0.5, 1, 16)
  const batches: T.InstancedMesh[] = []
  function batch(matrices: T.Matrix4[], material: T.Material) {
    if (!matrices.length) return
    const mesh = new T.InstancedMesh(drum, material, matrices.length)
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix))
    scene.add(mesh)
    batches.push(mesh)
  }
  batch(shells, bronze)
  batch(lenses, diffuser)
  const geometry = patches.length ? mergeGeometries(patches) : undefined
  if (geometry) scene.add(new T.Mesh(geometry, pool))

  return {
    screen,
    diffuser,
    shade(material: T.MeshStandardMaterial) {
      const result = material.clone()
      result.emissive.copy(diffuser.emissive)
      result.emissiveIntensity = diffuser.emissiveIntensity
      shades.add(result)
      return result
    },
    setLampPower(power: number) {
      screen.emissiveIntensity = 0.07 + 0.55 * power
      for (const shade of shades) shade.emissiveIntensity = 0.72 * power
      pool.uniforms.power.value = 0.22 * power
      for (const fill of fills) fill.intensity = 28 * power
    },
    dispose() {
      for (const mesh of batches) mesh.dispose()
      for (const mat of shades) mat.dispose()
      screen.dispose()
      bronze.dispose()
      drum.dispose()
      geometry?.dispose()
      pool.dispose()
    },
  }
}
