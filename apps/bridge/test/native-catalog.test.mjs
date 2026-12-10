import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { OpenCodeError } from '@agent-office/opencode-adapter'
import { nativeCatalog } from '../dist/native-catalog.js'

const none = async () => []
test('remote catalog uses ordered server documents and live registries, including models with no source file', async () => {
  const project = 'C:\\work\\team'
  const global = 'C:\\Users\\staff\\.config\\opencode\\opencode.json'
  const local = project + '\\opencode.jsonc'
  const client = {
    config: async () => [
      {
        type: 'document',
        path: global,
        info: { providers: { office: { name: 'Office', models: { small: {} } } } },
      },
      {
        type: 'document',
        path: local,
        info: {
          providers: { office: { models: { fast: {} }, settings: { apiKey: 'SECRET' } } },
          model: 'office/fast',
          mcp: { servers: { plant: { type: 'remote', headers: { Authorization: 'SECRET' } } } },
        },
      },
    ],
    providers: async () => [{ id: 'office', name: 'Office' }, { id: 'builtin' }],
    models: async () => [{ providerID: 'builtin', id: 'basic' }],
    mcp: async () => [{ name: 'plant', status: { status: 'connected' } }],
  }
  const view = await nativeCatalog(client, project)
  const office = view.providers.find((p) => p.id === 'office')
  assert.equal(office.origin.path, local)
  assert.equal(office.models.find((m) => m.id === 'small').origin.path, global)
  assert.equal(office.models.find((m) => m.id === 'fast').origin.os, 'win32')
  assert.equal(view.providers.find((p) => p.id === 'builtin').models[0].origin.layer, 'runtime')
  assert.equal(view.mcp[0].origin.path, local)
  assert.equal(view.mcp[0].status, 'connected')
  assert.equal(view.defaultModel.id, 'office/fast')
  assert.doesNotMatch(JSON.stringify(view), /SECRET/)
})
test('a missing config API falls back only for a verified local project, while a successful empty API wins', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'r15-catalog-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'opencode.json'), '{"providers":{"disk":{"models":{"one":{}}}}}')
  const client = {
    config: async () => {
      throw new OpenCodeError(501, 'config')
    },
    providers: none,
    models: none,
    mcp: none,
  }
  const local = await nativeCatalog(client, root, root)
  assert.equal(local.readFrom, 'files')
  assert.equal(local.providers.find((p) => p.id === 'disk').origin.path, join(root, 'opencode.json'))
  const remote = await nativeCatalog(client, root)
  assert.ok(!remote.providers.some((p) => p.id === 'disk'))
  assert.equal((await nativeCatalog({ ...client, config: none }, root, root)).providers.length, 0)
  await assert.rejects(
    nativeCatalog(
      {
        ...client,
        config: async () => {
          throw new OpenCodeError(403, 'config')
        },
      },
      root,
      root,
    ),
    { status: 403 },
  )
})
