import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ProjectFiles } from '@agent-office/opencode-adapter/files'
import { createDefaultOffice, migrateOffice, reconcileOfficeAgents, routeQuestion, routingMode } from '@agent-office/world'
import { residentActorIds } from '@agent-office/world/scene'
import { agentMarkdown } from '../dist/agent-markdown.js'
import { prepareTeamLeader, saveTeamLeader, saveWithLeaderSync, syncTeamLeaderMarkdown } from '../dist/projects/team-leader.js'

const ids = ['cpkg-lead', 'spkg-lead', 'cpkg-data']
const actors = ids.map(id => 'agent/' + id)
const team = () => prepareTeamLeader(createDefaultOffice(actors), 'team-lead', [
  { server: 'plant', tool: 'lookup_lot', annotations: { readOnlyHint: true } },
  { server: 'plant', tool: 'update_lot', annotations: { readOnlyHint: false } },
])
const delegates = metadata => metadata.permissions.filter(r => r.action === 'subagent' && r.effect === 'allow')
const grant = resource => ({ action: 'subagent', resource, effect: 'allow' })

test('managed leader block refreshes part information, preserves prompt and lookups, and revokes replaced leads', () => {
  const { office, file } = team()
  assert.equal(routingMode(office), 'leader')
  const original = agentMarkdown(file.text)
  assert.deepEqual(delegates(original.metadata), [grant('cpkg-lead'), grant('spkg-lead')])
  assert.equal(original.metadata.mode, 'primary')
  assert.match(original.prompt, /cpkg-lead/)
  assert.match(original.prompt, /S\.PKG \(HBM\)/)
  assert.match(original.prompt, /subagent/)
  assert.ok(original.metadata.permissions.some(r => r.action === 'plant_lookup_lot' && r.effect === 'allow'))
  assert.ok(original.metadata.permissions.some(r => r.action === 'plant_update_lot' && r.effect === 'deny'))
  assert.ok(!original.metadata.permissions.some(r => ['edit', 'shell'].includes(r.action) && r.effect === 'allow'))

  const customized = '# 관리자 지침\r\n작업 답변은 한국어로.\r\n\r\n' + original.prompt.replaceAll('\n', '\r\n') + '\r\n근거를 남겨 주세요.\r\n'
  const edited = original.update([
    { path: ['model'], value: 'demo/chosen' },
    { path: ['permissions'], value: [...original.metadata.permissions, { action: 'skill', resource: 'reference', effect: 'allow' }] },
  ], customized).replace(/(?<!\r)\n/g, '\r\n')
  const [cpkg, spkg] = office.parts
  cpkg.leadAgent = 'agent/cpkg-data'
  cpkg.name = '패키징 1'
  cpkg.description = '고객 분석'
  spkg.leadAgent = undefined
  const updated = syncTeamLeaderMarkdown(office, edited)
  const next = agentMarkdown(updated)
  assert.equal(next.metadata.model, 'demo/chosen')
  assert.deepEqual(delegates(next.metadata), [grant('cpkg-data')])
  assert.ok(next.metadata.permissions.some(r => r.action === 'skill' && r.resource === 'reference'))
  assert.match(next.prompt, /^# 관리자 지침\r\n작업 답변은 한국어로\.\r\n\r\n/)
  assert.match(next.prompt, /\r\n근거를 남겨 주세요\.\r\n$/)
  assert.match(next.prompt, /패키징 1/)
  assert.match(next.prompt, /고객 분석/)
  assert.equal(syncTeamLeaderMarkdown(office, updated), updated)
  assert.match(agentMarkdown(syncTeamLeaderMarkdown(office, '관리자가 블록을 지운 경우\n')).prompt, /^관리자가 블록을 지운 경우\n/)
  const incomplete = '<!-- agent-office:team-leader -->\n관리자가 남긴 지침\n'
  const repaired = syncTeamLeaderMarkdown(office, incomplete)
  assert.match(agentMarkdown(repaired).prompt, /관리자가 남긴 지침/)
  assert.equal(syncTeamLeaderMarkdown(office, repaired), repaired)
  const template = original.update([], '회사 분석팀\n' + original.prompt, '회사 {{team}}\n' + original.prompt)
  assert.match(agentMarkdown(syncTeamLeaderMarkdown(office, template)).template, /^회사 \{\{team\}\}\n/)
})

test('leader is a resident at a desk outside the parts across reconciliation and rename', () => {
  const { office } = team()
  const leader = office.routing.leaderAgent
  const desk = Object.entries(office.world.items).find(([, item]) => item.deskOwner === leader)
  assert.ok(desk)
  assert.ok(office.parts.every(p => p.areaId !== desk[1].room && !p.memberIds.includes(leader)))
  assert.ok(residentActorIds(office).has(leader))
  const edited = structuredClone(office)
  edited.world.items[desk[0]].label = '수정한 책상'
  assert.deepEqual(reconcileOfficeAgents(edited, [...actors, leader]).world.items[desk[0]], edited.world.items[desk[0]])
  const renamed = reconcileOfficeAgents(edited, [...actors, 'agent/dispatcher'], { from: leader, to: 'agent/dispatcher' })
  assert.equal(renamed.routing.leaderAgent, 'agent/dispatcher')
  assert.equal(renamed.world.items[desk[0]].deskOwner, 'agent/dispatcher')
  const removed = reconcileOfficeAgents(office, actors)
  assert.equal(removed.routing.leaderAgent, undefined)
  assert.equal(routingMode(removed), 'rules-only')
})

test('routing ignores legacy fallback without a leader and migrates it to rules-first with a leader', () => {
  const office = createDefaultOffice(actors)
  office.routing.llmFallback = true
  delete office.routing.mode
  assert.equal(routeQuestion(office, '인사').source, 'default')
  assert.equal(prepareTeamLeader(migrateOffice({ ...office, schemaVersion: 3 }, actors), 'team-lead', []).office.routing.mode, 'rules-first')
  office.routing.leaderAgent = 'agent/team-lead'
  const migrated = reconcileOfficeAgents(office, [...actors, 'agent/team-lead'])
  assert.equal(migrated.routing.llmFallback, undefined)
  assert.equal(routingMode(migrated), 'rules-first')
  assert.equal(routeQuestion(migrated, 'HBM').source, 'rule')
  assert.equal(routeQuestion(migrated, '인사'), undefined)
})

test('create checks office revision, makes one native file, and rolls back if office save fails', t => {
  const root = mkdtempSync(join(tmpdir(), 'office-team-leader-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const files = new ProjectFiles(root)
  for (const id of ids) files.write('.opencode/agents/' + id + '.md', '"missing"', '파트에서 조사하세요.\n')
  const state = { office: createDefaultOffice(actors), etag: '"missing"' }
  const create = (etag, save) => saveTeamLeader(files, state, etag, [], save)
  assert.throws(() => create('"other"', () => {}), e => e.status === 412 || e.name === 'FileConflict')
  assert.throws(() => create(state.etag, () => { throw Error('failed write') }), /failed write/)
  assert.equal(files.read('.opencode/agents/team-lead.md').text, null)
  const save = (value, etag) => files.write('.agent-office/office.json', etag, JSON.stringify(value))
  const saved = create(state.etag, save)
  assert.equal(saved.office.routing.leaderAgent, 'agent/team-lead')
  const before = files.read('.opencode/agents/team-lead.md')
  assert.equal(agentMarkdown(files.read('.opencode/agents/cpkg-lead.md').text).metadata.mode, 'all')
  const office = structuredClone(saved.office)
  office.parts[0].name = '새 파트 이름'
  assert.throws(() => saveWithLeaderSync(files, office, () => { throw Error('failed office edit') }), /failed office edit/)
  assert.equal(files.read('.opencode/agents/team-lead.md').text, before.text)
  saveWithLeaderSync(files, office, () => save(office, saved.etag))
  assert.match(files.read('.opencode/agents/team-lead.md').text, /새 파트 이름/)
})
