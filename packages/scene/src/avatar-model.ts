import * as THREE from 'three'
import { loadModel } from './gltf.js'
import {
  avatarColorSlots,
  avatarPartPaths,
  copyAvatar,
  type AvatarCatalog,
  type AvatarLook,
  type AvatarColors,
  type HairColorPreset,
} from './avatar.js'

const hairShapes = new WeakMap<
  THREE.BufferGeometry,
  { bare: THREE.BufferGeometry; fitted: THREE.BufferGeometry }
>()

function hairWithHat(
  geometry: THREE.BufferGeometry,
  hat: NonNullable<AvatarCatalog['hairUnderHat']>,
  worn: boolean,
) {
  const shapes = hairShapes.get(geometry)
  if (shapes) return worn ? shapes.fitted : shapes.bare
  if (!worn || (geometry.boundingBox && geometry.boundingBox.max.y <= hat.brim)) return geometry

  const fitted = geometry.clone()
  const positions = fitted.getAttribute('position')
  for (let i = 0; i < positions.count; i++) {
    const y = positions.getY(i)
    if (y <= hat.brim) continue
    const x = positions.getX(i),
      z = positions.getZ(i)
    const scale = Math.min(1, 1 / Math.hypot(x / hat.width, z / hat.depth))
    positions.setXYZ(i, x * scale, hat.brim + Math.min(y - hat.brim, hat.rise), z * scale)
  }
  fitted.computeBoundingBox()
  fitted.computeBoundingSphere()
  const pair = { bare: geometry, fitted }
  hairShapes.set(geometry, pair)
  hairShapes.set(fitted, pair)
  return fitted
}

function dyeGradient(texture: THREE.DataTexture, colors: AvatarColors, presets: HairColorPreset[]) {
  const preset = presets.find(
    (p) =>
      p.hair.toLowerCase() === colors.hair.toLowerCase() &&
      p.hairAccent.toLowerCase() === colors.hairAccent.toLowerCase(),
  )
  const stops = [colors.hair, ...(preset?.stops ?? []), colors.hairAccent].map((hex) => new THREE.Color(hex))
  const { width } = texture.image
  const pixels = texture.image.data as Uint8Array
  const mixed = new THREE.Color()
  for (let i = 0; i < width; i++) {
    const position = (i / (width - 1)) * (stops.length - 1)
    const lower = Math.min(Math.floor(position), stops.length - 2)
    const rgb = mixed.lerpColors(stops[lower], stops[lower + 1], position - lower).getHex()
    pixels.set([rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255], i * 4)
  }
  texture.needsUpdate = true
}

// Geometry and source GLTFs are cached globally. Each performer owns only its
// rig, colored materials and lightweight mesh instances.
export class AvatarAssembly {
  readonly model = new THREE.Group()
  look?: AvatarLook
  private skeleton?: THREE.Skeleton
  private parts = new Map<string, THREE.Group>()
  private slots = new Map<keyof AvatarColors | 'shell', THREE.MeshStandardMaterial>()
  private gradient?: THREE.MeshStandardMaterial
  private fitted = new THREE.Group()
  private revision = 0
  private directory: string

  constructor(directory: string) {
    this.directory = directory
    this.model.add(this.fitted)
  }

  private bindRig(scene: THREE.Object3D) {
    let template: THREE.Skeleton | undefined
    scene.traverse((node) => {
      if (node instanceof THREE.SkinnedMesh) template ??= node.skeleton
    })
    if (!template) throw new Error('아바타 본체에 스켈레톤이 없습니다.')
    const rig = scene.clone(true)
    const meshes: THREE.Object3D[] = []
    rig.traverse((node) => {
      if (node instanceof THREE.Mesh) meshes.push(node)
    })
    for (const mesh of meshes) mesh.removeFromParent()
    const bones = template.bones.map((bone) => rig.getObjectByName(bone.name) as THREE.Bone)
    this.skeleton = new THREE.Skeleton(bones, template.boneInverses)
    this.model.add(rig)
  }

  private material(source: THREE.Material) {
    if (source.name === 'hairGradient' && source instanceof THREE.MeshStandardMaterial) {
      if (!this.gradient) {
        const texture = new THREE.DataTexture(new Uint8Array(64 * 4), 64, 1)
        texture.colorSpace = THREE.SRGBColorSpace
        texture.minFilter = texture.magFilter = THREE.LinearFilter
        this.gradient = source.clone()
        this.gradient.color.set('#ffffff')
        this.gradient.map = texture
      }
      return this.gradient
    }
    const slot = source.name === 'shell' ? 'shell' : avatarColorSlots.find((name) => name === source.name)
    if (!slot || !(source instanceof THREE.MeshStandardMaterial)) return source
    let material = this.slots.get(slot)
    if (!material) {
      material = source.clone()
      this.slots.set(slot, material)
    }
    return material
  }

  private fit(scene: THREE.Object3D, path: string) {
    const group = new THREE.Group()
    group.name = path
    scene.updateWorldMatrix(true, true)
    scene.traverse((source) => {
      if (!(source instanceof THREE.SkinnedMesh)) return
      const mesh = source.clone(false)
      source.matrixWorld.decompose(mesh.position, mesh.quaternion, mesh.scale)
      mesh.material = Array.isArray(source.material)
        ? source.material.map((mat) => this.material(mat))
        : this.material(source.material)
      mesh.bind(this.skeleton!, source.bindMatrix)
      group.add(mesh)
    })
    return group
  }

  prepare(paths: string[]) {
    const revision = this.revision
    const missing = paths.filter((path) => !this.parts.has(path))
    if (!missing.length) return
    return Promise.all(missing.map((path) => loadModel(this.directory + path + '.glb'))).then((sources) => {
      if (revision !== this.revision) return
      if (!this.skeleton) this.bindRig(sources[0].scene)
      missing.forEach((path, index) => {
        if (!this.parts.has(path)) this.parts.set(path, this.fit(sources[index].scene, path))
      })
    })
  }

  update(saved: AvatarLook, suited: boolean, catalog: AvatarCatalog, officeLook = saved) {
    const look = copyAvatar(suited ? saved : officeLook)
    const uniform = catalog.suits[saved.top]
    const revision = ++this.revision
    const paths = avatarPartPaths(look, suited, uniform.overlay)
    const fit = () => {
      if (revision !== this.revision) return false
      const retained = new Set([...paths, ...avatarPartPaths(suited ? officeLook : saved, !suited, uniform.overlay)])
      for (const [path, group] of this.parts) {
        if (!retained.has(path)) {
          group.removeFromParent()
          this.parts.delete(path)
        }
      }
      const hat = catalog.hairUnderHat
      const hair = this.parts.get('hair/' + look.hair)
      if (!suited && hat && hair) {
        const worn = look.accessories.some((id) => hat.accessories.includes(id))
        for (const mesh of hair.children) {
          if (mesh instanceof THREE.Mesh) mesh.geometry = hairWithHat(mesh.geometry, hat, worn)
        }
      }
      for (const [slot, material] of this.slots)
        material.color.set(slot === 'shell' ? uniform.shell : look.colors[slot])
      const map = this.gradient?.map
      if (
        map instanceof THREE.DataTexture &&
        (!map.version ||
          this.look?.colors.hair !== look.colors.hair ||
          this.look?.colors.hairAccent !== look.colors.hairAccent)
      ) {
        dyeGradient(map, look.colors, catalog.hairColorPresets)
      }
      this.model.scale.x = look.body === 'slim' ? 0.94 : look.body === 'broad' ? 1.08 : 1
      this.look = look
      this.fitted.clear()
      for (const path of paths) this.fitted.add(this.parts.get(path)!)
      return true
    }
    const loading = this.prepare(paths)
    return loading ? loading.then(fit) : fit()
  }

  dispose() {
    this.revision++
    this.skeleton?.dispose()
    for (const material of this.slots.values()) material.dispose()
    this.gradient?.map?.dispose()
    this.gradient?.dispose()
  }
}
