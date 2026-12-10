import * as THREE from 'three';
import { loadModel } from './gltf.ts';
import { avatarColorSlots, avatarPartPaths, type AvatarLook, type AvatarColors, type AvatarSuit } from './avatar.ts';

// Geometry and source GLTFs are cached globally. Each performer owns only its
// rig, colored materials and lightweight mesh instances.
export class AvatarAssembly {
  readonly model = new THREE.Group();
  look?: AvatarLook;
  private skeleton?: THREE.Skeleton;
  private parts = new Map<string, THREE.Group>();
  private slots = new Map<keyof AvatarColors | 'shell', THREE.MeshStandardMaterial>();
  private fitted = new THREE.Group();
  private revision = 0;
  private directory: string;

  constructor(directory: string) {
    this.directory = directory;
    this.model.add(this.fitted);
  }

  private bindRig(scene: THREE.Object3D) {
    let template: THREE.Skeleton | undefined;
    scene.traverse(node => {
      if (node instanceof THREE.SkinnedMesh) template ??= node.skeleton;
    });
    if (!template) throw new Error('아바타 본체에 스켈레톤이 없습니다.');
    const rig = scene.clone(true);
    const meshes: THREE.Object3D[] = [];
    rig.traverse(node => { if (node instanceof THREE.Mesh) meshes.push(node); });
    for (const mesh of meshes) mesh.removeFromParent();
    const bones = template.bones.map(bone => rig.getObjectByName(bone.name) as THREE.Bone);
    this.skeleton = new THREE.Skeleton(bones, template.boneInverses);
    this.model.add(rig);
  }

  private material(source: THREE.Material) {
    const slot = source.name === 'shell' ? 'shell' : avatarColorSlots.find(name => name === source.name);
    if (!slot || !(source instanceof THREE.MeshStandardMaterial)) return source;
    let material = this.slots.get(slot);
    if (!material) {
      material = source.clone();
      this.slots.set(slot, material);
    }
    return material;
  }

  private fit(scene: THREE.Object3D, path: string) {
    const group = new THREE.Group();
    group.name = path;
    scene.updateWorldMatrix(true, true);
    scene.traverse(source => {
      if (!(source instanceof THREE.SkinnedMesh)) return;
      const mesh = source.clone(false);
      source.matrixWorld.decompose(mesh.position, mesh.quaternion, mesh.scale);
      mesh.material = Array.isArray(source.material) ? source.material.map(mat => this.material(mat)) : this.material(source.material);
      mesh.bind(this.skeleton!, source.bindMatrix);
      group.add(mesh);
    });
    return group;
  }

  prepare(paths: string[]) {
    const revision = this.revision;
    const missing = paths.filter(path => !this.parts.has(path));
    if (!missing.length) return;
    return Promise.all(missing.map(path => loadModel(this.directory + path + '.glb'))).then(sources => {
      if (revision !== this.revision) return;
      if (!this.skeleton) this.bindRig(sources[0].scene);
      missing.forEach((path, index) => this.parts.set(path, this.fit(sources[index].scene, path)));
    });
  }

  update(look: AvatarLook, suited: boolean, uniform: AvatarSuit) {
    const revision = ++this.revision;
    const paths = avatarPartPaths(look, suited, uniform.overlay);
    const fit = () => {
      if (revision !== this.revision) return false;
      const retained = new Set([...paths, ...avatarPartPaths(look, !suited, uniform.overlay)]);
      for (const [path, group] of this.parts) {
        if (!retained.has(path)) {
          group.removeFromParent();
          this.parts.delete(path);
        }
      }
      for (const [slot, material] of this.slots) material.color.set(slot === 'shell' ? uniform.shell : look.colors[slot]);
      this.model.scale.x = look.body === 'slim' ? .94 : look.body === 'broad' ? 1.08 : 1;
      this.look = look;
      this.fitted.clear();
      for (const path of paths) this.fitted.add(this.parts.get(path)!);
      return true;
    };
    const loading = this.prepare(paths);
    return loading ? loading.then(fit) : fit();
  }

  dispose() {
    this.revision++;
    this.skeleton?.dispose();
    for (const material of this.slots.values()) material.dispose();
  }
}
