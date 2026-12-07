import * as THREE from 'three';
import { Asset, box, material } from './models';
import { at, indicator } from './office-props';
import type { CharacterSpec, Manifest, Position } from './types';

export type PassagePhase = 'office' | 'approach' | 'outer-in' | 'shower' | 'inner-in' | 'data' |
  'exit-approach' | 'inner-out' | 'outer-out';

const nextPhase: Partial<Record<PassagePhase, PassagePhase>> = {
  approach: 'outer-in', 'outer-in': 'shower', shower: 'inner-in', 'inner-in': 'data',
  'exit-approach': 'inner-out', 'inner-out': 'outer-out', 'outer-out': 'office',
};
const duration: Partial<Record<PassagePhase, number>> = {
  approach: 1.04, 'outer-in': 0.55, shower: 2.0, 'inner-in': 0.71,
  'exit-approach': 0.28, 'inner-out': 0.40, 'outer-out': 0.40,
};
export const phaseLabel: Record<PassagePhase, string> = {
  office: '대기', approach: '입실 준비', 'outer-in': '외부 문 열림', shower: '에어샤워 작동',
  'inner-in': '내부 문 열림', data: '입실 완료', 'exit-approach': '퇴실 중',
  'inner-out': '내부 문 열림', 'outer-out': '외부 문 열림',
};

function door(parent: THREE.Group, z: number) {
  const panel = at(parent, [0, 0, z]);
  box(panel, '#63898b', [1.3, 1.6, 0.09], [0, 0.86, 0]);
  box(panel, '#9fc9bf', [0.82, 0.83, 0.03], [0, 1.08, 0.052]);
  return panel;
}

export class Airlock {
  readonly root: THREE.Group;
  private doors: { object: THREE.Object3D; rest: number; travel: number }[] = [];
  private rinse: THREE.Points;
  private jets: THREE.Mesh[];
  private lamp: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private light: THREE.PointLight;
  private doorProgress = [0, 0];

  constructor(scene: THREE.Scene, spec: NonNullable<Manifest['airlock']>) {
    this.root = at(scene, spec.position);
    box(this.root, '#4f7478', [3.34, 0.12, 2.03], [0, 0.02, 0]);
    box(this.root, '#bed9d0', [3.22, 0.05, 1.9], [0, 0.09, 0]);

    const fallback = new THREE.Group();
    box(fallback, '#94b7b3', [1.99, 1.90, 0.12], [0, 1.00, -0.98]);
    box(fallback, '#8ba8a7', [0.12, 1.90, 2.25], [-0.95, 1.00, 0]);
    this.bindDoors([door(fallback, 1.0), door(fallback, -1.0)], 0.75);
    const asset = new Asset(spec, fallback, (model) => {
      const outer = model.getObjectByName('door_front');
      const inner = model.getObjectByName('door_back');
      if (outer && inner) this.bindDoors([outer, inner], 0.93);
      // Open the camera-facing roof and wall to keep a suited analyst visible.
      for (const name of ['ceiling', 'wall_right']) {
        const panel = model.getObjectByName(name);
        if (panel) panel.visible = false;
      }
    });
    asset.object.rotation.y = -Math.PI / 2;
    asset.object.scale.setScalar(1.28);
    this.root.add(asset.object);

    this.lamp = indicator(this.root, '#5c9c92', 1.69, 0.91);
    this.lamp.position.y = 0.121;
    this.light = new THREE.PointLight('#f4c542', 0, 5, 1.1);
    this.light.position.set(0, 1.85, 0);
    this.root.add(this.light);

    const positions = new THREE.BufferAttribute(new Float32Array(272 * 3), 3);
    const geometry = new THREE.BufferGeometry().setAttribute('position', positions);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 3);
    this.rinse = new THREE.Points(geometry, new THREE.PointsMaterial({
      color: '#99ffff', size: 0.09, transparent: true, opacity: 0.88, sizeAttenuation: true,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.root.add(this.rinse);
    const jetMaterial = new THREE.MeshBasicMaterial({
      color: '#8efbff', transparent: true, opacity: 0.56, depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.jets = Array.from({ length: 12 }, (_, index) => {
      const jet = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.025, 1.25, 6), jetMaterial);
      const side = index < 6 ? -1 : 1;
      jet.position.set((index % 3 - 1) * 0.42, 0.55 + (index % 6 >= 3 ? 0.83 : 0), side * 0.48);
      jet.rotation.x = Math.PI / 2 + side * 0.20;
      this.root.add(jet);
      return jet;
    });
  }

  private bindDoors(doors: THREE.Object3D[], travel: number) {
    this.doors = doors.map((object, index) => ({ object, rest: object.position.x, travel: index ? -travel : travel }));
    this.setDoors(this.doorProgress[0], this.doorProgress[1]);
  }

  private setDoors(outer: number, inner: number) {
    this.doorProgress = [outer, inner];
    this.doors.forEach(({ object, rest, travel }, index) => {
      object.position.x = rest + this.doorProgress[index] * travel;
    });
  }

  update(phase: PassagePhase, progress: number, time: number, reduced: boolean) {
    const spray = phase === 'shower';
    const open = reduced ? 1 : Math.min(1, progress * 6, (1 - progress) * 7);
    this.setDoors(phase.startsWith('outer') ? open : 0, phase.startsWith('inner') ? open : 0);
    this.light.intensity = spray ? 3.5 : 0;
    this.lamp.material.color.set(spray ? '#f4c542' : phase === 'office' ? '#b19c5d' : '#d7ad40');
    this.rinse.visible = spray && !reduced;
    for (const jet of this.jets) jet.visible = this.rinse.visible;
    if (!this.rinse.visible) return;
    const particles = this.rinse.geometry.getAttribute('position');
    for (let index = 0; index < particles.count; index++) {
      const f = (time * (0.00083 + (index % 7) * 0.00005) + index * 0.6731) % 1;
      const side = index % 2 ? 1 : -1;
      const x = Math.sin(index * 12.137) * (0.76 + f * 0.29);
      const y = 0.28 + ((index * 0.31637) % 1) * 1.7 + 0.22 * f;
      particles.setXYZ(index, x, y, side * (1.02 - f * 1.89));
    }
    particles.needsUpdate = true;
  }
}

export class AnalystPassage {
  phase: PassagePhase = 'office';
  readonly root: THREE.Group;
  private target: THREE.Vector3;
  private terminal: THREE.Vector3;
  private aisle: THREE.Vector3[];
  private path: THREE.Vector3[];
  private facing?: number;
  private route?: THREE.CurvePath<THREE.Vector3>;
  private from: THREE.Vector3;
  private to: THREE.Vector3;
  private elapsed = 0;
  private gown = false;
  private color = '#48817d';
  private profile?: THREE.Object3D;
  private avatar: Asset;
  private ring: ReturnType<typeof indicator>;

  constructor(parent: THREE.Scene, spec: CharacterSpec, private airlock: Airlock, path: Position[]) {
    this.root = at(parent, [-3.0, 0, -1.9]);
    this.root.userData.mobilePart = true;
    this.target = this.root.position.clone();
    this.from = this.root.position.clone();
    this.to = this.root.position.clone();
    this.path = this.aisle = path.map(point => new THREE.Vector3(...point));
    this.terminal = this.aisle.at(-1)!;
    const fallback = new THREE.Group();
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.55, 5, 12), material('#477176'));
    torso.name = 'Body';
    torso.position.y = 0.72;
    fallback.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.235, 16, 12), material('#d6ad8a'));
    head.name = 'Head';
    head.position.y = 1.26;
    fallback.add(head);
    const visor = box(fallback, '#78abaa', [0.25, 0.13, 0.08], [0, 1.26, 0.19]);
    visor.name = 'Mask';
    for (const x of [-0.14, 0.14]) box(fallback, '#2c4250', [0.17, 0.17, 0.29], [x, 0.14, 0.046]);
    this.avatar = new Asset(spec, fallback, (model) => this.bind(model));
    this.bind(fallback);
    this.avatar.object.scale.setScalar(spec.scale ?? 1.15);
    this.root.add(this.avatar.object);
    this.ring = indicator(this.root, '#238e85', 0.53, 0.48);
  }

  private bind(model: THREE.Object3D) {
    this.profile = model;
    model.traverse((node) => {
      if (node instanceof THREE.Mesh && node.material instanceof THREE.MeshStandardMaterial) {
        node.material = node.material.clone();
      }
    });
    this.paint();
  }

  private paint() {
    this.profile?.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !(node.material instanceof THREE.MeshStandardMaterial)) return;
      const piece = node.name.toLowerCase();
      const mask = piece.includes('mask');
      const face = piece.includes('head');
      node.visible = !mask || this.gown;
      node.material.color.set(this.gown ? (mask ? '#8cdddd' : '#f6fffd') :
        face ? '#cfaa89' : this.color);
    });
    if (this.ring) this.ring.material.color.set(this.gown ? '#f4c542' : this.color);
  }

  place(target: THREE.Vector3, inside: boolean, color: string, spot?: Position, yaw?: number) {
    const end = this.path.at(-1)!;
    this.terminal = spot ? new THREE.Vector3(...spot) : end;
    this.aisle = this.terminal.equals(end) ? this.path : [...this.path, this.terminal];
    this.facing = yaw === undefined ? undefined : Math.PI + yaw;
    this.color = color;
    this.target.copy(target);
    this.root.position.copy(inside ? this.terminal : this.target);
    this.phase = inside ? 'data' : 'office';
    if (inside) this.avatar.object.rotation.y = this.facing ?? Math.PI;
    this.elapsed = 0;
    this.gown = inside;
    this.paint();
  }

  update(target: THREE.Vector3, inside: boolean, fast: boolean, time: number, dt: number, reduced: boolean, working: boolean) {
    this.target.copy(target);
    this.elapsed += dt;
    if (inside && this.phase === 'office') this.begin('approach');
    if (!inside && this.phase === 'data') this.begin('exit-approach');
    if (!inside && ['approach', 'outer-in', 'shower'].includes(this.phase)) this.begin('outer-out');

    const length = duration[this.phase];
    const passageDuration = length === undefined ? 1 :
      reduced ? 0.095 : fast ? Math.max(0.15, length * 0.34) : length;
    const progress = length !== undefined ? Math.min(1, this.elapsed / passageDuration) : 1;
    let moving = false;
    if (length !== undefined) {
      moving = this.phase !== 'shower';
      const fraction = reduced ? 1 : THREE.MathUtils.smoothstep(progress, 0, 1);
      if (this.route) this.walkToward(this.route.getPoint(fraction), this.root.position, 1);
      else if (moving) this.walkToward(this.to, this.from, fraction);
    } else {
      const destination = this.phase === 'data' ? this.terminal : this.target;
      moving = this.root.position.distanceTo(destination) > 0.055;
      if (moving) this.walkToward(destination, this.root.position, reduced ? 1 : Math.min(1, dt * 5.5));
      else if (this.phase === 'data' && this.facing !== undefined) this.avatar.object.rotation.y = this.facing;
    }

    const setGown = this.phase !== 'office' && this.phase !== 'approach' &&
      this.phase !== 'outer-out' || (this.phase === 'outer-out' && progress < 0.84);
    if (setGown !== this.gown) {
      this.gown = setGown;
      this.paint();
    }
    this.avatar.setState(reduced ? 'idle' : moving ? 'walk' : working ? 'work' : 'idle');
    this.avatar.tick(reduced ? 0 : dt);
    this.airlock.update(this.phase, progress, time, reduced);
    if (length !== undefined && progress >= 1) this.begin(nextPhase[this.phase]!);
  }

  private begin(phase: PassagePhase) {
    this.phase = phase;
    this.elapsed = 0;
    this.from.copy(this.root.position);
    const center = this.airlock.root.position;
    this.route = undefined;
    this.to.copy(center);
    switch (phase) {
      case 'approach': this.to.x -= 1.8; break;
      case 'outer-out': this.to.copy(this.target); break;
      case 'inner-in':
      case 'exit-approach': {
        const points = phase === 'inner-in' ? this.aisle : this.aisle.slice(0, -1).reverse();
        if (!points.length) break;
        this.route = new THREE.CurvePath<THREE.Vector3>();
        let previous = this.from;
        for (const point of points) {
          this.route.add(new THREE.LineCurve3(previous, point));
          previous = point;
        }
        break;
      }
    }
  }

  private walkToward(target: THREE.Vector3, origin: THREE.Vector3, progress: number) {
    const model = this.avatar.object;
    if (this.root.position.distanceToSquared(target) > 1e-8) {
      model.rotation.y = Math.atan2(target.x - this.root.position.x, target.z - this.root.position.z);
    }
    this.root.position.lerpVectors(origin, target, progress);
  }
}
