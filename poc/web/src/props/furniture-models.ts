import * as THREE from 'three';
import { loadModel } from '../models.ts';
import { configureProp } from '../office-props.ts';
import { propScale } from './catalog.ts';
import type { FurnitureModelType, PropParams } from './catalog';

export class OfficeFurnitureModels {
  private lampShades: THREE.MeshStandardMaterial[] = [];
  private night = 0;
  private mixers: THREE.AnimationMixer[] = [];
  private onLoad: () => void;

  constructor(onLoad: () => void) {
    this.onLoad = onLoad;
  }

  async add(mount: THREE.Group, type: FurnitureModelType, params?: PropParams) {
    mount.scale.set(...propScale(params?.scale));
    const asset = await loadModel('/assets/furniture/' + type + '.glb');
    const model = asset.scene.clone(true);
    configureProp(model, { colors: params?.colors, accent: params?.accent });
    model.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = node.receiveShadow = true;
      if (type === 'floorLamp' && node.material instanceof THREE.MeshStandardMaterial &&
          ['Accent', '#EBEEE6'].includes(node.material.name)) {
        const shade = node.material.clone();
        shade.emissive.set('#ffbd66');
        shade.emissiveIntensity = this.night;
        this.lampShades.push(shade);
        node.material = shade;
      }
    });
    mount.add(model);
    if (asset.animations.length) {
      const mixer = new THREE.AnimationMixer(model);
      for (const clip of asset.animations) mixer.clipAction(clip).play();
      this.mixers.push(mixer);
    }
    this.onLoad();
  }

  update(dt: number, reduced: boolean, night = 0) {
    if (this.night !== night) {
      this.night = night;
      for (const shade of this.lampShades) shade.emissiveIntensity = night;
    }
    if (!reduced) for (const mixer of this.mixers) mixer.update(dt);
  }
}
