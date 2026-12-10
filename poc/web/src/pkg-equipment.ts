import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { MapLabel, MapLabels } from './labels';
import { propPalette, propScale } from './props/catalog.ts';
import type { PkgEquipmentSpec } from './types';

export const pkgLabelFront = 2.95;

export class PkgEquipment {
  readonly mount = new THREE.Group();
  private mixer: THREE.AnimationMixer;
  private signals: THREE.MeshStandardMaterial[] = [];
  private label: MapLabel;
  private instrument: string;
  private busy?: boolean;
  private night = 0;

  constructor(record: PkgEquipmentSpec, source: Pick<GLTF, 'scene' | 'animations'>, labels: MapLabels) {
    const { prop } = record;
    const palette = propPalette(prop.params);
    const materials = new Map<THREE.Material, THREE.Material>();
    const paint = (material: THREE.Material) => {
      if (!(material instanceof THREE.MeshStandardMaterial)) return material;
      const cached = materials.get(material);
      if (cached) return cached;
      const color = (material.name === 'pkg-accent' ? prop.params?.accent : undefined)
        ?? palette.get('#' + material.color.getHexString());
      const signal = material.name === 'pkg-signal';
      if (!color && !signal) return material;
      const copy = material.clone();
      if (color) copy.color.set(color);
      if (signal) this.signals.push(copy);
      materials.set(material, copy);
      return copy;
    };

    const model = source.scene.clone(true);
    model.traverse(part => {
      if (!(part instanceof THREE.Mesh)) return;
      part.material = Array.isArray(part.material) ? part.material.map(paint) : paint(part.material);
      part.receiveShadow = true;
    });
    // The floor uses a baked shadow map. Only the fixed housing belongs in it.
    model.getObjectByName('Body')?.traverse(part => {
      if (part instanceof THREE.Mesh) part.castShadow = true;
    });
    const work = THREE.AnimationClip.findByName(source.animations, 'Work');
    if (!work || !this.signals.length) throw new Error(prop.type + ' requires Work animation and pkg-signal material');
    this.instrument = record.linked_instrument;
    this.mount.name = record.id;
    this.mount.position.set(...record.position);
    this.mount.rotation.y = record.yaw ?? 0;
    this.mount.scale.set(...propScale(prop.params?.scale));
    this.mount.add(model);
    this.label = labels.add(prop.params?.label ?? record.label, this.mount.localToWorld(new THREE.Vector3(0, .16, pkgLabelFront)));
    this.label.editKey = 'item:'+record.id;
    this.mixer = new THREE.AnimationMixer(model);
    this.mixer.clipAction(work).play();
    this.setBusy(false);
  }

  private setBusy(busy: boolean, night = 0) {
    if (this.busy === busy && this.night === night) return;
    this.night = night;
    this.busy = busy;
    this.label.minPixelsPerUnit = busy ? 0 : 10;
    for (const lamp of this.signals) {
      lamp.color.set(busy ? '#2F9E5F' : '#E0A21B');
      lamp.emissive.copy(lamp.color);
      lamp.emissiveIntensity = .55 + .5 * night;
    }
  }

  update(dt: number, active: ReadonlySet<string>, reduced: boolean, night = 0) {
    this.setBusy(active.has(this.mount.name) || active.has(this.instrument), night);
    if (this.busy && !reduced) this.mixer.update(dt);
  }
}
