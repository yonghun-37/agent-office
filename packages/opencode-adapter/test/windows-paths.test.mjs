import test from 'node:test'
import assert from 'node:assert/strict'
import { win32, posix, join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import {
  LocalDirectory,
  localLocation,
  tryLock,
  ProjectFiles,
  isWithin,
  isAbsoluteDirectory,
  sameDirectory,
} from '../dist/files.js'

test('Windows containment compares full components and volumes including UNC shares', () => {
  for (const [root, child] of [
    ['C:\\Team', 'c:/TEAM/sub'],
    ['\\\\server\\share\\Team', '\\\\SERVER\\SHARE\\Team\\sub'],
  ]) {
    assert.ok(isWithin(root, child, win32))
    assert.ok(!isWithin(root, root + 'Copy\\sub', win32))
    assert.ok(!isWithin(root, 'Q:\\other', win32))
    assert.ok(!isWithin(root, '\\\\server\\elsewhere\\sub', win32))
    assert.ok(sameDirectory(root, root.toUpperCase(), win32))
    assert.ok(isAbsoluteDirectory(root, win32))
  }
  for (const path of ['C:team', '\\team', '/team', '\\\\?\\C:\\team', '\\\\.\\device'])
    assert.ok(!isAbsoluteDirectory(path, win32), path)
  assert.ok(!sameDirectory('/Team', '/team', posix))
})

test('native agent paths round-trip in canonical form and reject traversal or device aliases', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'office-agent-path-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const files = new ProjectFiles(root)
  const path = '.opencode\\agents\\team\\lead.md'
  files.write(path, files.read(path).etag, '---\r\nmodel: a\r\n---\r\nbody\r\n')
  assert.deepEqual(files.agents(), ['.opencode/agents/team/lead.md'])
  assert.equal(files.read(files.agents()[0]).text, files.read(path).text)
  assert.throws(() => files.read('.opencode\\agents\\..\\lead.md'))
  if (process.platform === 'win32') {
    for (const path of ['.opencode/agents/CON.md', '.opencode/agents/team./lead.md'])
      assert.throws(() => files.read(path))
  }
})

test('portable storage detects a replaced directory and serializes concurrent project writers', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'office-portable-files-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const directory = LocalDirectory.open(root, undefined, false)
  const child = directory.child('target', true)
  const unlock = tryLock(child, root, 'write')
  assert.ok(unlock)
  try {
    assert.equal(tryLock(child, root, 'write'), null)
  } finally {
    unlock()
  }
  const next = tryLock(child, root, 'write')
  assert.ok(next)
  next()
  renameSync(join(root, 'target'), join(root, 'moved'))
  mkdirSync(join(root, 'target'))
  assert.throws(() => child.at('report.json'))
})

test('the global config override and OpenCode auth directory cannot become writable projects', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'office-protected-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [key, name] of [
    ['OPENCODE_CONFIG_DIR', 'config'],
    ['XDG_DATA_HOME', 'data'],
  ]) {
    const prior = process.env[key]
    process.env[key] = join(root, name)
    try {
      const dir = key === 'XDG_DATA_HOME' ? join(root, name, 'opencode') : join(root, name)
      mkdirSync(join(dir, 'child'), { recursive: true })
      assert.throws(() => new ProjectFiles(dir), /local project directory/)
      assert.throws(() => new ProjectFiles(join(dir, 'child')), /local project directory/)
    } finally {
      if (prior === undefined) delete process.env[key]
      else process.env[key] = prior
    }
  }
})

test('project writes list existing native sources in OpenCode precedence order', () => {
  const root = mkdtempSync(join(tmpdir(), 'office-config-order-'))
  try {
    const paths = ['.opencode/opencode.jsonc', '.opencode/opencode.json', 'opencode.jsonc', 'opencode.json']
    const files = new ProjectFiles(root)
    for (const path of paths) files.write(path, '"missing"', '{}')
    assert.deepEqual(files.configs(), paths)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('macOS aliases canonicalize for local projects only', () => {
  assert.equal(localLocation('/var/folders/tmp/project', 'darwin'), '/private/var/folders/tmp/project')
  assert.equal(localLocation('/tmp/project', 'darwin'), '/private/tmp/project')
  assert.equal(localLocation('/var/tmp', 'linux'), '/var/tmp')
  assert.equal(localLocation('/variable', 'darwin'), '/variable')
})

test('local Windows temp paths use native long names while preserving descendants for link checks', () => {
  const temporary = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp'
  const expanded = 'C:\\Users\\Runner Admin\\AppData\\Local\\Temp'
  const other = temporary.replace('RUNNER~1', 'OTHERA~1')
  const inspect = Object.assign((input) => input, {
    native: (input) =>
      win32.relative(other, input) === '' ? expanded.replace('Runner Admin', 'Other Admin') : expanded,
  })
  const normalize = (name) => localLocation(name, 'win32', temporary, inspect)
  assert.equal(
    normalize('c:/users/runner~1/AppData/Local/TEMP/build/alias/doc.txt'),
    win32.join(expanded, 'build', 'alias', 'doc.txt'),
  )
  assert.equal(localLocation(temporary + '\\project', 'win32', expanded, inspect), expanded + '\\project')
  for (const outside of [
    temporary + 'Copy\\doc.txt',
    'D:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\doc.txt',
    other + '\\doc.txt',
  ]) {
    assert.equal(normalize(outside), outside)
  }
  // The link-walking realpath resolves a junction, whereas a DOS short name keeps its spelling.
  const junction = Object.assign(() => expanded, { native: () => expanded })
  assert.equal(localLocation(temporary, 'win32', temporary, junction), temporary)
  for (const other of ['D:\\Other\\Temp', expanded.replace('Local', 'LocalCopy')]) {
    const redirected = Object.assign(() => temporary, { native: () => other })
    assert.equal(localLocation(temporary, 'win32', temporary, redirected), temporary)
  }
})
