import * as THREE from 'three'
import { loadModel } from '../models.js'
import { configureProp } from '../office-props.js'
import { propScale } from './catalog.js'
import type { FurnitureModelType, PropParams } from './catalog.js'

export class OfficeFurnitureModels {
  private mixers: THREE.AnimationMixer[] = []
  private onLoad: () => void

  constructor(
    onLoad: () => void,
    private lampShade: (material: THREE.MeshStandardMaterial) => THREE.MeshStandardMaterial = (material) =>
      material,
  ) {
    this.onLoad = onLoad
  }

  async add(mount: THREE.Group, type: FurnitureModelType, params?: PropParams) {
    mount.scale.set(...propScale(params?.scale))
    const asset = await loadModel('/assets/furniture/' + type + '.glb')
    const model = asset.scene.clone(true)
    configureProp(model, { colors: params?.colors, accent: params?.accent })
    model.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return
      node.castShadow = node.receiveShadow = true
      if (
        type === 'floorLamp' &&
        node.material instanceof THREE.MeshStandardMaterial &&
        node.material.name === 'Accent'
      )
        node.material = this.lampShade(node.material)
    })
    mount.add(model)
    if (asset.animations.length) {
      const mixer = new THREE.AnimationMixer(model)
      for (const clip of asset.animations) mixer.clipAction(clip).play()
      this.mixers.push(mixer)
    }
    this.onLoad()
  }

  update(dt: number, reduced: boolean) {
    if (!reduced) for (const mixer of this.mixers) mixer.update(dt)
  }
}
