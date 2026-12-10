import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseProject, ProjectRegistry } from '../../dist/projects/registry.js'

test('saved folders restore management and private credentials, while ordinary attachments cannot request a spawn', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'office-registry-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const project = join(tmp, '연구실')
  await mkdir(project)
  const entry = parseProject({ url: 'http://127.0.0.1:9088', project, managed: true })
  assert.equal(entry.name, '연구실')
  assert.equal(entry.managed, undefined)
  const registry = new ProjectRegistry(tmp)
  registry.add({ ...entry, managed: true, password: 'private-test-value' })
  const [saved] = new ProjectRegistry(tmp).list()
  assert.equal(saved.managed, true)
  assert.equal(saved.project, project)
  assert.equal(saved.password, 'private-test-value')
  if (process.platform !== 'win32')
    assert.equal((await stat(join(tmp, '.agent-office/projects.json'))).mode & 0o777, 0o600)
  assert.equal(parseProject({ url: 'https://example.test' }).name, 'example.test')
  const longName = 'a'.repeat(127)
  const namedByFolder = parseProject({ url: 'http://127.0.0.1:9088', project: join(tmp, longName) })
  registry.add(namedByFolder)
  assert.equal(new ProjectRegistry(tmp).list()[1].name, longName)
})
