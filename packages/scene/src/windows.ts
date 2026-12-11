import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { officeExteriorSegments, siteAccess, subtractIntervals, zoneOf, type Interval, type Bounds, type Office, type OfficeTheme } from '@agent-office/world/scene'
import { cityUniforms } from './lighting.js'
import { cityPanorama } from './city-panorama.js'

type Wall = Office['world']['walls'][string]
const sill = 0.56, head = 2.97, wallHeight = 3.38
const masonry = '#ded9ca', coping = '#e9e4d6', base = '#8b958e', metal = '#496165'

function openings(wall: Wall): Interval[] {
  return wall.openings.map(({ at, width }) => [at - width / 2, at + width / 2])
}

export function buildWalls(
  scene: T.Scene, office: Office, barriers: Bounds[], entrance?: ReturnType<typeof siteAccess>['entrance'],
  theme: OfficeTheme = 'default', planting?: T.Texture,
) {
  const windows = cityUniforms()
  const glazing: T.BufferGeometry[] = [], apertures: T.BufferGeometry[] = [], daylight: T.BufferGeometry[] = []
  const solids: { matrix: T.Matrix4; color: T.Color }[] = []
  const frame = new T.Object3D(), piece = new T.Object3D()
  function mount(x: number, z: number, angle: number) {
    frame.position.set(x, 0, z)
    frame.rotation.y = angle
    frame.updateMatrix()
  }
  function block(x: number, y: number, z: number, w: number, h: number, d: number, color: string) {
    piece.position.set(x, y, z)
    piece.scale.set(w, h, d)
    piece.updateMatrix()
    solids.push({ matrix: frame.matrix.clone().multiply(piece.matrix), color: new T.Color(color) })
  }
  function plane(batch: T.BufferGeometry[], w: number, bottom: number, top: number, depth = 0) {
    const face = new T.PlaneGeometry(w, top - bottom).translate(0, (bottom + top) / 2, depth).applyMatrix4(frame.matrix)
    batch.push(face)
    return face
  }
  function frameGlass(w: number, bottom: number, top: number, style: 'partition' | 'curtain' | 'window') {
    const exterior = style !== 'partition'
    const depth = exterior ? 0.18 : 0.095
    const count = Math.max(1, style === 'curtain' ? Math.round(w / 1.5) : Math.ceil(w / (exterior ? 2.45 : 2.85)))
    const face = plane(glazing, w, bottom, top, .015)
    const tint = new T.Color('#91c6ce').toArray()
    const colors = [0, 0, 1, 1].flatMap(lower => [...tint, exterior ? .095 : .18 + lower * .10])
    face.setAttribute('color', new T.Float32BufferAttribute(colors, 4))
    if (!exterior) {
      const band = plane(glazing, w, 1.03, 1.09, .018)
      band.setAttribute('color', new T.Float32BufferAttribute(Array.from({ length: 4 }, () => [.78, .87, .86, .52]).flat(), 4))
    }
    for (const y of [bottom, top]) block(0, y, 0, w, 0.072, depth, metal)
    for (let i = 0; i <= count; i++)
      block(w * (i / count - 0.5), (top + bottom) / 2, 0, 0.055, top - bottom, depth, metal)
    if (style === 'window') {
      block(0, bottom - .035, 0.03, w, .085, .51, '#cbbfa5')
      block(0, top - .44, 0, w, .04, .085, metal)
    }
  }
  const walls = Object.values(office.world.walls)
  const moved = new Set(office.world.omittedWindowSlots?.map(id => office.world.walls[id]))
  const exterior = officeExteriorSegments(office)
  // Portions of saved walls consumed by the shell. A legacy wall can span
  // several edges or extend past an exposed segment into an interior partition.
  const mounted = new Map<Wall, Interval[]>()
  const outline = new T.Box2()
  for (const edge of exterior) {
    const horizontal = edge.side === 'north' || edge.side === 'south'
    const along = horizontal ? 0 : 1, across = horizontal ? 1 : 0
    const lo = edge.from[along], hi = edge.to[along], line = edge.from[across]
    const span: Interval = [lo, hi]
    const angle = { north: 0, south: Math.PI, west: Math.PI / 2, east: -Math.PI / 2 }[edge.side]
    function at(a: number, b: number) {
      const mid = (a + b) / 2
      mount(horizontal ? mid : line, horizontal ? line : mid, angle)
    }
    outline.expandByPoint(new T.Vector2(...edge.from))
    outline.expandByPoint(new T.Vector2(...edge.to))
    const curtain = !edge.entranceSide && !edge.fabSide
    const doors: Interval[] = [], lights: Interval[] = []
    if (entrance && edge.entranceSide) {
      const location = horizontal ? entrance.x : entrance.z
      // Do not fill the central aisle or the speedgate's reader cabinets.
      if (Math.abs(line - (horizontal ? entrance.z : entrance.x)) < .02)
        doors.push([location - 1.62, location + 1.62])
    }
    for (const wall of walls) {
      // The original catalog's sill and ribbons are inset up to 0.32m.
      const tolerance = moved.has(wall) ? (wall.thickness ?? .12) / 2 : .34
      if (wall.from[across] !== wall.to[across] || Math.abs(wall.from[across] - line) > tolerance ||
          zoneOf(office, wall.room) === 'cleanroom') continue
      const origin = wall.from[along], end = wall.to[along], sign = Math.sign(end - origin)
      const a = Math.max(lo, Math.min(origin, end)), b = Math.min(hi, Math.max(origin, end))
      if (b <= a) continue
      const covered: Interval = sign > 0 ? [a - origin, b - origin] : [origin - b, origin - a]
      const projected = (u: number, v: number): Interval =>
        sign > 0 ? [origin + u, origin + v] : [origin - v, origin - u]
      for (const [left, right] of openings(wall)) {
        const u = Math.max(covered[0], left), v = Math.min(covered[1], right)
        if (v > u) doors.push(projected(u, v))
      }
      if (wall.kind !== 'window' && wall.kind !== 'low') continue
      const used = mounted.get(wall) ?? []
      used.push(covered)
      mounted.set(wall, used)
      if (wall.kind === 'window') {
        if (curtain) {
          lights.push([a, b])
          continue
        }
        const count = Math.ceil((b - a) / 5.4)
        const pitch = (b - a) / count
        for (let i = 0; i < count; i++)
          lights.push([a + i * pitch + (i ? .27 : 0), a + (i + 1) * pitch - (i + 1 < count ? .27 : 0)])
      }
    }

    // Adjacent editable panels share rails, mullions and a continuous daylight wash.
    const runs: Interval[] = []
    for (const [a, b] of lights.sort(([l], [r]) => l - r)) {
      const last = runs.at(-1)
      if (last && a <= last[1]) last[1] = Math.max(last[1], b)
      else runs.push([a, b])
    }
    for (const [a, b] of subtractIntervals(span, doors)) {
      const w = b - a
      at(a, b)
      const panes: Interval[] = runs.map(([l, r]): Interval => [Math.max(a, l), Math.min(b, r)]).filter(([l, r]) => r > l)
      // A waist-high cutaway on the entrance side keeps the speedgate and lobby visible.
      const height = edge.entranceSide && !panes.length ? 1.08 : wallHeight
      const bottom = curtain ? .055 : sill
      const top = curtain ? wallHeight - .055 : head
      if (!curtain) {
        block(0, sill / 2, 0, w, sill, .36, masonry)
        block(0, .095, .005, w, .19, .40, base)
        if (height > head) block(0, (height + head) / 2, 0, w, height - head, .36, masonry)
        block(0, height - .047, 0, w, .094, .43, coping)
      }
      for (const [l, r] of subtractIntervals([a, b], panes)) {
        at(l, r)
        const y0 = curtain ? 0 : sill, y1 = curtain ? height : Math.min(height, head)
        block(0, (y1 + y0) / 2, 0, r - l, y1 - y0, .36, masonry)
      }
      for (const [l, r] of panes) {
        at(l, r)
        frameGlass(r - l, bottom, top, curtain ? 'curtain' : 'window')
        if (!curtain) continue
        // The portal faces inside. An observer looking IN through the opposite
        // wall sees the transparent glass and room, never a reversed sky.
        plane(apertures, r - l, bottom, top, -.095)
        const bounds = office.world.rooms[edge.room].bounds
        const reach = Math.min(4.8, bounds[across + 2] - bounds[across])
        const patch = new T.PlaneGeometry(r - l, reach).rotateX(-Math.PI / 2)
          .translate(0, .052, reach / 2).applyMatrix4(frame.matrix)
        const normal = [Math.sin(angle), Math.cos(angle)]
        patch.setAttribute('inward', new T.Float32BufferAttribute(Array.from({ length: 4 }, () => normal).flat(), 2))
        daylight.push(patch)
      }
    }
  }
  for (const wall of walls) {
    const [x, z] = wall.from, dx = wall.to[0] - x, dz = wall.to[1] - z
    const length = Math.hypot(dx, dz)
    for (const [a, b] of subtractIntervals([0, length], [...openings(wall), ...(mounted.get(wall) ?? [])])) {
      const mid = (a + b) / (2 * length), w = b - a
      mount(x + dx * mid, z + dz * mid, -Math.atan2(dz, dx))
      if (wall.kind === 'low') {
        block(0, .24, 0, w, .48, wall.thickness ?? .16, base)
        continue
      }
      const bottom = .12, top = 2.36
      block(0, bottom / 2, 0, w, bottom, wall.thickness ?? .13, base)
      frameGlass(w, bottom, top, 'partition')
    }
  }
  for (const [x, z, r, b] of barriers) {
    const horizontal = r - x >= b - z,
      w = horizontal ? r - x : b - z,
      depth = horizontal ? b - z : r - x
    mount((x + r) / 2, (z + b) / 2, horizontal ? 0 : -Math.PI / 2)
    block(0, 1.26, 0, w, 2.52, depth, '#c3d5d6')
    block(0, 0.15, 0, w, 0.3, depth + 0.035, '#729298')
    block(0, 2.52, 0, w, 0.105, depth + 0.065, '#78999d')
    block(0, 1.49, 0, w, 0.065, depth + 0.025, '#398786')
    const count = Math.ceil(w / 2.65)
    for (let j = 0; j <= count; j++)
      block(w * (j / count - 0.5), 1.26, 0, 0.036, 2.52, depth + 0.02, '#9eafb1')
  }
  const structure = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshStandardMaterial({ roughness: .76 }), solids.length)
  structure.name = 'wall-structure'
  for (const [i, p] of solids.entries()) {
    structure.setMatrixAt(i, p.matrix)
    structure.setColorAt(i, p.color)
  }
  structure.castShadow = structure.receiveShadow = true
  scene.add(structure)
  function batch(name: string, pieces: T.BufferGeometry[], material: T.Material) {
    const mesh = new T.Mesh(mergeGeometries(pieces), material)
    mesh.name = name
    scene.add(mesh)
  }
  if (glazing.length) batch('wall-glazing', glazing, new T.MeshStandardMaterial({
    vertexColors: true, side: T.DoubleSide, forceSinglePass: true,
    transparent: true, depthWrite: false, roughness: .23, metalness: .08,
  }))
  if (apertures.length) {
    const radius = outline.getSize(new T.Vector2()).length() / 2 + 8
    batch('office-city-panorama', apertures, cityPanorama(windows, outline.getCenter(new T.Vector2()), radius, theme, planting))
    batch('window-daylight', daylight, new T.ShaderMaterial({
      uniforms: windows, transparent: true, depthWrite: false, blending: T.AdditiveBlending,
      vertexShader: `
        attribute vec2 inward;
        uniform vec2 lightBearing;
        varying vec2 patchUV;
        varying float exposure;
        void main() {
          patchUV = uv;
          exposure = .35 + .65 * max(0., -dot(inward, lightBearing));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec2 patchUV;
        varying float exposure;
        uniform float daylight, dusk, dawn;
        void main() {
          float edge = min(patchUV.x, 1.-patchUV.x);
          float fade = smoothstep(0., .045, edge) * smoothstep(0., .94, patchUV.y);
          vec3 tint = mix(vec3(.81,.91,1.),vec3(1.,.60,.31),dusk+.55*dawn);
          gl_FragColor = vec4(tint, .28 * exposure * daylight * fade);
          #include <colorspace_fragment>
        }`,
    }))
  }
  return windows
}
