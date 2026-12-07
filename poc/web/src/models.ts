import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { AssetSpec, CharacterSpec } from './types';

const dark = '#354e63';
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
