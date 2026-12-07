import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { AssetSpec, CharacterSpec } from './types';

export const metal = '#dfe9ee';
export const dark = '#354e63';
const glass = '#22475c';

export const material = (color: THREE.ColorRepresentation) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.75 });

export function box(
  parent: THREE.Object3D, color: THREE.ColorRepresentation,
  size: [number, number, number], at: [number, number, number],
) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material(color));
  mesh.position.set(...at);
  parent.add(mesh);
  return mesh;
}

function cylinder(
  parent: THREE.Object3D, color: string, radius: number, height: number,
  x: number, y: number, z: number,
) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 16), material(color));
  mesh.position.set(x, y, z);
  parent.add(mesh);
}

function tray(group: THREE.Group, x: number, y: number, z: number, color: string) {
  box(group, color, [0.81, 0.22, 0.68], [x, y, z]);
  box(group, metal, [0.65, 0.04, 0.57], [x, y + 0.13, z]);
  box(group, dark, [0.3, 0.055, 0.025], [x, y, z + 0.35]);
}

function screen(group: THREE.Group, x: number, y: number, z: number, width = 0.66) {
  box(group, dark, [width + 0.12, 0.42, 0.14], [x, y, z]);
  box(group, glass, [width, 0.31, 0.02], [x, y, z + 0.08]);
  box(group, '#84ddcd', [width * 0.55, 0.03, 0.02], [x - width * 0.1, y + 0.045, z + 0.1]);
  box(group, '#4c9bb7', [width * 0.32, 0.03, 0.02], [x - width * 0.215, y - 0.04, z + 0.1]);
}

export function stationPrimitive(kind: string, accent: string) {
  const group = new THREE.Group();
  if (kind === 'airlock') {
    box(group, metal, [1.7, 2.4, 0.32], [0, 1.2, 0]);
    box(group, glass, [1.2, 1.79, 0.04], [0, 1, 0.18]);
    return group;
  }
  if (kind === 'idle-bay') {
    box(group, dark, [1.45, 0.64, 0.54], [0, 0.32, 0]);
    screen(group, 0, 0.84, 0);
    return group;
  }
  if (kind === 'rack' || kind === 'crates') {
    for (const x of [-0.93, 0.93]) {
      box(group, dark, [0.09, 1.75, 0.12], [x, 0.875, -0.42]);
      box(group, dark, [0.09, 1.75, 0.12], [x, 0.875, 0.45]);
    }
    for (const y of [0.22, 0.84, 1.46]) {
      box(group, dark, [1.91, 0.1, 0.97], [0, y, 0]);
      if (kind === 'rack' || y < 1) tray(group, -0.43, y + 0.17, 0, accent);
      if (kind === 'crates' || y < 1) tray(group, 0.43, y + 0.17, 0, '#80afac');
    }
    return group;
  }

  box(group, dark, [2.02, 0.17, 1.48], [0, 0.085, 0]);
  if (kind === 'cabinets') {
    for (const [x, height] of [[-0.53, 1.88], [0.53, 1.52]]) {
      box(group, metal, [0.96, height, 1.25], [x, height / 2 + 0.17, 0]);
      box(group, accent, [0.83, height * 0.8, 0.03], [x, height * 0.51 + 0.17, 0.64]);
      screen(group, x, height * 0.75, 0.67, 0.51);
      for (const y of [0.39, 0.47, 0.55]) {
        box(group, dark, [0.39, 0.028, 0.026], [x, y, 0.67]);
      }
    }
  } else if (kind === 'tester') {
    box(group, metal, [1.85, 0.89, 1.32], [0, 0.61, 0]);
    box(group, accent, [1.95, 0.11, 1.4], [0, 1.09, 0]);
    box(group, dark, [1.4, 0.09, 0.48], [0, 1.19, 0.35]);
    for (const x of [-0.43, 0, 0.43]) {
      box(group, '#82b7a5', [0.25, 0.05, 0.22], [x, 1.26, 0.35]);
    }
    box(group, dark, [0.16, 0.45, 0.13], [0, 1.38, -0.43]);
    screen(group, 0, 1.72, -0.43, 1.35);
  } else {
    box(group, metal, [1.91, 0.58, 1.35], [0, 0.46, 0]);
    box(group, dark, [1.92, 0.09, 1.34], [0, 0.78, 0]);
    for (const x of [-0.82, 0.82]) {
      box(group, metal, [0.24, 0.94, 1.26], [x, 1.29, -0.04]);
    }
    box(group, glass, [1.4, 0.84, 0.09], [0, 1.24, -0.59]);
    box(group, accent, [1.94, 0.29, 1.32], [0, 1.85, -0.03]);
    if (kind === 'bonder' || kind === 'press') {
      cylinder(group, kind === 'bonder' ? '#d0a672' : dark, 0.28, 0.46, 0, 1.46, 0.12);
    } else {
      box(group, '#82bbc5', [1.3, 0.075, 0.07], [0, 1.65, 0.44]);
    }
    tray(group, 0, 0.94, 0.11, kind === 'bonder' ? '#b28a53' : accent);
    box(group, '#90c9ba', [0.27, 0.08, 0.03], [0.61, 1.84, 0.65]);
  }
  return group;
}

function capsule(hoodColor = '#f7f9f4') {
  const group = new THREE.Group();
  const suit = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.24, 0.53, 5, 12), material('#f7f9f4'),
  );
  suit.position.y = 0.74;
  group.add(suit);
  const hood = new THREE.Mesh(new THREE.SphereGeometry(0.235, 16, 12), material(hoodColor));
  hood.position.y = 1.25;
  group.add(hood);
  box(group, glass, [0.28, 0.115, 0.08], [0, 1.27, 0.185]);
  box(group, '#78c7bf', [0.17, 0.022, 0.012], [-0.025, 1.29, 0.23]);
  for (const x of [-0.14, 0.14]) box(group, dark, [0.16, 0.15, 0.29], [x, 0.12, 0.045]);
  return group;
}

export function characterAsset(spec: CharacterSpec, tintHood = false) {
  const tint = tintHood ? spec.tint : undefined;
  const asset = new Asset(spec, capsule(tint), tint ? (model) => {
    model.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || !object.name.endsWith('_Head') ||
          !(object.material instanceof THREE.MeshStandardMaterial)) return;
      object.material = object.material.clone();
      object.material.color.set(tint);
    });
  } : undefined);
  asset.object.scale.setScalar(spec.scale ?? 1.5);
  return asset;
}

export function teamCharacter(spec: CharacterSpec, color: string) {
  const asset = new Asset(spec, capsule(color), (model) => {
    model.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshStandardMaterial)) return;
      const part = object.name.toLowerCase();
      if (part.includes('mask')) object.visible = false;
      else {
        object.material = object.material.clone();
        object.material.color.set(part.includes('head') ? '#d5a589' :
          part.includes('boot') ? '#334a58' : color);
      }
    });
  });
  asset.object.scale.setScalar(spec.scale ?? 1.42);
  return asset;
}

const models = new Map<string, Promise<GLTF>>();
let gltfTools: ReturnType<typeof loadGltfTools> | undefined;

async function loadGltfTools() {
  const [{ GLTFLoader }, { MeshoptDecoder }, { clone }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
    import('three/addons/utils/SkeletonUtils.js'),
  ]);
  return { loader: new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), clone };
}

export class Asset {
  readonly object = new THREE.Group();
  private mixer?: THREE.AnimationMixer;
  private action?: THREE.AnimationAction;
  private clips = new Map<string, THREE.AnimationClip>();
  private state = '';

  constructor(
    private spec: AssetSpec,
    fallback: THREE.Object3D,
    onLoad?: (model: THREE.Object3D) => void,
  ) {
    this.object.add(fallback);
    const path = spec.asset;
    if (!path || !/\.glb(?:[?#].*)?$/i.test(path)) return;

    gltfTools ??= loadGltfTools();
    void gltfTools.then(async ({ loader, clone }) => {
      const pending = models.get(path) ?? loader.loadAsync(path);
      models.set(path, pending);
      const gltf = await pending;
      const model = clone(gltf.scene);
      this.object.remove(fallback);
      this.object.add(model);
      this.mixer = new THREE.AnimationMixer(model);
      this.clips = new Map(gltf.animations.map((clip) => [clip.name, clip]));
      onLoad?.(model);
      const initial = this.state;
      this.state = '';
      this.setState(initial);
    }).catch(() => {
      // Keep the primitive if the file is absent or unreadable.
    });
  }

  setState(state: string) {
    if (this.state === state) return;
    this.state = state;
    this.play(state);
  }

  private play(state: string) {
    this.action?.stop();
    const name = this.spec.anim?.[state] ?? (state === 'seated' || state === 'stand' ? this.spec.anim?.idle : undefined);
    const clip = name ? this.clips.get(name) : undefined;
    this.action = clip && this.mixer ? this.mixer.clipAction(clip) : undefined;
    if (this.action) {
      const once = ['failed', 'succeeded', 'cancelled', 'cheer', 'error', 'stand'].includes(state);
      this.action.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
      this.action.clampWhenFinished = once;
      this.action.setEffectiveTimeScale(state === 'stand' ? 1.35 : 1);
      this.action.reset().play();
    }
  }

  tick(dt: number) {
    this.mixer?.update(dt);
    if ((this.state === 'cheer' || this.state === 'error') && this.action?.loop === THREE.LoopOnce &&
        !this.action.isRunning()) {
      this.play('idle');
    }
  }
}
