import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { migrateProject } from '../dist/migration.js'
import { parseConfig } from '@agent-office/opencode-adapter/files'
import { assertOffice } from '@agent-office/world'

const source = (path) => readFile(new URL('../../../' + path, import.meta.url), 'utf8')

async function project(t, name = 'opencode/team.example.json') {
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
  await writeFile(join(state, 'activity-map.json'), await source('opencode/activity-map.example.json'))
  return { root, state, team }
}

for (const name of ['opencode/team.example.json', 'opencode/demo/team.demo.json']) {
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
      assert.match(markdown, /permissions:/)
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
  const manifest = JSON.parse(await source('poc/web/public/manifest.json'))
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
