import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { ProjectFiles } from '@agent-office/opencode-adapter/files'
import { skillCatalog, skillRoute } from '../dist/skill-routes.js'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'office-skills-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return new ProjectFiles(root)
}

async function call(files, path, method = 'GET', input, etag) {
  const req = Readable.from(input === undefined ? [] : [Buffer.from(JSON.stringify(input))])
  req.method = method
  req.headers = { 'content-type': 'application/json', 'if-match': etag }
  let result
  await skillRoute(req, {
    writeHead(status, headers) { this.status = status; this.headers = headers },
    end(value) { result = { status: this.status, etag: this.headers.etag, data: JSON.parse(value) } },
  }, new URL(path, 'http://fixture.invalid'), files)
  return result
}

test('project skills use revision checks and preserve extra frontmatter on edit', async t => {
  const files = await fixture(t)
  const path = '/api/native/skills/yield-guide'
  const file = '.opencode/skills/yield-guide/SKILL.md'
  const prior = await call(files, path)
  assert.equal(prior.etag, '"missing"')
  const created = await call(files, path, 'PUT', { description: 'Read: yield', markdown: '# Yield\n' }, prior.etag)
  assert.equal(created.status, 200)
  assert.equal((await call(files, path)).data.markdown, '# Yield\n')
  assert.match(files.read(file).text, /name: yield-guide/)
  await assert.rejects(call(files, path, 'PUT', { description: 'Stale', markdown: '' }, prior.etag), { status: 412 })
  const manual = files.write(file, created.etag, files.read(file).text.replace('name: yield-guide', 'name: Yield Guide\nlicense: MIT'))
  const changed = await call(files, path, 'PUT', { description: 'New description', markdown: 'new body' }, manual.etag)
  assert.match(files.read(file).text, /license: MIT/)
  assert.equal((await call(files, path)).data.name, 'Yield Guide')
  await assert.rejects(call(files, path, 'DELETE', undefined, manual.etag), { status: 412 })
  await call(files, path, 'DELETE', undefined, changed.etag)
  assert.equal(files.read(file).text, null)
  await assert.rejects(call(files, path, 'DELETE', undefined, '"missing"'), { status: 404 })
})

test('skill files reject unsafe IDs, escaped paths and symlinks', async t => {
  const files = await fixture(t)
  for (const name of ['Upper', 'venv', 'a_b', 'a--b', '-abc', 'a-', 'a'.repeat(65), '%2e%2e%2fprivate', 'a%5cb', 'a/b', '%00', 'a%0a']) {
    await assert.rejects(call(files, '/api/native/skills/' + name, 'PUT', {}, '"missing"'), { status: 400 })
  }
  assert.throws(() => files.write('.opencode/skills/../SKILL.md', '"missing"', 'unsafe'), /Unsupported/)
  if (process.platform !== 'win32') {
    const external = await fixture(t)
    await writeFile(join(external.root, 'SKILL.md'), 'external')
    await mkdir(join(files.root, '.opencode/skills'), { recursive: true })
    await symlink(external.root, join(files.root, '.opencode/skills/linked'), 'dir')
    await assert.rejects(call(files, '/api/native/skills/linked', 'PUT', { description: 'Linked', markdown: '' }, '"missing"'))
  }
})

test('URL registration appends to the native v2 array and preserves existing config', async t => {
  const files = await fixture(t)
  const file = 'opencode.jsonc'
  const doc = files.write(file, '"missing"', '{\n  // Keep\n  "skills": ["./shared"],\n  "share": "disabled"\n}\n')
  const url = 'https://skills.example.test/registry/'
  const path = '/api/native/skills?file=' + file
  const saved = await call(files, path, 'POST', { url }, doc.etag)
  assert.match(files.read(file).text, /\/\/ Keep/)
  assert.match(files.read(file).text, /\.\/shared[\s\S]*https:\/\/skills\.example\.test\/registry\//)
  assert.equal((await call(files, path, 'POST', { url: url.slice(0, -1) }, saved.etag)).etag, saved.etag)
  await assert.rejects(call(files, path, 'POST', { url }, doc.etag), { status: 412 })
  for (const bad of ['file:///tmp', 'https://user:pass@example.com', 'https://example.com/#fragment']) {
    await assert.rejects(call(files, path, 'POST', { url: bad }, saved.etag), { status: 422 })
  }
})

test('registry uses OpenCode IDs and effective agent rules and omits upstream paths and bodies', async t => {
  const files = await fixture(t)
  const url = 'https://skills.example.test/registry/'
  const hash = createHash('sha1').update(url).digest('hex')
  files.write('.opencode/skills/local-guide/SKILL.md', '"missing"', '---\nname: Local title\n---\nlocal body')
  const agent = (id, effect) => ({
    id,
    permissions: [{ action: 'skill', resource: '*', effect: 'deny' }, { action: 'skill', resource: 'local-?uide', effect }],
  })
  const rows = await skillCatalog({
    skills: async () => [
      { id: 'local-guide', name: 'Local title', description: 'A local guide', path: join(files.root, '.opencode/skills/local-guide/SKILL.md'), content: 'local body' },
      { id: 'shared', name: 'Shared', path: join(tmpdir(), 'shared/SKILL.md') },
      { id: 'remote', name: 'Remote', path: join(tmpdir(), 'cache/skills', hash, 'remote/SKILL.md') },
    ],
    agents: async () => [agent('allowed', 'allow'), agent('approved', 'ask'), agent('blocked', 'deny')],
    config: async () => [{ type: 'document', info: { skills: [url] } }],
  }, files.root, files)
  assert.deepEqual(rows.map(r => [r.id, r.source, r.editable]), [
    ['local-guide', 'project', true], ['remote', 'url', false], ['shared', 'global', false],
  ])
  assert.deepEqual(rows[0].agents, [{ id: 'allowed', effect: 'allow' }, { id: 'approved', effect: 'ask' }])
  assert.equal(rows[0].description, 'A local guide')
  assert.ok(rows.every(r => !('path' in r) && !('content' in r)))
})

test('imports a Markdown file or HTTP document and rejects unsafe destinations', async t => {
  const files = await fixture(t)
  const content = '---\nname: Review Yield\ndescription: Check the lot first\n---\n# Yield'
  const remote = 'https://skills.example.test/SKILL.md'
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, remote)
    assert.equal(options.redirect, 'error')
    return new Response(content)
  })
  const route = '/api/native/skills/import'
  await call(files, route, 'POST', { id: 'http-guide', url: remote })
  await call(files, route, 'POST', { id: 'file-guide', content })
  for (const id of ['http-guide', 'file-guide']) {
    const saved = await call(files, '/api/native/skills/' + id)
    assert.equal(saved.data.description, 'Check the lot first')
    assert.equal(saved.data.markdown, '# Yield')
  }
  await assert.rejects(call(files, route, 'POST', { id: '../outside', content }), { status: 422 })
  await assert.rejects(call(files, route, 'POST', { id: 'unsafe', url: 'file:///tmp/secret' }), { status: 422 })
  await assert.rejects(call(files, route, 'POST', { id: 'file-guide', content }), { status: 412 })
})
