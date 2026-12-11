import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { OpenCodeError } from '@agent-office/opencode-adapter'
import { FileConflict, ProjectFiles } from '@agent-office/opencode-adapter/files'
import { createDefaultOffice, defaultLayoutRecipe, generateOfficeLayout } from '@agent-office/world'
import { ProjectAgents } from '../dist/projects/agents.js'
import { savePartTeams } from '../dist/projects/part-teams.js'

test('a remote registry outage does not evict residents from the last successful read', async () => {
  let status = 200
  const agents = new ProjectAgents({
    config: async () => [],
    agents: async () => {
      if (status !== 200) throw new OpenCodeError(status, 'agents')
      return [{ id: 'visitor' }, { id: 'worker' }]
    },
  }, '/remote')
  await agents.refresh()
  status = 503
  await assert.rejects(agents.refresh())
  assert.deepEqual(agents.view().ids, ['visitor', 'worker'])
  status = 501
  await agents.refresh()
  assert.deepEqual(agents.view().ids, ['visitor', 'worker'])
})

test('team rollback removes every owned revision and retains a racing external edit', t => {
  const root = mkdtempSync(join(tmpdir(), 'team-rollback-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const files = new ProjectFiles(root)
  const agents = new ProjectAgents({}, root, files)
  const office = createDefaultOffice()
  const state = { office, etag: '"missing"' }
  const input = { office, partIds: ['cpkg', 'spkg'], confirmed: true }
  const apply = save => savePartTeams(files, agents, state, state.etag, input, [], save)
  assert.throws(() => apply(() => {
    assert.equal(files.agents().length, 10)
    throw new FileConflict('"changed"')
  }), FileConflict)
  assert.deepEqual(files.agents(), [])
  assert.deepEqual(agents.view().ids, [])
  assert.equal(files.read('.opencode/report-template.html').text, null)
  const external = '.opencode/agents/spkg-data.md'
  assert.throws(() => apply(() => {
    files.write(external, files.read(external).etag, 'concurrent edit')
    throw new FileConflict('"changed"')
  }), error => error.status === 409)
  assert.deepEqual(files.agents(), [external])
  assert.equal(files.read(external).text, 'concurrent edit')
  assert.deepEqual(agents.view().ids, ['spkg-data'])
  assert.equal(files.read('.agent-office/office.json').text, null)
})

test('stale wizard layouts cannot silently put an omitted native member into a generated team', t => {
  const root = mkdtempSync(join(tmpdir(), 'team-roster-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const files = new ProjectFiles(root)
  files.write('.opencode/agents/resident.md', '"missing"', '기존 직원')
  const agents = new ProjectAgents({}, root, files)
  agents.refreshFiles()
  const office = createDefaultOffice(['agent/resident'])
  const recipe = defaultLayoutRecipe()
  recipe.parts = [{ ...recipe.parts[0], id: 'new-part', areaId: 'new-area' }]
  const draft = generateOfficeLayout(office, recipe)
  const input = { office: draft, partIds: ['new-part'], confirmed: true }
  assert.throws(() => savePartTeams(files, agents, { office, etag: '"missing"' }, '"missing"', input, [],
    () => files.write('.agent-office/office.json', '"missing"', '{}')), error => error.status === 409)
  assert.deepEqual(files.agents(), ['.opencode/agents/resident.md'])
  assert.equal(files.read('.agent-office/office.json').text, null)
})

test('a config declaration added during team creation wins without being shadowed by Markdown', t => {
  const root = mkdtempSync(join(tmpdir(), 'team-reservation-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  class ConcurrentFiles extends ProjectFiles {
    write(path, expected, text) {
      if (path === '.opencode/agents/cpkg-quality.md')
        super.write('opencode.json', '"missing"', '{"agents":{"cpkg-process":{"disabled":true}}}')
      return super.write(path, expected, text)
    }
  }
  const files = new ConcurrentFiles(root)
  const agents = new ProjectAgents({}, root, files)
  const office = createDefaultOffice()
  const input = { office, partIds: ['cpkg'], confirmed: true }
  assert.throws(() => savePartTeams(files, agents, { office, etag: '"missing"' }, '"missing"', input, [],
    () => files.write('.agent-office/office.json', '"missing"', '{}')), error => error.status === 409)
  assert.equal(files.read('.agent-office/office.json').text, null)
  assert.deepEqual(files.agents(), [])
  assert.equal(JSON.parse(files.read('opencode.json').text).agents['cpkg-process'].disabled, true)
})
