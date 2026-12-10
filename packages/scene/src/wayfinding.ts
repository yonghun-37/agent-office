import * as T from 'three'
import type { Bounds, Item, Office, OfficePart, ProjectBrand } from '@agent-office/world/scene'
import { box } from './models.js'
import { sign } from './office-props.js'
import { signInk } from './part-labels.js'

export function partArea(scene: T.Scene, bounds: Bounds, part: OfficePart, divider?: Item) {
  const [l, n, r, s] = bounds,
    w = r - l,
    d = s - n
  const mount = new T.Group()
  mount.position.set((r + l) / 2, 0, (s + n) / 2)
  scene.add(mount)
  const wash = new T.Mesh(
    new T.PlaneGeometry(w, d),
    new T.MeshBasicMaterial({
      color: part.color,
      transparent: true,
      opacity: 0.19,
      depthWrite: false,
    }),
  )
  wash.position.y = 0.04
  wash.rotation.x = -Math.PI / 2
  mount.add(wash)
  const inset = 0.09
  const corners = [
    [-w / 2 + inset, -d / 2 + inset],
    [w / 2 - inset, -d / 2 + inset],
    [w / 2 - inset, d / 2 - inset],
    [-w / 2 + inset, d / 2 - inset],
  ]
  const outline = new T.LineLoop(
    new T.BufferGeometry().setFromPoints(corners.map(([x, z]) => new T.Vector3(x, 0.06, z))),
    new T.LineBasicMaterial({ color: part.color }),
  )
  mount.add(outline)
  const width = Math.min(w * 0.8, 4.9)
  const plaque = new T.Group()
  mount.add(plaque)
  if (divider) {
    const [x, y, z, yaw] = divider.pose
    plaque.position.set(x - mount.position.x, y, z - mount.position.z)
    plaque.rotation.y = T.MathUtils.degToRad(yaw)
    const [sx, sy, sz] = divider.scale ?? [1, 1, 1]
    sign(plaque, Math.min(2.4, 1.75 * sx), 0.36 * sy, 0, 0.88 * sy, 0.065 * sz,
      part.color, signInk(part.color), part.name, 0)
  } else {
    // Small and custom rooms can have no leader divider. Stand the plaque
    // beside the entrance, inside the part's footprint.
    const size = Math.min(2, w * 0.44)
    plaque.position.set(-w / 2 + size / 2 + 0.15, 0, d / 2 - 0.55)
    box(plaque, '#687979', [0.07, 0.83, 0.07], [0, 0.42, 0])
    sign(plaque, size, 0.4, 0, 0.88, 0.04, part.color, signInk(part.color), part.name, 0)
  }
  sign(mount, width, 0.66, 0, 0.07, d / 2 - 0.47, part.color, signInk(part.color), part.name, -Math.PI / 2)
  return mount
}

// A project owns one wordmark texture across its lobby, glass, line boards and passes.
// Start with the company name. An uploaded logo joins it when the image has decoded.
export function companyMark(brand: ProjectBrand, redraw: () => void) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 112
  const glass = document.createElement('canvas')
  glass.width = canvas.width
  glass.height = canvas.height
  const ctx = glass.getContext('2d')!
  const plaque = canvas.getContext('2d')!
  const glassMap = new T.CanvasTexture(glass)
  glassMap.colorSpace = T.SRGBColorSpace
  const lettering = new T.MeshBasicMaterial({
    map: glassMap,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
  })
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  const material = new T.MeshBasicMaterial({ map, side: T.DoubleSide })
  let disposed = false
  let logo: HTMLImageElement | undefined
  function draw() {
    if (disposed) return
    ctx.clearRect(0, 0, 512, 112)
    ctx.fillStyle = brand.accent
    ctx.fillRect(0, 0, 11, 112)
    let start = 28
    if (logo?.naturalWidth) {
      const scale = Math.min(104 / logo.naturalWidth, 80 / logo.naturalHeight)
      const w = logo.naturalWidth * scale,
        h = logo.naturalHeight * scale
      ctx.drawImage(logo, start, (112 - h) / 2, w, h)
      start += w + 15
    }
    ctx.fillStyle = '#203239'
    ctx.font = 'bold 53px "IBM Plex Sans KR", sans-serif'
    ctx.textBaseline = 'middle'
    ctx.fillText(brand.companyName, start, 57, 492 - start)
    plaque.fillStyle = '#f8f9f4'
    plaque.fillRect(0, 0, 512, 112)
    plaque.drawImage(glass, 0, 0)
    glassMap.needsUpdate = map.needsUpdate = true
    redraw()
  }
  draw()
  if (brand.logo?.startsWith('data:image/')) {
    logo = new Image()
    logo.onload = draw
    logo.src = brand.logo
  }
  void document.fonts.ready.then(draw)
  return {
    material,
    lettering,
    dispose() {
      disposed = true
      if (logo) logo.onload = null
      material.dispose()
      map.dispose()
      lettering.dispose()
      glassMap.dispose()
    },
  }
}

function wordmark(parent: T.Object3D, material: T.Material, w: number, x: number, y: number, z: number) {
  const plate = new T.Mesh(new T.PlaneGeometry(w, (w * 112) / 512), material)
  plate.position.set(x, y, z)
  parent.add(plate)
  return plate
}

export function lobbySigns(gate: T.Group, brand: ProjectBrand, mark: ReturnType<typeof companyMark>) {
  // Leave the central gate aisle open. Mount the lobby wall on the inner left
  // and the glass sidelight on the outer right, in the entrance's local frame.
  box(gate, '#45575a', [3.15, 2.24, 0.16], [-2.58, 1.12, -0.85])
  box(gate, brand.accent, [3.15, 0.09, 0.19], [-2.58, 0.34, -0.85])
  wordmark(gate, mark.material, 2.75, -2.58, 1.39, -0.75)
  const pane = box(gate, '#bbdce0', [1.45, 2.16, 0.07], [1.92, 1.15, 0.9])
  pane.material.transparent = true
  pane.material.opacity = 0.36
  pane.material.depthWrite = false
  for (const x of [1.18, 2.66]) box(gate, '#546c70', [0.055, 2.29, 0.09], [x, 1.14, 0.9])
  wordmark(gate, mark.lettering, 1.27, 1.92, 1.43, 0.95)
}

export function fabLineBoard(
  mount: T.Group,
  office: Office,
  lines: string[],
  material: T.Material,
  width: number,
  depth: number,
) {
  const w = Math.min(5, width * 0.85),
    z = depth / 2 - 0.3
  const board = new T.Group()
  mount.add(board)
  board.position.x = (w - width) / 2 + 0.35
  wordmark(board, material, w, 0, 2.86, z)
  sign(
    board,
    w,
    0.48,
    0,
    2.86 - (w * 112) / 1024 - 0.24,
    z,
    office.brand.accent,
    signInk(office.brand.accent),
    lines.map(name => name + ' Line').join(' · '),
    0,
  )
  return board
}
