import type { Position, TeamMember } from './types.js'
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { Asset, box } from './models.js'
import { at, configureProp, desk, propPalette, sign } from './office-props.js'
import { deskAccessories, isFurnitureModel, propScale } from './props/catalog.js'
import type { OfficeFurnitureModels } from './props/furniture-models.js'
import { buildWaferPrint } from './props/wafer-print.js'
import type { PropParams, PropSpec } from './props/catalog.js'
const ink = '#263e49'
const brass = '#927948'
const timber = '#bc9065'
const teal = '#396861'
const trim = '#6c8686'
const cream = '#e8e3cd'
const geometries = {
  box: new THREE.BoxGeometry(),
  screen: new THREE.BoxGeometry(),
  round: new RoundedBoxGeometry(1, 1, 1, 1, 0.1),
  lens: new THREE.CylinderGeometry(0.5, 0.5, 1, 16),
  drum: new THREE.CylinderGeometry(0.5, 0.5, 1, 16),
  pot: new THREE.CylinderGeometry(0.5, 0.4, 1, 12),
  leaf: new THREE.IcosahedronGeometry(0.5, 0),
}

type Shape = keyof typeof geometries
type Instance = { matrix: THREE.Matrix4; color: THREE.Color }

/** The pieces of all fixed furniture share one draw per primitive shape. */
class FurnitureBatch {
  private shapes = new Map<Shape, Instance[]>()
  private local = new THREE.Object3D()
  private origin = new THREE.Object3D()
  private palette = propPalette()

  place(position: Position, yaw = 0, params?: PropParams) {
    this.origin.position.set(...position)
    this.origin.rotation.set(0, yaw, 0)
    this.origin.scale.set(...propScale(params?.scale))
    this.origin.updateMatrix()
    this.palette = propPalette(params)
  }

  piece(shape: Shape, color: string, size: Position, center: Position, rotation: Position = [0, 0, 0]) {
    this.local.position.set(...center)
    this.local.scale.set(...size)
    this.local.rotation.set(...rotation)
    this.local.updateMatrix()
    const instances = this.shapes.get(shape) ?? []
    instances.push({
      color: new THREE.Color(this.palette.get(color.toLowerCase()) ?? color),
      matrix: this.origin.matrix.clone().multiply(this.local.matrix),
    })
    this.shapes.set(shape, instances)
  }

  finish(scene: THREE.Object3D, screen: THREE.MeshStandardMaterial, diffuser: THREE.MeshStandardMaterial) {
    for (const [shape, instances] of this.shapes) {
      const material =
        shape === 'screen' ? screen : shape === 'lens' ? diffuser : new THREE.MeshStandardMaterial({ roughness: 0.76 })
      const mesh = new THREE.InstancedMesh(geometries[shape], material, instances.length)
      instances.forEach(({ matrix, color }, i) => {
        mesh.setMatrixAt(i, matrix)
        mesh.setColorAt(i, color)
      })
      mesh.name = 'office furniture ' + shape
      mesh.castShadow = mesh.receiveShadow = true
      scene.add(mesh)
    }
  }
}

export function floorTexture(finish: string) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')!
  if (finish === 'wood') {
    const planks = ['#ba926a', '#c6a17a', '#c29b74', '#b9906a', '#c8a682', '#c39c78', '#bc9672', '#c9a27c']
    planks.forEach((c, i) => {
      const y = i * 32
      ctx.fillStyle = c
      ctx.fillRect(0, y, 256, 32)
      ctx.fillStyle = 'rgba(87,58,36,.23)'
      ctx.fillRect(0, y, 256, 1.3)
      ctx.fillRect((i * 87) % 256, y, 1.4, 32)
      ctx.fillStyle = 'rgba(111,72,40,.10)'
      for (let k = 1; k < 9; k++) ctx.fillRect((k * 71 + i * 47) % 236, y + k * 3, 26 + ((i * k) % 65), 0.9)
    })
  } else {
    const carpet = finish === 'carpet'
    const tints = carpet
      ? ['#91a8a0', '#97aba4', '#95aaa2', '#90a59d']
      : ['#d9d9cd', '#deded1', '#dbdbd0', '#ddded2']
    for (let i = 0; i < 4; i++) {
      const x = (i % 2) * 128,
        y = Math.floor(i / 2) * 128
      ctx.fillStyle = tints[i]
      ctx.fillRect(x, y, 128, 128)
      ctx.fillStyle = carpet ? 'rgba(61,83,74,.08)' : 'rgba(123,128,118,.24)'
      ctx.fillRect(x, y, 128, 1.7)
      ctx.fillRect(x, y, 1.7, 128)
      if (carpet) {
        for (let j = 2; j < 128; j += 5) {
          if (i === 0 || i === 3) ctx.fillRect(x, y + j, 128, 1)
          else ctx.fillRect(x + j, y, 1, 128)
        }
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.anisotropy = 4
  return tex
}

function plant(b: FurnitureBatch, x = 0, y = 0, z = 0, s = 1) {
  b.piece('pot', '#c4b39b', [0.67 * s, 0.57 * s, 0.67 * s], [x, y + 0.285 * s, z])
  b.piece('drum', '#674d39', [0.56 * s, 0.03 * s, 0.56 * s], [x, y + 0.57 * s, z])
  const colors = ['#376254', '#467c5a', '#63906a', '#50825e', '#2e655a']
  for (let i = 0; i < 11; i++) {
    const a = i * 2.4
    const r = (i % 3 === 0 ? 0.26 : 0.2) * s
    const h = (0.54 + (i % 4) * 0.12) * s
    const dx = Math.sin(a),
      dz = Math.cos(a)
    b.piece(
      'drum',
      '#4a7254',
      [0.037 * s, h, 0.037 * s],
      [x + (dx * r) / 2, y + 0.56 * s + h * 0.45, z + (dz * r) / 2],
      [dz * 0.29, 0, -dx * 0.29],
    )
    b.piece(
      'leaf',
      colors[i % colors.length],
      [0.29 * s, 0.63 * s, 0.21 * s],
      [x + Math.sin(a) * r, y + 0.53 * s + h, z + Math.cos(a) * r],
      [Math.cos(a) * 0.58, a, -Math.sin(a) * 0.58],
    )
  }
}

function screenStand(b: FurnitureBatch, x: number, y: number, z: number, w: number, accent: string) {
  b.piece('round', ink, [0.5, 0.045, 0.27], [x, y + 0.023, z])
  b.piece('box', ink, [0.075, 0.27, 0.095], [x, y + 0.14, z])
  b.piece('round', '#263a43', [w, 0.59, 0.085], [x, y + 0.53, z])
  b.piece('screen', '#284953', [w - 0.08, 0.5, 0.012], [x, y + 0.53, z + 0.049])
  b.piece('box', accent, [w * 0.62, 0.033, 0.015], [x - w * 0.11, y + 0.7, z + 0.058])
  for (let i = 0; i < 4; i++) {
    b.piece(
      'box',
      i % 2 ? '#72a498' : '#a5b8a4',
      [w * (0.18 + 0.11 * (i % 3)), 0.025, 0.016],
      [x - w * 0.22, y + 0.59 - i * 0.068, z + 0.058],
    )
  }
}

function workstation(b: FurnitureBatch, member: TeamMember, leader: boolean) {
  const w = leader ? 2.8 : 2.5
  const d = leader ? 1.18 : 1.13
  for (const xx of [-w / 2 + 0.16, w / 2 - 0.16]) {
    b.piece('round', trim, [0.11, 0.71, 0.75], [xx, 0.37, 0])
    b.piece('round', ink, [0.19, 0.065, 0.84], [xx, 0.052, 0])
  }
  b.piece('round', '#644e41', [w, 0.11, d], [0, 0.73, 0])
  b.piece('round', leader ? '#ae8157' : '#c49e74', [w, 0.08, d], [0, 0.815, 0])
  b.piece('round', member.color, [0.68, 0.2, 0.05], [-w * 0.29, 0.85, d / 2 - 0.025])
  b.piece('box', member.color, [w * 0.82, 0.28, 0.055], [0, 0.84, -d / 2 + 0.01])
  screenStand(b, leader ? -0.17 : -0.16, 0.86, -0.19, leader ? 1.33 : 0.99, member.color)
  b.piece('round', '#52666b', [0.55, 0.035, 0.21], [0, 0.873, 0.38])
  b.piece('round', '#35464b', [0.1, 0.05, 0.15], [0.41, 0.88, 0.38])
  const { left, right } = deskAccessories(member.id)
  const x = -w / 2 + 0.28
  switch (left) {
    case 'succulent':
      b.piece('pot', '#be8064', [0.28, 0.2, 0.28], [x, 0.955, 0.12])
      b.piece('drum', '#62564a', [0.235, 0.02, 0.235], [x, 1.057, 0.12])
      for (let i = 0; i < 7; i++) {
        const a = (Math.PI * 2 * i) / 7
        b.piece(
          'leaf',
          i % 2 ? '#7a9a73' : '#558779',
          [0.11, 0.26, 0.12],
          [x + 0.075 * Math.sin(a), 1.15, 0.12 + 0.075 * Math.cos(a)],
          [0, a - Math.PI / 2, -0.7],
        )
      }
      break
    case 'wafer':
      b.piece('round', ink, [0.32, 0.055, 0.2], [x, 0.884, 0.12])
      b.piece('drum', '#82a6a8', [0.3, 0.035, 0.3], [x, 1.035, 0.13], [1.34, 0, 0])
      for (const offset of [-0.065, 0, 0.065]) {
        b.piece('box', '#b6c7ad', [0.012, 0.2, 0.014], [x + offset, 1.044, 0.146], [-0.23, 0, 0])
      }
      break
    case 'pens':
      b.piece('pot', member.color, [0.21, 0.19, 0.21], [x, 0.95, 0.1])
      for (const [i, color] of [ink, brass, '#a57361'].entries()) {
        b.piece(
          'drum',
          color,
          [0.031, 0.24, 0.031],
          [x + (i - 1) * 0.045, 1.08, 0.1],
          [0, 0, (i - 1) * -0.16],
        )
      }
      break
    case 'mug':
      b.piece('drum', cream, [0.2, 0.2, 0.2], [x, 0.955, 0.2])
      b.piece('drum', '#644c39', [0.16, 0.012, 0.16], [x, 1.056, 0.2])
      b.piece('round', cream, [0.105, 0.12, 0.062], [x + 0.11, 0.97, 0.2])
      break
    case 'notebook':
      b.piece('round', '#507c76', [0.37, 0.048, 0.46], [x, 0.882, 0.13], [0, -0.09, 0])
      b.piece('box', '#ebddbc', [0.33, 0.032, 0.42], [x, 0.92, 0.13], [0, -0.09, 0])
      b.piece('box', brass, [0.025, 0.024, 0.33], [x + 0.055, 0.947, 0.14], [0, -0.28, 0])
      break
  }
  const rx = w / 2 - 0.25
  if (right === 'monitor') {
    screenStand(b, rx - 0.13, 0.86, -0.16, 0.61, member.color)
  } else if (right === 'trays') {
    for (const y of [0.875, 0.985]) {
      b.piece('round', '#62777c', [0.44, 0.04, 0.42], [rx, y, -0.05])
      b.piece('box', cream, [0.35, 0.045, 0.36], [rx, y + 0.04, -0.03])
      for (const side of [-1, 1])
        b.piece('box', trim, [0.025, 0.08, 0.42], [rx + side * 0.2, y + 0.05, -0.05])
    }
  } else {
    b.piece('drum', brass, [0.27, 0.045, 0.27], [rx, 0.86, -0.2])
    b.piece('drum', ink, [0.036, 0.37, 0.036], [rx, 1.055, -0.2])
    b.piece('box', brass, [0.31, 0.037, 0.04], [rx - 0.13, 1.24, -0.2], [0, 0, -0.12])
    b.piece('pot', member.color, [0.25, 0.14, 0.25], [rx - 0.27, 1.17, -0.2], [Math.PI, 0, 0])
    b.piece('lens', '#ffeac2', [0.22, 0.02, 0.22], [rx - 0.27, 1.095, -0.2])
  }
}

function meetingTable(b: FurnitureBatch) {
  for (const z of [-0.89, 0.89]) {
    b.piece('round', '#60726f', [1.28, 0.7, 0.29], [0, 0.37, z])
    b.piece('round', ink, [1.48, 0.07, 0.44], [0, 0.07, z])
  }
  b.piece('round', '#8b6a50', [2.05, 0.14, 3.12], [0, 0.77, 0])
  b.piece('round', '#cba57e', [2.05, 0.07, 3.12], [0, 0.845, 0])
  b.piece('round', ink, [0.19, 0.023, 0.46], [0, 0.893, 0])
  for (const [x, z] of [
    [-0.62, -0.91],
    [0.61, 0.77],
  ]) {
    b.piece('box', '#294b57', [0.39, 0.034, 0.47], [x, 0.9, z], [0, 0.12, 0])
    b.piece('box', '#7eaaa2', [0.29, 0.01, 0.32], [x, 0.923, z], [0, 0.12, 0])
  }
}

function sofa(b: FurnitureBatch) {
  b.piece('round', '#574c40', [4.05, 0.19, 1.02], [0, 0.15, 0])
  b.piece('round', '#31554e', [4.16, 0.4, 1.14], [0, 0.34, 0])
  b.piece('round', '#496f63', [4.14, 0.62, 0.26], [0, 0.69, -0.44], [-0.1, 0, 0])
  for (const x of [-1.23, 0, 1.23]) {
    b.piece('round', '#679182', [1.18, 0.25, 0.84], [x, 0.57, 0.08])
    b.piece('round', '#588171', [1.19, 0.48, 0.23], [x, 0.82, -0.28], [-0.13, 0, 0])
  }
  for (const side of [-1, 1]) {
    b.piece('round', '#486f63', [0.23, 0.44, 1.13], [side * 1.95, 0.62, 0])
    b.piece(
      'round',
      side > 0 ? '#b67e5d' : '#c9bc94',
      [0.46, 0.45, 0.18],
      [side * 1.47, 0.81, -0.1],
      [-0.21, 0.05, side * 0.19],
    )
  }
}

function teaBar(b: FurnitureBatch) {
  b.piece('box', '#78664d', [4.43, 0.13, 0.94], [0, 0.1, 0])
  b.piece('round', '#bfa17e', [4.5, 0.78, 0.99], [0, 0.53, 0])
  b.piece('round', '#e2decb', [4.52, 0.105, 1.04], [0, 0.96, 0])
  for (const x of [-1.57, -0.55, 0.5, 1.56]) {
    b.piece('box', '#a78463', [0.92, 0.66, 0.035], [x, 0.51, 0.51])
    b.piece('box', ink, [0.25, 0.034, 0.06], [x, 0.73, 0.54])
  }
  // Espresso machine, group head, drip tray and two cups.
  b.piece('round', ink, [0.89, 0.7, 0.59], [-1.23, 1.36, -0.07])
  b.piece('round', '#84928c', [0.75, 0.2, 0.61], [-1.23, 1.67, -0.04])
  b.piece('box', cream, [0.39, 0.045, 0.12], [-1.23, 1.53, 0.27])
  b.piece('box', '#172e32', [0.67, 0.37, 0.11], [-1.23, 1.29, 0.23])
  b.piece('round', '#aeb8ad', [0.72, 0.04, 0.33], [-1.23, 1.095, 0.33])
  for (const x of [-1.4, -1.06]) b.piece('drum', cream, [0.18, 0.14, 0.18], [x, 1.19, 0.31])
  b.piece('round', '#e0e7db', [0.61, 0.75, 0.57], [1.42, 1.39, -0.06])
  b.piece('box', ink, [0.36, 0.25, 0.05], [1.42, 1.4, 0.23])
  b.piece('drum', '#557e94', [0.34, 0.12, 0.34], [1.42, 1.82, -0.06])
  b.piece('pot', '#83abb4', [0.49, 0.52, 0.49], [1.42, 2.06, -0.06])
  b.piece('drum', '#9ebec4', [0.48, 0.06, 0.48], [1.42, 2.32, -0.06])
  plant(b, 0.23, 1.02, -0.12, 0.36)
}

function coffeeTable(b: FurnitureBatch) {
  b.piece('drum', '#566359', [0.62, 0.08, 0.62], [0, 0.075, 0])
  b.piece('drum', brass, [0.17, 0.47, 0.17], [0, 0.29, 0])
  b.piece('drum', timber, [1.36, 0.1, 1.36], [0, 0.55, 0])
  b.piece('box', '#bec7ad', [0.38, 0.032, 0.49], [-0.16, 0.62, 0.07], [0, 0.13, 0])
  b.piece('drum', '#f3ebd4', [0.18, 0.16, 0.18], [0.24, 0.69, -0.12])
  b.piece('drum', '#594636', [0.14, 0.012, 0.14], [0.24, 0.777, -0.12])
}

function reception(b: FurnitureBatch) {
  b.piece('round', '#645b4d', [3.04, 0.16, 1.11], [0, 0.12, 0])
  b.piece('round', teal, [3.12, 0.87, 1.17], [0, 0.64, 0])
  for (let i = 0; i < 17; i++)
    b.piece('round', '#b39570', [0.072, 0.75, 0.09], [-1.42 + i * 0.12, 0.64, 0.58])
  b.piece('round', '#e1d4b7', [3.16, 0.13, 1.25], [0, 1.12, 0])
  screenStand(b, -0.67, 1.19, -0.12, 0.86, '#77b4a5')
  plant(b, 1.12, 1.19, 0, 0.4)
}

type Seat = { pose: Position; yaw: number }

/** Use the GLB's measured seat plane for every reading, typing and meeting chair. */
export function chairs(scene: THREE.Scene, asset: string, seats: Seat[]) {
  const batch = new THREE.Group()
  scene.add(batch)
  const transform = new THREE.Object3D()
  const placements = seats.map(({ pose, yaw }) => {
    // Source seat centre is at +.116 Z. Its scaled centre belongs .08 in front of the hips.
    transform.position.set(pose[0] - 0.107 * Math.sin(yaw), 0, pose[2] - 0.107 * Math.cos(yaw))
    transform.rotation.set(0, yaw, 0)
    transform.scale.set(1.89, 0.877, 1.61)
    transform.updateMatrix()
    return transform.matrix.clone()
  })
  function instance(model: THREE.Object3D) {
    for (const old of batch.children) if (old instanceof THREE.InstancedMesh) old.dispose()
    batch.clear()
    model.updateWorldMatrix(true, true)
    model.traverse((part) => {
      if (!(part instanceof THREE.Mesh)) return
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, seats.length)
      placements.forEach((matrix, i) => mesh.setMatrixAt(i, matrix.clone().multiply(part.matrixWorld)))
      mesh.castShadow = mesh.receiveShadow = true
      batch.add(mesh)
    })
  }
  const fallback = new THREE.Group()
  box(fallback, ink, [0.105, 0.34, 0.105], [0, 0.17, 0.04])
  box(fallback, teal, [0.465, 0.08, 0.31], [0, 0.348, 0.116])
  box(fallback, teal, [0.465, 0.43, 0.07], [0, 0.57, -0.08])
  instance(fallback)
  new Asset({ asset }, fallback, instance)
}

function meetingScreen(
  scene: THREE.Object3D,
  b: FurnitureBatch,
  position: Position,
  yaw: number,
  params?: PropParams,
) {
  const root = at(scene, position)
  root.rotation.y = yaw
  root.scale.set(...propScale(params?.scale))
  b.piece('round', ink, [5.15, 2.3, 0.2], [0, 1.83, 0])
  const canvas = document.createElement('canvas')
  canvas.width = 800
  canvas.height = 324
  const ctx = canvas.getContext('2d')!
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(4.99, 2.13), new THREE.MeshBasicMaterial({ map }))
  panel.position.set(0, 1.83, 0.113)
  root.add(panel)
  let prev = '',
    lastText = '',
    lastTone = ''
  const draw = (message: string, tone = '') => {
    const signature = message + '|' + tone
    if (prev === signature) return
    prev = signature
    lastText = message
    lastTone = tone
    const color =
      message.includes('데이터 이상') || tone === 'warning'
        ? '#f2bf69'
        : message.includes('이상 확인') || tone === 'error'
          ? '#ff9e80'
          : (params?.accent ?? '#8bdbc5')
    ctx.fillStyle = params?.colors?.['#203e48'] ?? '#203e48'
    ctx.fillRect(0, 0, 800, 324)
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 12, 324)
    ctx.fillStyle = '#d6e5de'
    ctx.font = '600 39px "IBM Plex Sans KR", sans-serif'
    ctx.fillText(params?.label ?? '회의실   /   REVIEW', 42, 67)
    ctx.fillStyle = '#52716f'
    ctx.fillRect(43, 81, 707, 3)
    ctx.fillStyle = message ? color : '#d6e4da'
    ctx.font = '700 152px "IBM Plex Sans KR", sans-serif'
    ctx.fillText(message || '회의 대기', 42, 258, 710)
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i === 0 ? color : '#577572'
      ctx.fillRect(44 + i * 36, 289, 22, 5)
    }
    map.needsUpdate = true
  }
  draw('')
  void document.fonts.ready.then(() => {
    prev = ''
    draw(lastText, lastTone)
  })
  return draw
}

// Local front-face anchors on the authored models. Signs inherit their mount's scale and yaw.
const plaqueAnchors = {
  chartBoard: [1.82, 2.0, 0.105],
  staffLockers: [1.6, 2.02, 0.365],
  vendingMachine: [0.98, 1.87, 0.471],
} as const

function furniture(
  parent: THREE.Object3D,
  b: FurnitureBatch,
  models: OfficeFurnitureModels,
  spec: PropSpec,
  position: Position,
  yaw: number,
  label = '',
) {
  const { type, params } = spec
  if (isFurnitureModel(type)) {
    const mount = at(parent, position)
    mount.rotation.y = yaw
    void models.add(mount, type, params).catch((error) => console.warn(type + ' 가구 GLB 로드 실패', error))
    if (params?.label && (type === 'chartBoard' || type === 'staffLockers' || type === 'vendingMachine')) {
      const [width, y, z] = plaqueAnchors[type]
      sign(mount, width, 0.16, 0, y, z, '#365751', '#fff9e5', params.label, 0)
    }
    return
  }
  b.place(position, yaw, params)
  switch (type) {
    case 'waferPrint': {
      const mount = at(parent, position)
      mount.rotation.y = yaw
      buildWaferPrint(mount, params)
      break
    }
    case 'sofa':
      sofa(b)
      break
    case 'tea':
      teaBar(b)
      break
    case 'plant':
      plant(b)
      break
    case 'coffeeTable':
      coffeeTable(b)
      break
    case 'meetingTable':
      meetingTable(b)
      break
    case 'reception':
      reception(b)
      break
    case 'screen':
      return meetingScreen(parent, b, position, yaw, params)
    case 'workstation':
      workstation(b, { id: label, color: params?.accent ?? teal }, false)
      break
    case 'desk':
    case 'wallMonitor':
    case 'glb': {
      const root = at(parent, position)
      root.rotation.y = yaw
      if (type === 'desk') desk(root, 2.4, params?.accent)
      if (type === 'wallMonitor') {
        const accent = params?.accent ?? '#61c4af'
        box(root, '#263e49', [2.46, 1.36, 0.15], [0, 1.57, 0])
        box(root, '#214950', [2.31, 1.21, 0.035], [0, 1.57, 0.088])
        box(root, accent, [2.3, 0.06, 0.04], [0, 2.13, 0.11])
        sign(root, 2.19, 0.32, 0, 1.91, 0.115, '', '#e8faf1', params?.label ?? label)
        for (const y of [1.3, 1.49, 1.68]) box(root, '#38646a', [2.03, 0.012, 0.014], [0, y, 0.115])
        for (const [i, height] of [0.15, 0.29, 0.22, 0.4, 0.32, 0.46, 0.38, 0.49].entries()) {
          box(root, accent, [0.15, height, 0.016], [-0.91 + i * 0.26, 1.24 + height / 2, 0.12])
        }
      }
      if (type === 'glb') {
        const model = new Asset({ asset: params?.asset }, new THREE.Group(), (object) =>
          configureProp(object, { colors: params?.colors }),
        )
        root.add(model.object)
      }
      configureProp(root, params)
      break
    }
  }
}

export function buildFurnitureProp(
  root: THREE.Group,
  spec: PropSpec,
  label: string,
  models: OfficeFurnitureModels,
  screen: THREE.MeshStandardMaterial,
  diffuser: THREE.MeshStandardMaterial,
) {
  const batch = new FurnitureBatch()
  furniture(root, batch, models, spec, [0, 0, 0], 0, label)
  batch.finish(root, screen, diffuser)
}
