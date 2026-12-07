import * as THREE from 'three';
import type { MotionSpec } from './types';

function restPose(object: THREE.Object3D) {
  return { object, position: object.position.clone(), rotation: object.rotation.clone() };
}

export class StationMotion {
  private primitive: THREE.Mesh;
  private targets: ReturnType<typeof restPose>[];
  private phase = 0;
  private wasActive = false;

  constructor(parent: THREE.Object3D, private spec: MotionSpec) {
    const { position = [0, 1.1, 0.86], size = [0.54, 0.12, 0.20], color = '#49b6a6' } =
      spec.primitive ?? {};
    this.primitive = new THREE.Mesh(
      new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial({ color }),
    );
    this.primitive.position.set(...position);
    this.primitive.visible = false;
    parent.add(this.primitive);
    this.targets = [restPose(this.primitive)];
  }

  bind(model: THREE.Object3D) {
    const { node } = this.spec;
    if (!node) return;
    const names = typeof node === 'string' ? [node] : node;
    const targets: ReturnType<typeof restPose>[] = [];
    for (const name of names) {
      const sanitized = THREE.PropertyBinding.sanitizeNodeName(name);
      let match: THREE.Object3D | undefined;
      model.traverse((object) => {
        if (!match && (object.userData.name === name || object.name === sanitized)) match = object;
      });
      if (match) targets.push(restPose(match));
    }
    if (targets.length) {
      this.primitive.visible = false;
      this.targets = targets;
    }
  }

  tick(dt: number, active: boolean) {
    if (!active && !this.wasActive) return;
    this.wasActive = active;
    const { type, axis = type === 'rotate' ? 'y' : 'x', amp = 0.25, speed = 1.5 } = this.spec;
    this.primitive.visible = this.targets[0].object === this.primitive && active;
    this.phase = active ? (this.phase + dt * speed * 2 * Math.PI) % (4 * Math.PI) : 0;
    const phase = type === 'step' ? Math.floor(this.phase / (Math.PI / 2)) * (Math.PI / 2) : this.phase;
    const offset = (type === 'slide' ? (1 - Math.cos(phase)) / 2 : Math.sin(phase)) * amp;
    for (let i = 0; i < this.targets.length; i++) {
      const { object, position, rotation } = this.targets[i];
      if (type === 'rotate') {
        const direction = axis === 'xy' ? 'y' : axis;
        object.rotation[direction] = rotation[direction] + offset;
      } else if (axis === 'xy') {
        object.position.x = position.x + offset;
        object.position.y = position.y + Math.sin(phase / 2) * amp * 0.6;
      } else {
        object.position[axis] = position[axis] + offset;
      }
    }
  }
}
