import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import {
  browseFolders,
  createStarter,
  requireLocalAdmin,
  validateFolder,
} from '../../dist/projects/folders.js'

function fixture(t) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'office-folder-')))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  return folder
}

test('browsing starts at home, offers recent paths, and returns only directories with project markers', (t) => {
  const base = fixture(t)
  for (const name of ['a', 'b', 'c', 'd', '.private']) mkdirSync(join(base, name))
  writeFileSync(join(base, 'a/opencode.jsonc'), '{}')
  mkdirSync(join(base, 'b/.opencode'))
  writeFileSync(join(base, 'c/.git'), 'gitdir: worktrees/example')
  writeFileSync(join(base, 'file'), 'not a directory')
  const result = browseFolders(base, [join(base, 'a'), join(base, 'a')])
  assert.equal(result.path, base)
  assert.equal(result.parent, dirname(base))
  assert.equal(result.configured, false)
  assert.deepEqual(result.recent, [join(base, 'a')])
  assert.deepEqual(
    result.directories.map(({ name, path, configured, git }) => {
      assert.equal(path, join(base, name))
      return [name, configured, git]
    }),
    [
      ['a', true, false],
      ['b', true, false],
      ['c', false, true],
      ['d', false, false],
    ],
  )
  assert.equal(browseFolders(undefined, []).path, realpathSync(homedir()))
})

test('manual project paths must be existing native directories, with symbolic links rejected', (t) => {
  const base = fixture(t)
  writeFileSync(join(base, 'file'), '')
  for (const path of [null, '', 'relative/path', '../up', base + '\x00bad'])
    assert.throws(() => validateFolder(path))
  assert.throws(() => validateFolder(join(base, 'missing')), /폴더가 없습니다/)
  assert.throws(() => validateFolder(join(base, 'file')), /폴더/)
  assert.throws(() => validateFolder(homedir()), /프로젝트/)
  assert.equal(validateFolder(base), base)
  mkdirSync(join(base, 'actual'))
  symlinkSync(join(base, 'actual'), join(base, 'alias'), 'junction')
  assert.throws(() => validateFolder(join(base, 'alias')), /링크/)
  assert.throws(() => browseFolders(join(base, 'alias'), []), /링크/)
})

test('starter installs the two default teams with native, read-only roles and their own desks', (t) => {
  const base = fixture(t)
  createStarter(base)
  assert.deepEqual(JSON.parse(readFileSync(join(base, 'opencode.json'), 'utf8')), { experimental: { subagent_depth: 2 } })
  const agents = join(base, '.opencode/agents')
  const office = JSON.parse(readFileSync(join(base, '.agent-office/office.json'), 'utf8'))
  assert.equal(readdirSync(agents).length, 11)
  for (const part of office.parts) {
    assert.equal(part.leadAgent, 'agent/' + part.id + '-lead')
    assert.equal(part.memberIds.length, 5)
    for (const key of part.memberIds) {
      const name = key.slice(6) + '.md'
      assert.equal(readFileSync(join(agents, name), 'utf8'), readFileSync(
        new URL('../../../../opencode/templates/default-team/agents/' + name, import.meta.url), 'utf8'))
      assert.ok(Object.values(office.world.items).some(item => item.deskOwner === key && item.room === part.areaId))
    }
  }
  assert.throws(() => createStarter(base), /이미/)
})

test('starter preserves existing configuration and refuses to write through links', (t) => {
  const base = fixture(t)
  const project = join(base, 'project')
  const other = join(base, 'other')
  mkdirSync(project)
  mkdirSync(other)
  writeFileSync(join(project, 'opencode.jsonc'), '// keep me\n{}')
  assert.throws(() => createStarter(project), /이미/)
  assert.deepEqual(readdirSync(project), ['opencode.jsonc'])
  assert.equal(readFileSync(join(project, 'opencode.jsonc'), 'utf8'), '// keep me\n{}')
  rmSync(join(project, 'opencode.jsonc'))
  symlinkSync(other, join(project, '.opencode'), 'junction')
  assert.throws(() => createStarter(project))
  assert.deepEqual(readdirSync(other), [])
  assert.deepEqual(readdirSync(project), ['.opencode'])
})

test('folder access requires admin authentication and a directly connected local browser', () => {
  const local = { socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'localhost:9080' } }
  assert.throws(
    () =>
      requireLocalAdmin(local, () => {
        throw new Error('admin required')
      }),
    /admin/,
  )
  requireLocalAdmin(local, () => {})
  for (const req of [
    { ...local, socket: { remoteAddress: '192.0.2.1' } },
    { ...local, headers: { host: 'example.test' } },
    { ...local, headers: { ...local.headers, 'x-forwarded-for': '127.0.0.1' } },
    { ...local, headers: { ...local.headers, origin: 'https://example.test' } },
  ])
    assert.throws(
      () => requireLocalAdmin(req, () => {}),
      (e) => e.status === 403,
    )
})
