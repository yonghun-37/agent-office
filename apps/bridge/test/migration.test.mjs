import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { migrateProject } from '../dist/migration.js'
import { parseConfig } from '@agent-office/opencode-adapter/files'
import { assertOffice, createDefaultOffice } from '@agent-office/world'
import { agentMarkdown } from '../dist/agent-markdown.js'

const source = (path) => readFile(new URL('../../../' + path, import.meta.url), 'utf8')

async function project(t, name = 'apps/bridge/test/fixtures/team.json') {
  const root = await mkdtemp(join(tmpdir(), 'r1-project-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const state = join(root, '.agent-office')
  await mkdir(state)
  const team = JSON.parse(await source(name))
  team.models = Object.fromEntries(
    Object.entries(team.models).map(([alias, model]) => [
      alias,
      model.replace(/\{env:[^}]+\}/g, 'model-' + alias),
    ]),
  )
  await writeFile(join(state, 'team.json'), JSON.stringify(team))
  await writeFile(join(state, 'activity-map.json'), await source('packages/world/data/v1/activity-map.json'))
  return { root, state, team }
}

for (const name of ['apps/bridge/test/fixtures/team.json', 'opencode/demo/team.demo.json']) {
  test(name + ' dry-runs, preserves native comments and round-trips without further writes', async (t) => {
    const { root, state, team } = await project(t, name)
    const config = join(root, 'opencode.jsonc')
    const original = '{\n  // retain my comment\n  "extra": { "native": true },\n}\n'
    await writeFile(config, original)
    // A broken link proves credential contents are never required by migration.
    await symlink('absent-private-input', join(state, 'secrets.env'))
    const before = await readdir(state)
    const preview = await migrateProject(root)
    assert.ok(preview.diff.length >= 4)
    assert.deepEqual(preview.problems, [])
    assert.deepEqual(await readdir(state), before)
    const applied = await migrateProject(root, { apply: true })
    assert.deepEqual(applied.diff, preview.diff)
    assert.equal(
      await readFile(join(root, applied.backup, '.agent-office/team.json'), 'utf8'),
      JSON.stringify(team),
    )
    const saved = await readFile(config, 'utf8')
    assert.match(saved, /retain my comment/)
    const native = parseConfig(saved)
    assert.deepEqual(native.extra, { native: true })
    assert.equal(native.default_agent, team.default_agent)
    for (const id of Object.keys(team.agents)) {
      const markdown = await readFile(join(root, '.opencode/agents', id + '.md'), 'utf8')
      const { permissions } = agentMarkdown(markdown).metadata
      assert.deepEqual(permissions[0], { action: '*', resource: '*', effect: 'deny' })
      assert.deepEqual(
        permissions.filter((rule) => rule.effect === 'allow'),
        [
          ...team.agents[id].tools.map((action) => ({ action, resource: '*', effect: 'allow' })),
          ...(team.agents[id].delegates_to ?? []).map((resource) => ({
            action: 'subagent',
            resource,
            effect: 'allow',
          })),
        ],
      )
      assert.ok(
        permissions.some(
          (rule) => rule.action === 'read' && rule.resource === '*.env*' && rule.effect === 'deny',
        ),
      )
      assert.ok(markdown.length > 200)
      assert.doesNotMatch(markdown, /\{\{(?:DEFAULT_AGENT|MODEL|TOOLS)\}\}/)
    }
    assertOffice(JSON.parse(await readFile(join(state, 'office.json'), 'utf8')))
    assert.deepEqual((await migrateProject(root, { apply: true })).diff, [])
    assert.ok(applied.warnings.some((w) => w.includes('OFFICE_LLM_API_KEY')))
  })
}

test('all source conflicts and existing session roots are checked before writes', async (t) => {
  const { root, state } = await project(t)
  await writeFile(
    join(state, 'conversations.json'),
    JSON.stringify([{ id: 'ses_old', title: 'private history' }]),
  )
  const config = join(root, 'opencode.jsonc')
  await writeFile(config, '{"default_agent":"mine"}')
  await assert.rejects(migrateProject(root, { apply: true }), /conflict/i)
  assert.equal(await readFile(config, 'utf8'), '{"default_agent":"mine"}')
  await rm(config)
  const before = await readdir(state)
  const result = await migrateProject(root)
  assert.equal(result.problems.length, 1)
  assert.doesNotMatch(JSON.stringify(result), /private history/)
  await assert.rejects(migrateProject(root, { apply: true }), /opencode server/i)
  const session = {
    id: 'ses_old',
    projectID: 'p',
    location: { directory: root },
    metadata: { other: 'keep' },
  }
  const upstream = {
    location: async () => ({ directory: root, project: { id: 'p' } }),
    session: async () => session,
    updateMetadata: async (id, patch) => {
      assert.equal(id, session.id)
      Object.assign(session.metadata, patch)
    },
  }
  session.projectID = 'another'
  await assert.rejects(migrateProject(root, { apply: true, upstream }), /scope/)
  assert.deepEqual(await readdir(state), before)
  session.projectID = 'p'
  const applied = await migrateProject(root, { apply: true, upstream })
  assert.deepEqual(JSON.parse(await readFile(join(root, applied.backup, 'session-ownership.json'), 'utf8')), {
    ses_old: null,
  })
  assert.deepEqual(session.metadata, { 'agent-office': true, other: 'keep' })
  assert.deepEqual((await migrateProject(root, { upstream })).diff, [])
})

test('rejects a source symlink and never overwrites a locally edited native agent', async (t) => {
  const { root, state } = await project(t)
  await symlink('team.json', join(state, 'office-layout.json'))
  await assert.rejects(migrateProject(root, { apply: true }), /symlink/i)
  await rm(join(state, 'office-layout.json'))
  const agents = join(root, '.opencode/agents')
  await mkdir(agents, { recursive: true })
  const author = join(agents, 'office-analyst.md')
  await writeFile(author, 'handwritten')
  await assert.rejects(migrateProject(root, { apply: true }), /differs/)
  assert.equal(await readFile(author, 'utf8'), 'handwritten')
})

test('project manifest, layout, activity definition and visual preferences convert together', async (t) => {
  const { root, state } = await project(t)
  const manifest = JSON.parse(await source('packages/world/data/v1/manifest.json'))
  await writeFile(join(root, 'manifest.json'), JSON.stringify(manifest))
  const layout = { version: 1, items: {}, signs: {} }
  await writeFile(join(state, 'office-layout.json'), JSON.stringify(layout))
  await writeFile(
    join(state, 'activities.json'),
    JSON.stringify({
      activities: [
        {
          id: 'review-docs',
          label: 'Review',
          chat_verb: 'Review docs',
          zone: 'office',
          places: ['type:desk'],
        },
      ],
    }),
  )
  await writeFile(join(state, 'office-config.json'), JSON.stringify({ choices: {} }))
  await writeFile(join(state, 'conversations.json'), '[]')
  await symlink('absent-private-input', join(state, 'secrets.env'))
  const result = await migrateProject(root, { apply: true })
  const office = JSON.parse(await readFile(join(state, 'office.json'), 'utf8'))
  assertOffice(office)
  assert.equal(office.activities['review-docs'].label, 'Review')
  assert.deepEqual(JSON.parse(await readFile(join(root, result.backup, 'manifest.json'), 'utf8')), manifest)
  const copy = await readdir(join(root, result.backup, '.agent-office'))
  assert.deepEqual(copy.sort(), [
    'activities.json',
    'activity-map.json',
    'conversations.json',
    'office-config.json',
    'office-layout.json',
    'team.json',
  ])
  assert.deepEqual((await migrateProject(root)).diff, [])
})

test('native registration can resume after a transient failure without duplicating a session', async (t) => {
  const { root, state } = await project(t)
  const ids = ['ses_first', 'ses_second']
  await writeFile(join(state, 'conversations.json'), JSON.stringify(ids.map((id) => ({ id }))))
  const owned = new Set()
  let failOnce = true
  const upstream = {
    location: async () => ({ directory: root, project: { id: 'p' } }),
    session: async (id) => ({
      id,
      projectID: 'p',
      location: { directory: root },
      metadata: { 'agent-office': owned.has(id) },
    }),
    updateMetadata: async (id) => {
      if (failOnce && id === ids[1]) {
        failOnce = false
        throw Error('unavailable')
      }
      assert.equal(owned.has(id), false)
      owned.add(id)
    },
  }
  await assert.rejects(migrateProject(root, { apply: true, upstream }), /unavailable/)
  assert.deepEqual([...owned], [ids[0]])
  const retry = await migrateProject(root, { apply: true, upstream })
  assert.deepEqual(retry.diff, ['+ session/ses_second/metadata/agent-office'])
  assert.deepEqual((await migrateProject(root, { upstream })).diff, [])
})

test('an external legacy agent retains its Markdown body, resolved macros, permissions and source backup', async (t) => {
  const { root, state, team } = await project(t)
  const id = team.default_agent
  const metadata = { ...team.agents[id] }
  delete metadata.prompt
  const document = '---\n' + JSON.stringify(metadata) + '\n---\nRead the assigned tools: {{tools}}\n'
  await mkdir(join(state, 'agents'))
  await writeFile(join(state, 'agents', id + '.md'), document)
  team.agents[id] = 'agents/' + id + '.md'
  await writeFile(join(state, 'team.json'), JSON.stringify(team))
  const migration = await migrateProject(root, { apply: true })
  const md = await readFile(join(root, '.opencode/agents', id + '.md'), 'utf8')
  assert.match(md, /Read the assigned tools: /)
  assert.ok(md.includes(metadata.tools.join(', ')))
  assert.equal(md.includes('{{tools}}'), false)
  assert.equal(
    await readFile(join(root, migration.backup, '.agent-office/agents', id + '.md'), 'utf8'),
    document,
  )
})

test('legacy migration rejects inline credentials and undeclared write permissions before creating any files', async (t) => {
  const { root, state, team } = await project(t)
  const inputs = await readdir(state)
  for (const change of [
    (draft) => {
      draft.providers.llm.api_key = 'fixture-private-value'
    },
    (draft) => {
      draft.mcp.plant_catalog.headers.Authorization = 'Bearer fixture-private-value'
    },
    (draft) => {
      draft.agents[draft.default_agent].tools.push('edit')
    },
    (draft) => {
      draft.agents[draft.default_agent].tools.push('subagent')
    },
  ]) {
    const draft = structuredClone(team)
    change(draft)
    await writeFile(join(state, 'team.json'), JSON.stringify(draft))
    await assert.rejects(migrateProject(root, { apply: true }), (error) => {
      assert.match(error.message, /Legacy team validation failed/)
      assert.doesNotMatch(error.message, /fixture-private-value/)
      return true
    })
    assert.deepEqual(await readdir(root), ['.agent-office'])
    assert.deepEqual(await readdir(state), inputs)
  }
})

test('native v1-only project dry run preserves custom rooms, backs up the original, and upgrades once', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'r5-office-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, '.agent-office'),
    path = join(dir, 'office.json')
  await mkdir(dir)
  const o = JSON.parse(await source('packages/world/data/catalog-office.json'))
  o.schemaVersion = 1
  o.world.rooms.meeting.label = '설계 회의실'
  o.activities.terminal.main = 'instrument-terminal'
  const original = '// 현장 설정\n' + JSON.stringify(o, null, 2)
  await writeFile(path, original)
  const preview = await migrateProject(root)
  assert.equal(preview.diff.length, 1)
  assert.equal(await readFile(path, 'utf8'), original)
  const applied = await migrateProject(root, { apply: true, expectedDiff: preview.diff })
  assert.equal(await readFile(join(root, applied.backup, '.agent-office/office.json'), 'utf8'), original)
  const result = parseConfig(await readFile(path, 'utf8'))
  assert.equal(result.schemaVersion, 4)
  assert.equal(result.activities.terminal.main, 'type:queryTool')
  assert.equal(result.world.rooms.meeting.label, '설계 회의실')
  assert.deepEqual((await migrateProject(root, { apply: true })).diff, [])
})

test('v2 CLI migration preserves the edited floor and includes Markdown and configured part members', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'parts-migration-'))
  t.after(() => rm(root, {recursive:true, force:true}))
  const folder = join(root,'.agent-office')
  await mkdir(folder)
  await mkdir(join(root,'.opencode','agents'), {recursive:true})
  const legacy = JSON.parse(await source('packages/world/data/catalog-office.json'))
  legacy.schemaVersion = 2
  for (const key of ['brand','parts','lines','routing']) delete legacy[key]
  legacy.world.rooms.work.label = '사용자 파트 공간'
  const path = join(folder,'office.json')
  await writeFile(path,JSON.stringify(legacy))
  await writeFile(join(root,'.opencode','agents','spkg.md'),'개발 담당')
  await writeFile(join(root,'opencode.jsonc'),JSON.stringify({agents:{reliability:{},title:{}}}))
  await writeFile(join(root,'.opencode','opencode.jsonc'),'{')
  await migrateProject(root,{apply:true})
  const office = parseConfig(await readFile(path,'utf8'))
  assert.equal(office.schemaVersion,4)
  const geometry = structuredClone(office.world)
  for (const [id, item] of Object.entries(geometry.items)) {
    if (item.gateFor) delete geometry.items[id]
    else delete item.deskOwner
  }
  assert.ok(Object.values(geometry.walls).some(wall => wall.kind === 'glass' && wall.generatedEnclosure))
  for (const [id, wall] of Object.entries(geometry.walls))
    if (wall.auto || wall.generatedEnclosure) delete geometry.walls[id]
  assert.deepEqual(geometry, legacy.world)
  assert.deepEqual(Object.values(office.world.items).flatMap(i => i.deskOwner ?? []).sort(), ['agent/reliability', 'agent/spkg'])
  assert.equal(office.parts[0].name,'사무 공간 1')
  assert.ok(office.parts[0].memberIds.includes('agent/spkg'))
  assert.ok(office.parts[0].memberIds.includes('agent/reliability'))
  assert.ok(!office.parts[0].memberIds.includes('agent/title'))
})

test('v3 CLI migration backs up cast residents, preserves the real agent and is repeatable', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'office-v3-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const folder = join(root, '.agent-office')
  await mkdir(folder)
  // Imported projects can still have their v1 team beside newer native edits.
  await writeFile(join(folder, 'team.json'), await source('apps/bridge/test/fixtures/team.json'))
  await mkdir(join(root, '.opencode/agents'), { recursive: true })
  await writeFile(join(root, '.opencode/agents/reviewer.md'), 'Review.')
  const legacy = JSON.parse(await source('packages/world/data/catalog-office.json'))
  legacy.schemaVersion = 3
  legacy.parts[0].memberIds = ['cast/qa', 'agent/reviewer', 'agent/retired']
  legacy.avatars = { 'cast/qa': {}, 'agent/reviewer': { displayName: '검토 담당' } }
  legacy.activities.terminal.owner = 'cast/qa'
  legacy.world.items['desk-query'].deskOwner = 'cast/qa'
  legacy.world.items['desk-research'].deskOwner = 'agent/reviewer'
  const path = join(folder, 'office.json')
  const original = '// migration source\n' + JSON.stringify(legacy, null, 2)
  await writeFile(path, original)
  const preview = await migrateProject(root)
  assert.equal(await readFile(path, 'utf8'), original)
  const applied = await migrateProject(root, { apply: true, expectedDiff: preview.diff })
  assert.equal(await readFile(join(root, applied.backup, '.agent-office/office.json'), 'utf8'), original)
  const current = parseConfig(await readFile(path, 'utf8'))
  assert.equal(current.schemaVersion, 4)
  assert.deepEqual(current.parts[0].memberIds, ['agent/reviewer'])
  assert.deepEqual(current.avatars, { 'agent/reviewer': { displayName: '검토 담당' } })
  assert.equal(current.world.items['desk-research'].deskOwner, 'agent/reviewer')
  assert.equal(current.world.items['desk-query'].deskOwner, undefined)
  assert.equal(current.activities.terminal.owner, undefined)
  assert.deepEqual((await migrateProject(root, { apply: true })).diff, [])
})

test('v4 CLI reconciles stale seats and appearances to the project files and backs up once', async t => {
  const root = await mkdtemp(join(tmpdir(), 'v4-project-agents-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const office = createDefaultOffice(['agent/gone', 'agent/stays'])
  office.avatars = { 'agent/gone': {}, 'agent/stays': { displayName: 'Senior' } }
  const text = '// original floor\n' + JSON.stringify(office)
  const path = join(root, '.agent-office/office.json')
  await mkdir(join(root, '.agent-office'))
  await writeFile(path, text)
  await writeFile(join(root, 'opencode.json'), '{"agents":{"stays":{}}}')
  const preview = await migrateProject(root)
  assert.equal(preview.diff.length, 1)
  assert.equal(await readFile(path, 'utf8'), text)
  const result = await migrateProject(root, { apply: true, expectedDiff: preview.diff })
  assert.equal(await readFile(join(root, result.backup, '.agent-office/office.json'), 'utf8'), text)
  const after = parseConfig(await readFile(path, 'utf8'))
  assert.deepEqual(after.parts.flatMap(p => p.memberIds), ['agent/stays'])
  assert.deepEqual(Object.values(after.world.items).flatMap(i => i.deskOwner ?? []), ['agent/stays'])
  assert.deepEqual(after.avatars, { 'agent/stays': { displayName: 'Senior' } })
  assert.deepEqual((await migrateProject(root)).diff, [])
})

test('v4 gate repair can be previewed and keeps the exact pre-repair document in its backup', async (t) => {
  const { root, state } = await project(t)
  const office = JSON.parse(await source('packages/world/data/office.json'))
  for (const [id, item] of Object.entries(office.world.items)) if (item.gateFor) delete office.world.items[id]
  const original = '// 기존 현장\n' + JSON.stringify(office, null, 2)
  const path = join(state, 'office.json')
  await writeFile(path, original)
  const dry = await migrateProject(root)
  assert.ok(dry.diff.some(line => line.includes('.agent-office/office.json')))
  assert.equal(await readFile(path, 'utf8'), original)
  const applied = await migrateProject(root, { apply: true, expectedDiff: dry.diff })
  assert.equal(await readFile(join(root, applied.backup, '.agent-office/office.json'), 'utf8'), original)
  const repaired = parseConfig(await readFile(path, 'utf8'))
  for (const [id, shower] of Object.entries(office.world.items).filter(([, i]) => i.capabilities.includes('gown'))) {
    assert.deepEqual(repaired.world.items[id], shower)
    assert.equal(Object.values(repaired.world.items).filter(item => item.gateFor === id).length, 2)
  }
  assert.deepEqual((await migrateProject(root)).diff, [])
})

test('R21 and R25 window migration keeps authored panes and omissions, backs up exact bytes once and installs curtain glazing', async (t) => {
  const { root, state } = await project(t)
  const office = JSON.parse(await source('packages/world/data/office.json'))
  for (const [id, wall] of Object.entries(office.world.walls)) if (wall.auto) delete office.world.walls[id]
  const authoredWalls = structuredClone(office.world.walls)
  const [, north, east, south] = office.world.rooms.office.bounds
  const legacyPane = { kind: 'window', room: 'office', openings: [], auto: true }
  office.world.walls['window-office-south--5'] = { ...legacyPane, from: [-21.9, south], to: [-19.1, south] }
  office.world.walls['window-office-east--4'] = { ...legacyPane, from: [east, -17.4], to: [east, -14.6] }
  const oldId = 'window-office-north-at--25'
  const movedId = 'window-office-north-at--17'
  const oldHole = 'window-office-north-at--8'
  office.world.walls[oldId] = { ...legacyPane, from: [-25, north], to: [-22.2, north] }
  const moved = {kind:'window', room:'office', openings:[], from:[-17,north + 2], to:[-14.2,north + 2]}
  office.world.walls[movedId] = moved
  office.world.omittedWindowSlots = ['window-office-north--3', movedId, oldHole]
  const original = '\uFEFF// 기존 창문 배치\r\n' + JSON.stringify(office, null, 2).replaceAll('\n', '\r\n')
  const path = join(state, 'office.json')
  await writeFile(path, original)
  const preview = await migrateProject(root)
  assert.equal(preview.diff.length, 1)
  assert.equal(await readFile(path, 'utf8'), original)
  const result = await migrateProject(root, { apply: true, expectedDiff: preview.diff })
  assert.equal(await readFile(join(root, result.backup, '.agent-office/office.json'), 'utf8'), original)
  const saved = await readFile(path, 'utf8')
  const walls = parseConfig(saved).world.walls
  const northPanels = Object.values(walls).filter(wall => wall.auto && wall.from[1] === north && wall.to[1] === north)
  assert.ok(northPanels.some(wall => wall.to[0] > -25 && wall.from[0] < -22.2))
  for (const w of northPanels) {
    assert.ok(w.to[0] <= -17 || w.from[0] >= -14.2)
    assert.ok(w.to[0] <= -8 || w.from[0] >= -5.2)
  }
  assert.deepEqual(walls[movedId], moved)
  assert.equal(walls[oldId], undefined)
  for (const id of ['window-office-south--5', 'window-office-east--4', 'window-office-north--3']) {
    assert.equal(walls[id], undefined, id)
  }
  assert.deepEqual(parseConfig(saved).world.omittedWindowSlots, office.world.omittedWindowSlots)
  assert.ok(Object.values(walls).some(wall => wall.room === 'lounge' && wall.kind === 'glass' && wall.openings.length))
  for (const [id, wall] of Object.entries(authoredWalls)) assert.deepEqual(walls[id], wall)
  assert.equal((await migrateProject(root, { apply: true })).backup, undefined)
  assert.equal(await readFile(path, 'utf8'), saved)
})
