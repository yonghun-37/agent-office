import { Mesh, MeshStandardMaterial, type Material, type Object3D, type Vector3 } from 'three'
import type { HousingCutaway } from '@agent-office/world/scene'

const faceBits = { front: 1, back: 2, right: 4, left: 8, roof: 16 }
const allFaces = 32

// Three.js does not copy shader hooks when cloning a cleanroom material.
function cloneMaterial<M extends Material>(source: M): M {
  const clone = source.clone()
  clone.onBeforeCompile = source.onBeforeCompile
  return clone
}

/** Named GLB nodes may be meshes or groups of material primitives. Index them once on the clone. */
export function equipmentHousing(model: Object3D, yaw: number) {
  const parts: { mesh: Mesh; face: number; original: Material | Material[]; castShadow: boolean }[] = []
  let signal: MeshStandardMaterial | undefined
  function equipmentMaterial(material: Material) {
    // Each safety window is a single two-sided sheet. A second back-face pass adds no detail.
    if (material.name === 'housing-safety-glass') material.forceSinglePass = true
    if (material.name === 'pkg-signal' && material instanceof MeshStandardMaterial)
      return (signal ??= cloneMaterial(material))
    return material
  }
  function index(node: Object3D, inherited = 0) {
    const name = /^housing_(?:frame|glass|panel)_(front|back|right|left|roof)$/.exec(node.name)
    const face = name ? faceBits[name[1] as keyof typeof faceBits] : inherited
    if (node instanceof Mesh) {
      node.material = Array.isArray(node.material) ? node.material.map(equipmentMaterial) : equipmentMaterial(node.material)
      if (face && node.material !== signal)
        parts.push({ mesh: node, face, original: node.material, castShadow: node.castShadow })
    }
    for (const child of node.children) index(child, face)
  }
  index(model)
  if (!parts.length && !signal) return
  const cos = Math.cos(yaw), sin = Math.sin(yaw)
  const near = new Map<Material, Material>(), active = new Map<Material, Material>()
  function faded(original: Material, full: boolean) {
    if (original === signal) return original
    const cache = full ? active : near
    let material = cache.get(original)
    if (!material) {
      material = cloneMaterial(original)
      material.opacity *= full ? 0.2 : 0.34
      material.transparent = true
      // Sort by each primitive's actual depth; translucent skins never fill the depth buffer.
      material.depthWrite = false
      material.forceSinglePass = true
      cache.set(original, material)
    }
    return material
  }
  let previous = 0
  return {
    signal,
    update(mode: HousingCutaway, focused: boolean, towardCamera: Vector3) {
      let mask = 0
      if (mode === 'always' || (mode === 'working' && focused)) mask = allFaces
      else if (mode === 'working') {
        const x = cos * towardCamera.x - sin * towardCamera.z
        const z = sin * towardCamera.x + cos * towardCamera.z
        // Keep edge-on faces at their authored opacity at cardinal yaw angles with roundoff.
        if (z > 0.001) mask |= faceBits.front
        if (z < -0.001) mask |= faceBits.back
        if (x > 0.001) mask |= faceBits.right
        if (x < -0.001) mask |= faceBits.left
        if (towardCamera.y > 0.001) mask |= faceBits.roof
      }
      if (previous === mask) return false
      previous = mask
      for (const { mesh, face, original, castShadow } of parts) {
        const full = mask === allFaces
        if (full || (mask & face)) {
          mesh.material = Array.isArray(original)
            ? original.map((material) => faded(material, full))
            : faded(original, full)
          mesh.castShadow = false
        } else {
          mesh.material = original
          mesh.castShadow = castShadow
        }
      }
      return true
    },
    dispose() {
      for (const cache of [near, active]) for (const material of cache.values()) material.dispose()
      signal?.dispose()
    },
  }
}
