import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'

const models = new Map<string, Promise<GLTF>>()
let gltfTools: ReturnType<typeof loadGltfTools> | undefined

async function loadGltfTools() {
  const [{ GLTFLoader }, { MeshoptDecoder }, { clone }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
    import('three/addons/utils/SkeletonUtils.js'),
  ])
  return { loader: new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), clone }
}

export function getGltfTools() {
  return (gltfTools ??= loadGltfTools())
}

export function loadModel(path: string) {
  const url = new URL(path, document.baseURI)
  if (
    url.origin !== location.origin ||
    !url.pathname.startsWith('/assets/') ||
    !url.pathname.endsWith('.glb')
  )
    return Promise.reject(new Error('현장 자산 경로를 확인하세요.'))
  let pending = models.get(path)
  if (!pending) {
    pending = getGltfTools().then(({ loader }) => loader.loadAsync(path))
    models.set(path, pending)
    pending.catch(() => models.delete(path))
  }
  return pending
}
