import * as THREE from 'three'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { box } from './models.js'
import { at, configureProp, sign, line } from './office-props.js'
import type { Item, Position } from '@agent-office/world/scene'
import type { PropParams } from './props/catalog.js'
const steel = '#728890'
const porcelain = '#e9eff0'
const ink = '#263941'

function enclosure(
  parent: THREE.Object3D,
  color: string,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
) {
  const shell = new THREE.Mesh(
    new RoundedBoxGeometry(w, h, d, 1, 0.09),
    new THREE.MeshStandardMaterial({ color, roughness: 0.46, metalness: 0.07 }),
  )
  shell.position.set(x, y, z)
  parent.add(shell)
  return shell
}

// Bake fixed pieces in the mount's local space. The mount can still move with its
// FOUP or trolley. Screens, signal lamps and other live pieces are left separate.
function batchHardware(group: THREE.Group, unlit = false, moving?: THREE.Mesh) {
  const parts: THREE.BufferGeometry[] = []
  for (const part of [...group.children]) {
    if (!(part instanceof THREE.Mesh) || part === moving) continue
    const paint = part.material
    if (unlit ? !(paint instanceof THREE.MeshBasicMaterial) : !(paint instanceof THREE.MeshStandardMaterial))
      continue
    if (paint.map || paint.opacity < 1) continue
    part.updateMatrix()
    const geometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry
    geometry.applyMatrix4(part.matrix)
    geometry.deleteAttribute('uv')
    const count = geometry.getAttribute('position').count
    const colors = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) paint.color.toArray(colors, i * 3)
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    parts.push(geometry)
    part.removeFromParent()
    if (geometry !== part.geometry) part.geometry.dispose()
    paint.dispose()
  }
  if (!parts.length) return
  const material = unlit
    ? new THREE.MeshBasicMaterial({ vertexColors: true })
    : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.64, metalness: 0.035 })
  const combined = mergeGeometries(parts)!
  group.add(new THREE.Mesh(mergeVertices(combined), material))
  combined.dispose()
  for (const geometry of parts) geometry.dispose()
}

function carrierBody() {
  const body = new THREE.Group()
  enclosure(body, '#526c7f', 1.04, 0.82, 0.89, 0, 0.49, 0)
  enclosure(body, '#91b4c6', 1.1, 0.82, 0.25, 0, 0.49, 0.36)
  box(body, ink, [1.16, 0.105, 1.02], [0, 0.055, 0])
  box(body, '#dae4e6', [0.47, 0.1, 0.38], [0, 0.96, 0])
  for (const side of [-1, 1]) {
    box(body, '#486571', [0.05, 0.54, 0.51], [side * 0.54, 0.48, 0])
    for (const y of [0.31, 0.45, 0.59]) box(body, '#aac4ce', [0.09, 0.046, 0.51], [side * 0.55, y, 0])
  }
  for (const y of [0.32, 0.45, 0.58]) box(body, '#6b8592', [0.8, 0.036, 0.034], [0, y, 0.503])
  batchHardware(body)
  body.userData.mobilePart = true
  return body
}

export function trolleyModel(oht?: PropParams) {
  const trolley = new THREE.Group()
  trolley.userData.mobilePart = true
  const trolleyBody = at(trolley, [0, 0, 0])
  enclosure(trolleyBody, porcelain, 1.38, 0.48, 0.86, 0, -0.2, 0)
  box(trolleyBody, '#325774', [1.32, 0.14, 0.91], [0, -0.2, 0])
  box(trolleyBody, oht?.accent ?? '#f4c542', [0.3, 0.09, 0.045], [0.39, -0.18, 0.48])
  configureProp(trolleyBody, oht)
  batchHardware(trolleyBody)
  return trolley
}

// Both beams share a rounded joint at each endpoint. Short ceiling hangers
// keep the walking aisles open underneath the network.
export function railModel(paths: Position[][], params?: PropParams) {
  const rail = new THREE.Group()
  const joints = new Set<string>()
  for (const path of paths) {
    for (const [i, point] of path.entries()) {
      const end = new THREE.Vector3(...point)
      const key = point.join(',')
      if (!joints.has(key)) {
        joints.add(key)
        for (const [dy, radius, color] of [
          [0, 0.115, '#7d929b'],
          [0.16, 0.065, '#cbd9dd'],
        ] as const) {
          const joint = new THREE.Mesh(
            new THREE.SphereGeometry(radius, 8, 6),
            new THREE.MeshBasicMaterial({ color }),
          )
          joint.position.copy(end).y += dy
          rail.add(joint)
        }
      }
      if (!i) continue
      const start = new THREE.Vector3(...path[i - 1])
      const length = start.distanceTo(end)
      if (!length) continue
      line(rail, start, end, '#7d929b', 0.115)
      const top = new THREE.Vector3(0, 0.16, 0)
      line(rail, start.clone().add(top), end.clone().add(top), '#cbd9dd', 0.065)
      const hangers = Math.floor(length / 5)
      for (let j = 0; j < hangers; j++) {
        const at = start.clone().lerp(end, (j + 0.5) / hangers)
        line(rail, at, at.clone().add(new THREE.Vector3(0, 0.65, 0)), '#9babb1', 0.052)
        box(rail, '#8fa1a9', [0.42, 0.09, 0.37], [at.x, at.y + 0.65, at.z])
      }
    }
  }
  configureProp(rail, { colors: params?.colors })
  batchHardware(rail, true)
  batchHardware(rail)
  return rail
}

export function stocker(shelf: THREE.Group, item: Item) {
  const slots = item.slots ?? []
  if (!slots.length) return
  const xs = slots.map((s) => s.offset[0]),
    minX = Math.min(...xs),
    maxX = Math.max(...xs)
  const center = (minX + maxX) / 2
  const span = maxX - minX + 1.65
  for (const y of [0.22, 1.54]) {
    box(shelf, '#adbdc2', [span, 0.19, 1.62], [center, y, 0])
    box(shelf, '#edf3f4', [span, 0.13, 0.1], [center, y, 0.84])
  }
  box(shelf, '#758e98', [span, 0.12, 0.1], [center, 2.93, -0.72])
  for (const x of [center - span / 2 + 0.08, center, center + span / 2 - 0.08]) {
    box(shelf, steel, [0.13, 3.06, 0.16], [x, 1.56, -0.72])
  }
  box(shelf, '#bbc9cd', [span, 2.86, 0.09], [center, 1.6, -0.78])

  batchHardware(shelf)

  const template = carrierBody()
  let commonPod: THREE.Group | undefined
  for (const slot of slots) {
    const pod = template.clone()
    pod.position.set(...slot.offset)
    shelf.add(pod)
    if (!slot.tableLabel) commonPod = pod
    sign(pod, 1.01, 0.2, 0, 0.78, 0.51, '#253943', '#ffffff', slot.tableLabel ?? '공용 캐리어')
  }
  return commonPod
}
export function queryTool(tool: THREE.Group) {
  box(tool, '#91a2aa', [4.4, 0.2, 3.18], [-0.65, 0.12, -0.1])
  enclosure(tool, porcelain, 4.02, 2.78, 2.25, -0.63, 1.58, -0.46)
  box(tool, '#728b9a', [3.95, 0.1, 2.22], [-0.63, 0.45, -0.46])
  enclosure(tool, ink, 1.85, 1.36, 0.12, -1.44, 1.75, 0.71)
  enclosure(tool, '#597a86', 1.56, 1.1, 0.13, -1.44, 1.75, 0.75)
  box(tool, '#67f0b5', [1.53, 0.065, 0.15], [-1.44, 1.75, 0.8])
  box(tool, '#aabac0', [1.62, 0.19, 1.23], [0, 0.8, 1.18])
  box(tool, ink, [1.41, 0.07, 1.07], [0, 0.92, 1.2])
  // Separate operator input from the FOUP load port.
  enclosure(tool, '#b6c6c9', 1.46, 0.1, 0.75, -1.44, 0.805, 1.78)
  box(tool, ink, [0.58, 0.036, 0.24], [-1.44, 0.873, 1.87])
  box(tool, ink, [0.11, 0.045, 0.16], [-1.02, 0.878, 1.87])

  sign(tool, 1.72, 0.55, -1.44, 2.61, 0.74, '#253943', '#dcfff0', '조회 장비')
  batchHardware(tool)
}

// The equipment's footprint is in its local coordinate system, including the operator side.
export function equipmentPad(mount: THREE.Group, [l, n, r, b]: [number, number, number, number]) {
  const pads = new THREE.Group()
  box(pads, '#b6cacc', [r - l + 0.35, 0.025, b - n + 0.35], [(l + r) / 2, 0.025, (n + b) / 2])
  for (const side of [-1, 1]) {
    const tip = side < 0 ? l : r
    box(pads, '#618b90', [0.58, 0.015, 0.09], [tip - side * 0.16, 0.047, b + 0.12])
    box(pads, '#618b90', [0.09, 0.015, 0.44], [tip + side * 0.1, 0.047, b - 0.06])
  }
  box(pads, '#afc1c5', [1.1, 0.012, 0.3], [r - 0.48, 0.015, b + 0.45])
  for (let i = 0; i < 7; i++)
    box(pads, '#80999e', [0.055, 0.012, 0.22], [r - 0.88 + i * 0.13, 0.024, b + 0.45])
  batchHardware(pads)
  mount.add(pads)
}
