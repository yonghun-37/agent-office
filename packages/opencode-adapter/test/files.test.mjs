import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProjectFiles, editJson, parseConfig } from '../dist/files.js'

test('patching JSONC preserves other fields, checks the old bytes and backs them up', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'office-files-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const original = '{\r\n  // leave this line\r\n  "model": "a",\r\n  "unknown": 7,\r\n}\r\n'
  writeFileSync(join(root, 'opencode.jsonc'), original)
  const files = new ProjectFiles(root)
  const before = files.read('opencode.jsonc')
  const updated = editJson(before.text, ['model'], 'b')
  const saved = files.write('opencode.jsonc', before.etag, updated)
  assert.equal(saved.text, original.replace('"a"', '"b"'))
  assert.equal(readFileSync(join(root, saved.backup), 'utf8'), original)
  assert.deepEqual(parseConfig(updated), { model: 'b', unknown: 7 })
  assert.throws(() => files.write('opencode.jsonc', before.etag, original), /conflict/i)
})

test('missing revision, nested agent files, and filesystem boundaries', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'office-files-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const files = new ProjectFiles(root)
  const path = '.opencode/agents/team/lead.md'
  files.write(path, files.read(path).etag, 'body')
  assert.deepEqual(files.agents(), [path])
  assert.throws(() => files.read('../opencode.json'))
  symlinkSync(join(root, 'opencode.json'), join(root, '.opencode/agents/bad.md'))
  assert.throws(() => files.read('.opencode/agents/bad.md'))
  mkdirSync(join(root, '.agent-office'), { recursive: true })
  symlinkSync(root, join(root, '.opencode/agents/out'), 'junction')
  assert.throws(() => files.write('.opencode/agents/out/evil.md', '"missing"', 'escaped'))
})

test('edits UTF-8 BOM JSONC with CRLF and preserves its original encoding marker', () => {
  const original = '\uFEFF{\r\n  "model": "a"\r\n}\r\n'
  assert.deepEqual(parseConfig(original), { model: 'a' })
  assert.equal(editJson(original, ['model'], 'b'), original.replace('"a"', '"b"'))
})
