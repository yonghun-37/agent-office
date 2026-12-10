import * as THREE from 'three';
import type { MapLabel, MapLabels } from './labels';
import { loadModel } from './models';
import { at, configureProp } from './office-props';
import { lightHmiScreens } from './hmi-lighting';
import { PkgEquipment } from './pkg-equipment';
import { equipmentAsset, isInstrumentType, propScale } from './props/catalog';
import type { FabInstrument, PkgEquipmentSpec } from './types';

interface Cycle {
  id: string;
  label: MapLabel;
  mixer: THREE.AnimationMixer;
  carriage: THREE.MeshStandardMaterial;
  accent: THREE.Color;
}

export class FabInstruments {
  readonly ready: Promise<void>;
  private retired = false;
  private nightHmi = { value: 0 };
  private cycles: Cycle[] = [];
  private machines: PkgEquipment[] = [];
  private links: Map<string, string>;

  constructor(scene: THREE.Scene, records: readonly Omit<FabInstrument, 'spot'>[], labels: MapLabels,
    equipment: readonly PkgEquipmentSpec[] = []) {
    this.links = new Map(equipment.map(item => [item.id, item.linked_instrument]));
    const instruments = records.map(async ({ id, label, position, yaw, prop }, index) => {
      if (!isInstrumentType(prop.type)) return;
      const mount = at(scene, position);
      mount.rotation.y = yaw ?? 0;
      mount.scale.set(...propScale(prop.params?.scale));
      mount.userData.mobilePart = true;
      const nameplate = labels.add(prop.params?.label ?? label, mount.localToWorld(new THREE.Vector3(0, .16, 1.55)));
      nameplate.editKey = 'instrument:'+id;
      nameplate.minPixelsPerUnit = 10;
      const gltf = await loadModel('/assets/instruments/' + prop.type + '.glb');
      if (this.retired) return;
      const model = gltf.scene.clone(true);
      configureProp(model, { colors: prop.params?.colors });
      lightHmiScreens(model, this.nightHmi);
      mount.add(model);
      model.getObjectByName('Enclosure')?.traverse(part => {
        if (part instanceof THREE.Mesh) part.castShadow = part.receiveShadow = true;
      });
      const mixer = new THREE.AnimationMixer(model);
      mixer.clipAction(gltf.animations[0]).play();
      mixer.setTime(index * .46);
      // Each file has one fixed mesh and one animated carriage. Clone only the
      // carriage material so simultaneous placements can light up independently.
      const carriage = model.getObjectByName('Carriage');
      if (!carriage) throw new Error('Missing animated carriage in ' + prop.type);
      let movingMaterial: THREE.MeshStandardMaterial | undefined;
      carriage.traverse(part => {
        if (part instanceof THREE.Mesh && part.material instanceof THREE.MeshStandardMaterial) {
          movingMaterial = part.material.clone();
          part.material = movingMaterial;
        }
      });
      if (!movingMaterial) throw new Error('Missing carriage material in ' + prop.type);
      this.cycles.push({ id, label: nameplate, mixer, carriage: movingMaterial, accent: new THREE.Color(prop.params?.accent ?? '#72e9c5') });
    });
    const machines = equipment.map(async record => {
      const gltf = await loadModel(equipmentAsset(record.prop.type));
      if (this.retired) return;
      const machine = new PkgEquipment(record, gltf, labels);
      lightHmiScreens(machine.mount, this.nightHmi);
      scene.add(machine.mount);
      this.machines.push(machine);
    });
    this.ready = Promise.all([...instruments, ...machines]).then(() => undefined);
  }

  retire() { this.retired = true; }

  update(dt: number, active: ReadonlySet<string>, reduced: boolean, night = 0) {
    this.nightHmi.value = night;
    for (const machine of this.machines) machine.update(dt, active, reduced, night);
    const instruments = new Set(active);
    for (const id of active) {
      const linked = this.links.get(id);
      if (linked) instruments.add(linked);
    }
    for (const cycle of this.cycles) {
      const inUse = instruments.has(cycle.id);
      cycle.label.minPixelsPerUnit = inUse ? 0 : 10;
      cycle.carriage.emissive.copy(cycle.accent).multiplyScalar(inUse ? .32 + .16 * night : .025);
      if (!reduced) cycle.mixer.update(dt * (inUse ? 1.65 : .38));
    }
    return instruments;
  }
}
