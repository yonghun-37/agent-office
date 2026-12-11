import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { FileConflict, ProjectFiles } from '@agent-office/opencode-adapter/files'
import { createDefaultOffice } from '@agent-office/world'
import { agentMarkdown } from '../dist/agent-markdown.js'
import { localAgentSources } from '../dist/projects/agents.js'
import { defaultTeamPreview, installDefaultTeamIfEmpty, saveDefaultTeam } from '../dist/projects/default-team.js'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'office-default-team-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return new ProjectFiles(root)
}

test('a partially staffed office keeps assigned agents, caps seats, skips reserved names and binds its confirmation to the preview', t => {
  const files = fixture(t)
  const existing = '.opencode/agents/cpkg-equipment.md'
  files.write(existing, '"missing"', '기존 담당자 지침\n')
  files.write('.opencode/agents/custom.md', '"missing"', '사용자 설정\n')
  files.write('.opencode/report-template.html', '"missing"', '<h1>현장 템플릿</h1>')
  const office = createDefaultOffice(['agent/custom', 'agent/cpkg-equipment'])
  const state = { office, etag: '"missing"' }
  const preview = () => defaultTeamPreview(state, localAgentSources(files, true))
  const tools = [{ server: 'company', tool: 'lookup_lot', annotations: { readOnlyHint: true } },
    { server: 'company', tool: 'write_lot', annotations: { readOnlyHint: false } }]
  const apply = (expected, confirmed) => saveDefaultTeam(files, state, localAgentSources(files, true),
    expected, confirmed, tools, (next, etag) => files.write('.agent-office/office.json', etag, JSON.stringify(next)))
  const first = preview()
  assert.throws(() => apply(first.etag, false), e => e.status === 422)
  // Reserving a name through disabled native config leaves the active roster and layout revision intact.
  files.write('opencode.json', '"missing"', '{"agents":{"spkg-data":{"disabled":true}}}')
  assert.throws(() => apply(first.etag, true), FileConflict)
  assert.equal(files.agents().length, 2)
  const second = preview()
  assert.equal(second.files.filter(file => file.status === 'create').length, 9)
  const saved = apply(second.etag, true)
  assert.deepEqual(saved.skipped.sort(), [existing, '.opencode/agents/spkg-data.md'])
  const appointed = agentMarkdown(files.read(existing).text)
  assert.equal(appointed.prompt, '기존 담당자 지침\n')
  assert.equal(appointed.metadata.mode, 'all')
  assert.equal(files.read('.opencode/report-template.html').text, '<h1>현장 템플릿</h1>')
  assert.equal(localAgentSources(files, true).ids.length, 11)
  for (const original of office.parts) {
    const part = saved.office.parts.find(p => p.id === original.id)
    assert.equal(part.memberIds.length, 5)
    assert.equal(part.leadAgent, original.leadAgent)
    assert.ok(part.memberIds.includes(original.memberIds[0]))
    for (const key of part.memberIds)
      assert.equal(Object.values(saved.office.world.items).filter(i => i.room === part.areaId && i.deskOwner === key).length, 1)
    const lead = agentMarkdown(files.read('.opencode/agents/' + part.id + '-lead.md').text)
    for (const rule of lead.metadata.permissions.filter(r => r.action === 'subagent'))
      assert.ok(part.memberIds.includes('agent/' + rule.resource))
    assert.ok(lead.metadata.permissions.some(r => r.action === 'company_lookup_lot' && r.effect === 'allow'))
    assert.ok(lead.metadata.permissions.some(r => r.action === 'company_write_lot' && r.effect === 'deny'))
    assert.equal(lead.metadata.model, undefined)
  }
  assert.deepEqual(defaultTeamPreview(saved, localAgentSources(files, true)).files, [])
})

test('first-run installation respects disabled declarations and can seed an existing empty office', t => {
  const files = fixture(t)
  const stored = createDefaultOffice()
  stored.brand.companyName = '기존 현장'
  files.write('.agent-office/office.json', '"missing"', '// 현장 설정\n' + JSON.stringify(stored))
  const config = files.write('opencode.json', '"missing"', '{"agents":{"custom":{"disabled":true}}}')
  assert.equal(installDefaultTeamIfEmpty(files.root), false)
  assert.equal(files.agents().length, 0)
  files.write('opencode.json', config.etag, '{}')
  assert.equal(installDefaultTeamIfEmpty(files.root), true)
  assert.equal(installDefaultTeamIfEmpty(files.root), false)
  const text = files.read('.agent-office/office.json').text
  assert.match(text, /기존 현장/)
  assert.match(text, /\/\/ 현장 설정/)
  assert.equal(files.agents().length, 11)
  assert.equal(files.read('.opencode/report-template.html').text,
    readFileSync(new URL('../../../opencode/templates/report-template.html', import.meta.url), 'utf8'))
  for (const path of files.agents()) {
    const { metadata } = agentMarkdown(files.read(path).text)
    assert.deepEqual(metadata.permissions.filter(rule => rule.action === 'edit'), metadata.mode === 'all'
      ? [{ action: 'edit', resource: 'reports/*.html', effect: 'allow' }]
      : [])
  }
})

test('the repository ships the eleven default agent templates as generated without project-specific tool permissions', t => {
  const files = fixture(t)
  installDefaultTeamIfEmpty(files.root)
  const shipped = new URL('../../../opencode/templates/default-team/agents/', import.meta.url)
  assert.deepEqual(readdirSync(shipped).sort(), files.agents().map(path => path.split('/').at(-1)).sort())
  for (const path of files.agents())
    assert.equal(readFileSync(new URL(path.split('/').at(-1), shipped), 'utf8').replaceAll('\r\n', '\n'), files.read(path).text)
})
