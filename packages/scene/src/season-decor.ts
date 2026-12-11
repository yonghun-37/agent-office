import * as T from 'three'
import { themeAnchors, type DecorAnchor, type Office, type OfficeTheme } from '@agent-office/world/scene'
import { loadModel } from './gltf.js'

export function seasonalDecor(scene: T.Scene, office: Office, theme: OfficeTheme, invalidate: () => void) {
  const root = new T.Group(),
    night = new T.Group()
  root.name = 'Office seasonal decor'
  night.name = 'Window lights'
  night.visible = false
  root.add(night)
  scene.add(root)
  let disposed = false
  const batches = new Map<string, DecorAnchor[]>()
  for (const anchor of themeAnchors(office, theme)) {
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
    setLampPower(power: number) {
      night.visible = power > 0.55
    },
    dispose() {
      disposed = true
      root.removeFromParent()
      root.traverse((node) => {
        if (node instanceof T.InstancedMesh) node.dispose()
      })
    },
  }
}
