import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createDefaultOffice } from '@agent-office/world'
import { ProjectFiles, parseConfig } from '@agent-office/opencode-adapter/files'
import { agentMarkdown } from '../dist/agent-markdown.js'
import { installDemoTeams } from '../dist/demo-teams.js'

test('the demo replaces its two previous agents with two routed teams once and preserves later edits', async t => {
  const project = await mkdtemp(join(tmpdir(), 'office-demo-teams-'))
  t.after(() => rm(project, { recursive: true, force: true }))
  const files = new ProjectFiles(project)
  const old = ['office-analyst', 'office-researcher']
  const office = createDefaultOffice(old.map(id => 'agent/' + id))
  office.brand.companyName = '기존 데모'
  files.write('.agent-office/office.json', '"missing"', JSON.stringify(office))
  await mkdir(join(project, '.opencode/agents'), { recursive: true })
  for (const id of old) await writeFile(join(project, '.opencode/agents', id + '.md'), '이전 역할')
  await writeFile(join(project, 'opencode.jsonc'), '// local provider\n{"model":"demo/old", "default_agent":"office-analyst"}')
  assert.ok(installDemoTeams(project))
  const [config] = files.configs()
  assert.ok(files.read(config).text.includes('// local provider'))
  assert.equal(parseConfig(files.read(config).text).default_agent, 'cpkg-lead')
  assert.equal(parseConfig(files.read(config).text).model, 'demo/old')
  assert.equal(files.agents().length, 11)
  const installed = JSON.parse(files.read('.agent-office/office.json').text)
  assert.equal(installed.brand.companyName, '기존 데모')
  assert.equal(installed.routing.leaderAgent, 'agent/team-lead')
  assert.equal(installed.routing.mode, 'leader')
  assert.equal(parseConfig(files.read(config).text).experimental.subagent_depth, 2)
  for (const p of installed.parts) {
    assert.equal(p.leadAgent, `agent/${p.id}-lead`)
    assert.equal(p.memberIds.length, 5)
    for (const actor of p.memberIds) {
      const file = '.opencode/agents/' + actor.slice(6) + '.md'
      const md = agentMarkdown(files.read(file).text)
      assert.equal(md.metadata.mode, actor === p.leadAgent ? 'all' : 'subagent')
      if (actor === p.leadAgent) assert.deepEqual(md.metadata.permissions.filter(r => r.action === 'subagent' && r.effect === 'allow').map(r => 'agent/' + r.resource).sort(), p.memberIds.filter(id => id !== actor).sort())
      assert.ok(Object.values(installed.world.items).some(i => i.deskOwner === actor && i.room === p.areaId))
    }
  }
  const file = files.agents()[0]
  files.write(file, files.read(file).etag, '관리자가 수정한 역할')
  assert.equal(installDemoTeams(project), false)
  assert.equal(await readFile(join(project, file), 'utf8'), '관리자가 수정한 역할')
})
