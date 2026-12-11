// Package the seasonal mesh sources and their rendered miniature portraits.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { dedup, meshopt, prune, weld } from '@gltf-transform/functions'
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer'

const raw = process.argv[2]
assert(raw, 'Pass the raw office-seasons.py export directory')
const repo = fileURLToPath(new URL('../../', import.meta.url))
const directory = 'assets/runtime/seasons'
const out = join(repo, directory)
await mkdir(out, { recursive: true })
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready])
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder,
  'meshopt.decoder': MeshoptDecoder,
})
const files = {}
const originals = {}
const sourceDirectory = 'assets/sources/seasons'
await mkdir(join(repo, sourceDirectory), { recursive: true })
for (const file of (await readdir(raw)).sort()) {
  let bytes
  if (file.endsWith('.glb')) {
    const doc = await io.read(join(raw, file))
    await doc.transform(weld(), dedup(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }))
    bytes = await io.writeBinary(doc)
    assert(bytes.length < 150000, file)
    assert(
      doc
        .getRoot()
        .listMeshes()
        .every((mesh) => mesh.listPrimitives().every((p) => p.getAttribute('COLOR_0'))),
    )
  } else if (file.endsWith('.blend')) {
    bytes = await readFile(join(raw, file))
    await writeFile(join(repo, sourceDirectory, file), bytes)
    originals[file] = createHash('sha256').update(bytes).digest('hex')
    continue
  } else if (file.endsWith('.webp')) bytes = await readFile(join(raw, file))
  else continue
  await writeFile(join(out, file), bytes)
  files[file] = createHash('sha256').update(bytes).digest('hex')
}
const manifest = join(repo, 'assets/tools/sources.json')
const sources = JSON.parse(await readFile(manifest))
sources.seasons = {
  title: '계절 장식과 사내 마스코트',
  author: 'Agent Office',
  credit: 'Agent Office original, our own work',
  generator: 'assets/tools/office-seasons.py',
  repositoryDirectory: directory,
  files,
}
assert.deepEqual(Object.keys(originals), ['query-launcher.blend', 'wren.blend'])
sources.mascotOriginals = {
  title: '마스코트 Blender 원본',
  author: 'Agent Office',
  credit: 'Agent Office original, our own work',
  repositoryDirectory: sourceDirectory,
  files: originals,
}
await writeFile(manifest, JSON.stringify(sources, null, 2) + '\n')
