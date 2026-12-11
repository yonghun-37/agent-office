import * as T from 'three'
import { themeAnchors, type deriveNavigation, type DecorAnchor, type Office, type OfficeTheme } from '@agent-office/world/scene'
import { loadModel } from './gltf.js'

export function seasonalDecor(scene: T.Scene, office: Office, theme: OfficeTheme, invalidate: () => void,
  navigation?: ReturnType<typeof deriveNavigation>) {
  const root = new T.Group(),
    night = new T.Group()
  root.name = 'Office seasonal decor'
  night.name = 'Window lights'
  night.visible = false
  root.add(night)
  scene.add(root)
  let disposed = false
  let lampPower = 0, clock = 0
  const bulbs: T.MeshStandardMaterial[] = []
  function attachBulbs(mesh: T.Mesh) {
    if (!(mesh.material instanceof T.MeshStandardMaterial) || mesh.material.name !== 'Warm bulbs') return
    const material = mesh.material.clone()
    material.emissiveIntensity = .2 + 1.8 * lampPower
    bulbs.push(material)
    mesh.material = material
  }
  const flames: { mesh: T.Mesh, material: T.MeshStandardMaterial, intensity: number, stretch: number }[] = []

  function attachPlume(mesh: T.Mesh) {
    const source = mesh.material
    const stretch = mesh.morphTargetDictionary?.PlumeStretch
    if (!(source instanceof T.MeshStandardMaterial) || !source.name.startsWith('Exhaust ') ||
        source.emissive.getHex() === 0 || stretch === undefined) return
    const material = source.clone()
    mesh.material = material
    flames.push({ mesh, material, intensity: source.emissiveIntensity, stretch })
  }

  const batches = new Map<string, DecorAnchor[]>()
  for (const anchor of themeAnchors(office, theme, navigation)) {
    const batch = batches.get(anchor.asset) ?? []
    batch.push(anchor)
    batches.set(anchor.asset, batch)
  }
  for (const [asset, batch] of batches) {
    void loadModel('/assets/seasons/' + asset + '.glb')
      .then(({ scene: source }) => {
        if (disposed) return
        source.updateMatrixWorld(true)
        source.traverse((piece) => {
          if (!(piece instanceof T.Mesh)) return
          const mesh = new T.InstancedMesh(piece.geometry, piece.material, batch.length)
          mesh.name = asset
          if (piece.morphTargetInfluences) {
            mesh.morphTargetDictionary = piece.morphTargetDictionary
            mesh.morphTargetInfluences = [...piece.morphTargetInfluences]
            for (let i = 0; i < mesh.count; i++) mesh.setMorphAt(i, mesh)
            mesh.morphTexture!.needsUpdate = true
            attachPlume(mesh)
          }
          if (asset.endsWith('tree')) attachBulbs(mesh)
          const transform = new T.Object3D()
          batch.forEach((anchor, index) => {
            transform.position.set(...anchor.position)
            transform.rotation.y = T.MathUtils.degToRad(anchor.yaw)
            transform.scale.set(...anchor.scale)
            transform.updateMatrix()
            mesh.setMatrixAt(index, transform.matrix.multiply(piece.matrixWorld))
          })
          mesh.castShadow = mesh.receiveShadow = true
          const parent = asset === 'string-lights' ? night : root
          parent.add(mesh)
        })
        invalidate()
      })
      .catch(console.warn)
  }
  return {
    attachPlume,
    attachBulbs,
    update(dt: number, reduced: boolean) {
      if (!flames.length || reduced) return
      clock += dt
      const pulse = .5 + .32 * Math.sin(clock * 5) + .18 * Math.sin(clock * 11)
      for (const { mesh, material, intensity, stretch } of flames) {
        material.emissiveIntensity = intensity * (.9 + .2 * pulse)
        mesh.morphTargetInfluences![stretch] = pulse
        if (mesh instanceof T.InstancedMesh) {
          for (let i = 0; i < mesh.count; i++) mesh.setMorphAt(i, mesh)
          mesh.morphTexture!.needsUpdate = true
        }
      }
    },
    setLampPower(power: number) {
      lampPower = power
      for (const material of bulbs) material.emissiveIntensity = .2 + 1.8 * power
      night.visible = power > 0.55
    },
    dispose() {
      disposed = true
      for (const material of bulbs) material.dispose()
      for (const { material } of flames) material.dispose()
      root.removeFromParent()
      root.traverse((node) => {
        if (node instanceof T.InstancedMesh) node.dispose()
      })
    },
  }
}
