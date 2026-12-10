import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';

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

export function getGltfTools() {
  return gltfTools ??= loadGltfTools();
}

export function loadModel(path: string) {
  let pending = models.get(path);
  if (!pending) {
    pending = getGltfTools().then(({ loader }) => loader.loadAsync(path));
    models.set(path, pending);
    pending.catch(() => models.delete(path));
  }
  return pending;
}
