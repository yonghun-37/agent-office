import test from 'node:test'
import assert from 'node:assert/strict'
import {
  providerDraft,
  providerEdits,
  modelChoices,
  mcpDraft,
  mcpEdits,
  allows,
  agentDraft,
  agentEdits,
  nativeModel,
  expandPrompt,
  officeAssignment,
  validateId,
} from '../src/runtime-forms.ts'

test('provider form edits one model switch without replacing its metadata or stored credential', () => {
  const source = {
    name: 'Lab',
    settings: { baseURL: 'https://lab.example/v1', apiKey: '[redacted]' },
    models: { a: { name: 'Alpha', limit: { context: 8192 } } },
  }
  const draft = providerDraft('lab', source)
  draft.models[0].enabled = false
  assert.deepEqual(providerEdits(draft, source), [
    { path: ['providers', 'lab', 'models', 'a', 'disabled'], value: true },
  ])
  assert.deepEqual(
    modelChoices({ providers: { lab: { models: { a: {}, b: { disabled: true } } } } }, [
      { id: 'b', providerID: 'lab' },
      { id: 'c', providerID: 'other' },
    ]),
    ['lab/a', 'other/c'],
  )
  assert.throws(() => validateId('__proto__'), /ID/)
})

test('MCP form leaves existing masked arguments untouched on toggle and retains argv boundaries', () => {
  const source = { type: 'local', command: ['tool', '[redacted]'], disabled: true }
  const draft = mcpDraft('demo', source)
  draft.enabled = true
  assert.deepEqual(mcpEdits(draft, source), [{ path: ['mcp', 'servers', 'demo', 'disabled'], value: false }])
  draft.command = 'tool\nfile with spaces'
  assert.deepEqual(mcpEdits(draft, source)[0], {
    path: ['mcp', 'servers', 'demo', 'command'],
    value: ['tool', 'file with spaces'],
  })
})

test('tool summaries follow the last matching native wildcard or scoped permission', () => {
  const rules = [
    { action: '*', resource: '*', effect: 'deny' },
    { action: 'lab_*', resource: '*', effect: 'allow' },
    { action: 'read', resource: 'private/*', effect: 'deny' },
  ]
  const next = [...rules, { action: 'lab_search', resource: '*', effect: 'deny' }]
  assert.equal(allows(next, 'lab_search'), false)
  assert.equal(allows(next, 'lab_scan'), true)
})

test('agent form preserves unknown fields, omits inherited model and edits nested temperature', () => {
  const source = {
    mode: 'subagent',
    description: 'QA',
    model: 'p/m',
    request: { body: { top_p: 0.9 } },
    steps: 12,
  }
  const draft = agentDraft('qa', source, 'hello')
  draft.model = ''
  draft.temperature = '0.2'
  assert.deepEqual(agentEdits(draft, source), [
    { path: ['model'], remove: true },
    { path: ['request', 'body', 'temperature'], value: 0.2 },
  ])
  assert.equal(nativeModel({ providerID: 'lab', model: 'foo/bar', variant: 'fast' }), 'lab/foo/bar#fast')
  assert.equal(
    expandPrompt('{{team}}: {{tools}} / {{activities}}', {
      team: 'Fab',
      tools: 'lab_scan',
      activities: '조사',
    }),
    'Fab: lab_scan / 조사',
  )
})

test('agent office assignment moves a desk and keeps custom avatar parts', () => {
  const office = {
    world: {
      rooms: { work: { kind: 'work', podSeats: 1 } },
      items: { d1: { room: 'work', deskOwner: 'agent/qa' }, d2: { room: 'work' } },
    },
    avatars: { 'agent/qa': { parts: { hair: 'bold' }, legacySuit: 'legacy', recolor: { accent: '#aabbcc' } } },
  }
  const next = officeAssignment(office, 'agent/qa', {
    displayName: '분석',
    preset: 'generic',
    gowning: 'gown_check',
    desk: 'd2',
  })
  assert.equal(next.world.items.d1.deskOwner, undefined)
  assert.equal(next.world.items.d2.deskOwner, 'agent/qa')
  assert.equal(next.world.rooms.work.podSeats, 'custom')
  assert.equal(next.avatars['agent/qa'].parts.hair, 'bold')
  assert.equal(next.avatars['agent/qa'].legacySuit, 'legacy')
  assert.deepEqual(next.avatars['agent/qa'].recolor, { accent: '#aabbcc' })
  assert.equal(office.world.items.d1.deskOwner, 'agent/qa')
})

test('editing a permission keeps neighboring JSONC and Markdown rule nodes in place', async () => {
  const { permissionEdits } = await import('../src/runtime-forms.ts')
  const old = [
    { action: 'read', resource: '*', effect: 'allow' },
    { action: 'bash', resource: '*', effect: 'ask' },
  ]
  assert.deepEqual(permissionEdits(old, [old[0], { ...old[1], effect: 'deny' }]), [
    { path: ['permissions', 1, 'effect'], value: 'deny' },
  ])
  assert.deepEqual(permissionEdits(old, [...old, { action: 'edit', resource: '*', effect: 'ask' }]), [
    { path: ['permissions', 2], value: { action: 'edit', resource: '*', effect: 'ask' } },
  ])
  assert.deepEqual(permissionEdits(old, []), [
    { path: ['permissions', 1], remove: true },
    { path: ['permissions', 0], remove: true },
  ])
})

test('switching MCP transport removes incompatible settings and keeps untouched masked env values', () => {
  const source = {
    type: 'remote',
    url: 'https://lab.example/mcp',
    headers: { Authorization: '[redacted]' },
    oauth: false,
  }
  const draft = {
    ...mcpDraft('lab', source),
    type: 'local',
    command: 'python\nserver script.py',
    environment: 'LAB_TOKEN={env:LAB_TOKEN}',
  }
  const edits = mcpEdits(draft, source)
  assert.deepEqual(
    edits
      .filter((e) => e.remove)
      .map((e) => e.path.at(-1))
      .sort(),
    ['headers', 'oauth', 'url'],
  )
  assert.deepEqual(edits.find((e) => e.path.at(-1) === 'LAB_TOKEN').value, '{env:LAB_TOKEN}')
  const local = { type: 'local', command: ['server'], environment: { KEY: '[redacted]' } }
  const editing = mcpDraft('lab', local)
  editing.environment += '\nOTHER={env:OTHER}'
  assert.deepEqual(mcpEdits(editing, local), [
    { path: ['mcp', 'servers', 'lab', 'environment', 'OTHER'], value: '{env:OTHER}' },
  ])
})

test('replacing a custom rule with a level also removes fields absent from the preset', async () => {
  const { permissionEdits } = await import('../src/runtime-forms.ts')
  const custom = [{ action: '*', resource: '*', effect: 'allow', futureField: true }]
  assert.deepEqual(permissionEdits(custom, [{ action: '*', resource: '*', effect: 'allow' }]), [
    { path: ['permissions', 0, 'futureField'], remove: true },
  ])
  assert.deepEqual(permissionEdits(custom, custom), [])
})
