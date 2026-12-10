import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProjectFiles, editJson } from '../dist/files.js'

test('project edits retain JSONC comments and create a private backup of the original revision', async (t) => {
  const path = await fs.mkdtemp(join(tmpdir(), 'office-files-'))
  t.after(() => fs.rm(path, { recursive: true, force: true }))
  const original = '{\n  // selected by operator\n  "model": "a",\n}\n'
  await fs.writeFile(join(path, 'opencode.jsonc'), original)
  const files = new ProjectFiles(path)
  const file = 'opencode.jsonc'
  const before = await files.read(file)
  const updated = editJson(before.text, ['model'], 'b')
  assert.equal(updated, original.replace('"a"', '"b"'))
  await files.write(file, before.etag, updated)
  assert.throws(() => files.write(file, before.etag, original), { status: 412 })
  const backups = join(path, '.agent-office/backups')
  const [backup] = (await fs.readdir(backups)).filter((name) => name.endsWith('.bak'))
  assert.equal(await fs.readFile(join(backups, '.gitignore'), 'utf8'), '*\n')
  assert.equal(await fs.readFile(join(path, '.agent-office/backups', backup), 'utf8'), original)
  if (process.platform !== 'win32')
    assert.equal((await fs.stat(join(path, '.agent-office/backups', backup))).mode & 0o777, 0o600)
})

test('rejects aliased agent directories and traversal, and exactly one CAS writer wins', async (t) => {
  const path = await fs.mkdtemp(join(tmpdir(), 'office-files-'))
  t.after(() => fs.rm(path, { recursive: true, force: true }))
  const files = new ProjectFiles(path)
  await fs.symlink(path, join(path, '.opencode'), 'junction')
  assert.throws(() => files.read('.opencode/agents/proof.md'))
  assert.throws(() => files.read('.opencode/agents/../../secret.md'))
  const file = '.agent-office/office.json'
  const { etag } = await files.read(file)
  const results = await Promise.allSettled(['a', 'b'].map(async (x) => files.write(file, etag, x)))
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
})
