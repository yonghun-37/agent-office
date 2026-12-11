import test from 'node:test'
import assert from 'node:assert/strict'
import { needsFullConfirmation } from '@agent-office/opencode-adapter/permissions-confirm'
import { detectLevel, namedPermissionEffect, reportEditRule, rulesForLevel, setBasicToolEffects, setNamedRules, setToolEffects, syncToolRules } from '@agent-office/opencode-adapter/permissions'

// OpenCode 2.3.x matches case-sensitive wildcards on Linux, with the final space-star optional.
function matches(text, glob) {
  const expr = glob
    .split('*')
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp('^' + expr.replace(/ \.\*$/, '( .*)?') + '$', 's').test(text)
}
const effect = (rules, action, resource = '*') =>
  rules.findLast((r) => matches(action, r.action) && matches(resource, r.resource))?.effect

const tools = [
  { server: 'db.io', tool: 'catalog_search' },
  { server: 'db.io', tool: 'secret', annotations: { readOnlyHint: true } },
  { server: 'db.io', tool: 'read_and_delete', annotations: { readOnlyHint: true } },
  { server: 'db.io', tool: 'get_data', annotations: { readOnlyHint: false } },
  { server: 'db.io', tool: 'records', description: 'Read archived records.' },
  { server: 'db.io', tool: 'cleanup', description: 'Delete archived records.' },
  { server: 'db.io', tool: 'report', description: 'Run one SQLite SELECT for statistics.' },
  { server: 'db.io', tool: 'read_and_save', description: 'Read and save a local file.' },
  { server: 'db.io', tool: 'mixed', description: 'Read and delete archived records.' },
  { server: 'db.io', tool: 'opaque', annotations: { destructiveHint: true } },
  { server: 'db.io', tool: 'save_note', annotations: { destructiveHint: false } },
]

test('lookup allows read tools, rejects contradictory metadata and unknown actions', () => {
  const rules = rulesForLevel('read', tools)
  assert.equal(
    effect(rulesForLevel('read', [{ server: 'db', tool: 'clickhouse_query' }]), 'db_clickhouse_query'),
    'deny',
  )
  for (const action of [
    'read',
    'glob',
    'grep',
    'webfetch',
    'db_io_secret',
    'db_io_catalog_search',
    'db_io_records',
    'db_io_report',
  ])
    assert.equal(effect(rules, action), 'allow', action)
  for (const command of ['pwd', 'ls', 'ls > file', 'git push', 'pwd > file'])
    assert.equal(effect(rules, 'shell', command), 'deny')
  for (const action of [
    'db_io_read_and_delete',
    'db_io_read_and_save',
    'db_io_mixed',
    'db_io_cleanup',
    'db_io_opaque',
    'db_io_get_data',
    'db_io_save_note',
    'db_io_new',
    'edit',
    'shell',
  ])
    assert.equal(effect(rules, action), 'deny', action)
})

test('work allows routine commands and denies named destructive resources and MCP tools', () => {
  const rules = rulesForLevel('work', tools)
  for (const command of ['git status', 'git push', 'git reset --soft HEAD', 'npm test'])
    assert.equal(effect(rules, 'shell', command), 'allow', command)
  for (const command of [
    'rm -rf build',
    'rmdir test',
    '/bin/rm file',
    'sudo rm -rf dir',
    'git push origin main --force',
    'git push -f origin main',
    'git push --force-with-lease',
    'git reset --hard HEAD',
    'git push origin +main',
    'DROP TABLE orders',
    "psql -c 'DROP TABLE orders'",
    'truncate -s 0 file',
    'sqlite3 sample "truncate table t"',
  ])
    assert.equal(effect(rules, 'shell', command), 'deny', command)
  assert.equal(effect(rules, 'edit'), 'allow')
  assert.equal(effect(rules, 'db_io_save_note'), 'allow')
  assert.equal(effect(rules, 'db_io_read_and_delete'), 'deny')
  assert.equal(effect(rules, 'db_io_opaque'), 'deny')
  assert.notEqual(effect(rules, 'db_io_unknown'), 'allow')
})

test('preset detection uses ordered canonical rules, independent of inventory iteration or property order', () => {
  for (const level of ['read', 'work', 'full']) {
    const rules = rulesForLevel(level, tools)
    assert.equal(
      detectLevel(
        rules.map(({ effect, resource, action }) => ({ effect, action, resource })),
        tools.toReversed(),
      ),
      level,
    )
    assert.equal(detectLevel([...rules, { action: 'shell', resource: '*', effect: 'ask' }], tools), 'custom')
  }
  assert.equal(detectLevel([{ ...rulesForLevel('full')[0], extra: true }]), 'custom')
  assert.equal(detectLevel(undefined), 'custom')
  assert.equal(detectLevel([]), 'custom')
  assert.equal(effect(rulesForLevel('full'), 'future_tool'), 'allow')
})

test('sync classifies newly discovered tools and uses the least permissive normalized rule', () => {
  const inventory = [
    { server: 'catalog', tool: 'lookup_lot' },
    { server: 'catalog', tool: 'write_lot' },
    { server: 'catalog', tool: 'unknown' },
    { server: 'db.io', tool: 'query', annotations: { readOnlyHint: true } },
    { server: 'db_io', tool: 'query', annotations: { destructiveHint: true } },
    { server: null, tool: 'read' },
  ]
  for (const [level, write, unknown] of [['read', 'deny', 'deny'], ['work', 'allow', 'ask']]) {
    const base = rulesForLevel(level)
    const synced = syncToolRules(base, inventory)
    assert.deepEqual(synced, [...base,
      { action: 'catalog_lookup_lot', resource: '*', effect: 'allow' },
      { action: 'catalog_unknown', resource: '*', effect: unknown },
      { action: 'catalog_write_lot', resource: '*', effect: write },
      { action: 'db_io_query', resource: '*', effect: 'deny' },
    ])
    assert.equal(detectLevel(synced, inventory), level)
    assert.equal(syncToolRules(synced, inventory.toReversed()), null)
  }
})

test('sync preserves operator effects, offline tools and delegation order', () => {
  const base = rulesForLevel('read')
  const overridden = { action: 'catalog_lookup_lot', resource: '*', effect: 'ask' }
  const offline = { action: 'archive_get', resource: '*', effect: 'allow' }
  const delegates = [
    { action: 'subagent', resource: '*', effect: 'deny' },
    { action: 'subagent', resource: 'worker', effect: 'allow' },
  ]
  const inventory = [{ server: 'catalog', tool: 'lookup_lot' }, { server: 'catalog', tool: 'write_lot' }]
  const synced = syncToolRules([...base, delegates[0], overridden, offline, delegates[1]], inventory)
  assert.deepEqual(synced, [...base, offline, overridden,
    { action: 'catalog_write_lot', resource: '*', effect: 'deny' }, ...delegates])
  assert.equal(syncToolRules(synced, []), null)
})

test('edited tool rules and delegation retain the base level across inventories', () => {
  for (const level of ['read', 'work']) {
    const base = rulesForLevel(level)
    const tool = { action: 'offline_list', resource: '*', effect: 'deny' }
    const delegate = { action: 'subagent', resource: 'worker', effect: 'allow' }
    assert.equal(detectLevel([...base, delegate, tool], tools), level)
    for (const invalid of [
      { ...tool, action: 'offline_*' },
      { ...tool, resource: 'record' },
      { ...tool, action: 'custom_builtin' },
      { ...tool, action: 'task' },
    ]) {
      const inventory = [...tools, { server: null, tool: 'custom_builtin' }]
      assert.equal(detectLevel([...base, invalid], inventory), 'custom')
      assert.equal(syncToolRules([...base, invalid], inventory), null)
    }
  }
})

test('tool edits replace exact rules and still pick up newly connected tools', () => {
  const lookup = { server: 'catalog', tool: 'lookup_lot' }
  const notes = { server: 'catalog', tool: 'find_notes' }
  const base = rulesForLevel('read')
  const delegates = [
    { action: 'subagent', resource: '*', effect: 'deny' },
    { action: 'subagent', resource: 'worker', effect: 'allow' },
  ]
  const original = [...rulesForLevel('read', [lookup]), ...delegates]
  const edited = setToolEffects(original, [lookup, notes], 'ask', [lookup, notes])
  const expected = [
    { action: 'catalog_find_notes', resource: '*', effect: 'ask' },
    { action: 'catalog_lookup_lot', resource: '*', effect: 'ask' },
  ]
  assert.deepEqual(edited, [...base, ...expected, ...delegates])
  assert.equal(effect(original, 'catalog_lookup_lot'), 'allow')
  const inventory = [lookup, notes, { server: 'new.server', tool: 'list_results' }]
  assert.equal(detectLevel(edited, inventory), 'read')
  assert.deepEqual(syncToolRules(edited, inventory), [
    ...base, ...expected, { action: 'new_server_list_results', resource: '*', effect: 'allow' }, ...delegates,
  ])
})

test('tool edits preserve custom rule precedence and skip reserved actions and full presets', () => {
  const lookup = { server: 'catalog', tool: 'lookup_lot' }
  const collision = { server: 'custom', tool: 'builtin' }
  const inventory = [lookup, collision, { server: null, tool: 'custom_builtin' }]
  const exact = { action: 'catalog_lookup_lot', resource: '*', effect: 'deny' }
  const scoped = { action: 'catalog_lookup_lot', resource: 'sample', effect: 'ask' }
  const wildcard = { action: 'catalog_*', resource: '*', effect: 'deny' }
  const edited = setToolEffects([exact, scoped, wildcard], [lookup, collision], 'allow', inventory)
  assert.deepEqual(edited, [scoped, wildcard, { ...exact, effect: 'allow' }])
  const full = rulesForLevel('full')
  assert.deepEqual(setToolEffects(full, [lookup], 'deny', inventory), full)
})

test('the report-only edit grant stays managed during MCP sync and tool edits', () => {
  const grant = { action: 'edit', resource: 'reports/*.html', effect: 'allow' }
  const delegate = { action: 'subagent', resource: 'worker', effect: 'allow' }
  const lookup = { server: 'catalog', tool: 'lookup_lot' }
  const lead = [...rulesForLevel('read'), grant, delegate]
  assert.equal(detectLevel(lead), 'read')
  const synced = syncToolRules(lead, [lookup])
  assert.deepEqual(synced, [...rulesForLevel('read', [lookup]), grant, delegate])
  assert.deepEqual(setToolEffects(synced, [lookup], 'ask', [lookup]), [
    ...rulesForLevel('read'), { action: 'catalog_lookup_lot', resource: '*', effect: 'ask' }, grant, delegate,
  ])
  assert.equal(detectLevel([...rulesForLevel('read'), { ...grant, resource: 'reports/*' }]), 'custom')
})

test('sync skips full permissions, a modified prefix and custom rules', () => {
  const base = rulesForLevel('read')
  const exact = { action: 'catalog_lookup_lot', resource: '*', effect: 'allow' }
  const inventory = [{ server: 'catalog', tool: 'get_name' }]
  for (const rules of [
    undefined, [], rulesForLevel('full'), base.slice(1),
    [{ ...base[0], extra: true }, ...base.slice(1)],
    ...[
      { ...exact, action: 'catalog_*' }, { ...exact, resource: 'lot' },
      { ...exact, action: 'shell', resource: 'custom command' },
      { ...exact, extra: true }, { ...exact, effect: 'invalid' }, null,
    ].map(rule => [...base, rule]),
  ]) assert.equal(syncToolRules(rules, inventory), null)
})

test('confirmation follows the effective full grant even with redundant or superseded raw rules', () => {
  const full = rulesForLevel('full')
  const deny = { action: 'shell', resource: '*', effect: 'deny' }
  assert.equal(needsFullConfirmation(undefined, full), true)
  assert.equal(needsFullConfirmation(full, full), false)
  assert.equal(needsFullConfirmation([], [deny, ...full, { ...deny, effect: 'allow' }]), true)
  assert.equal(needsFullConfirmation([], [...full, deny]), true)
  assert.equal(needsFullConfirmation([...full, deny], [...full, deny, { ...deny, effect: 'allow' }]), true)
})

test('managed skill rules survive MCP discovery and per-tool editing', () => {
  const tools = [{ server: 'catalog', tool: 'search' }, { server: 'catalog', tool: 'delete' }]
  const skill = { action: 'skill', resource: 'work-guide', effect: 'allow' }
  const blocked = { action: 'skill', resource: 'other-*', effect: 'deny' }
  const delegate = { action: 'subagent', resource: 'worker', effect: 'allow' }
  for (const level of ['read', 'work']) {
    const rules = [...rulesForLevel(level), skill, delegate, blocked]
    assert.equal(detectLevel(rules, tools), level)
    const synced = syncToolRules(rules, tools)
    assert.deepEqual(synced.slice(-3), [skill, delegate, blocked])
    const edited = setToolEffects(synced, tools.slice(1), 'ask', tools)
    assert.deepEqual(edited.slice(-3), [skill, delegate, blocked])
    assert.equal(detectLevel(edited, tools), level)
    assert.equal(syncToolRules(edited, tools), null)
  }
  assert.equal(detectLevel([...rulesForLevel('full'), skill, blocked], tools), 'full')
})

test('named checkbox decisions stay exact and ordered after existing wildcard rules', () => {
  const rules = [{ action: 'skill', resource: 'team-*', effect: 'allow' }]
  const narrowed = setNamedRules(rules, 'skill', ['team-secret', 'team-*'], 'deny')
  assert.equal(namedPermissionEffect(narrowed, 'skill', 'team-secret'), 'deny')
  assert.equal(namedPermissionEffect(narrowed, 'skill', 'team-guide'), 'allow')
  const restored = setNamedRules(narrowed, 'skill', ['team-secret'], 'allow')
  assert.equal(restored.length, 2)
  assert.equal(namedPermissionEffect(restored, 'skill', 'team-secret'), 'allow')
})

test('basic tool toggles preserve report-only edits and shell command blocks across multiple edits', () => {
  const original = [...rulesForLevel('read'), reportEditRule]
  const enabled = setBasicToolEffects(original, ['shell', 'edit'], 'allow')
  const disabled = setBasicToolEffects(enabled, ['shell', 'edit'], 'deny')
  const restored = setBasicToolEffects(disabled, ['shell'], 'allow')
  assert.equal(effect(enabled, 'shell', 'ls'), 'allow')
  assert.equal(effect(enabled, 'shell', 'rm file'), 'deny')
  assert.equal(effect(disabled, 'edit', 'notes.md'), 'deny')
  assert.equal(effect(disabled, 'edit', 'reports/notes.html'), 'allow')
  assert.equal(effect(restored, 'shell', 'ls'), 'allow')
  assert.equal(effect(restored, 'shell', 'rm file'), 'deny')
  const inventory = [{ server: 'catalog', tool: 'list_notes' }]
  assert.equal(effect(syncToolRules(restored, inventory), 'catalog_list_notes'), 'allow')
})

test('changing an exact skill rule on the full preset does not reauthorize destructive access', () => {
  const full = rulesForLevel('full')
  const skill = { action: 'skill', resource: 'yield-guide', effect: 'deny' }
  const allowed = [...full, { ...skill, effect: 'allow' }]
  assert.equal(needsFullConfirmation([...full, skill], allowed), false)
  assert.equal(needsFullConfirmation([...rulesForLevel('read'), skill], allowed), true)
})

test('capability switches preserve stored permissions and map destructive tools to confirmation', async () => {
  const { capabilityPolicy, setCapabilityPolicy, toggleToolEffects } = await import('@agent-office/opencode-adapter/permissions')
  const safe = { server: 'plant.lab', tool: 'find_lot' }
  const destructive = { server: 'plant.lab', tool: 'delete_lot' }
  const original = rulesForLevel('read')
  const enabled = toggleToolEffects(original, [safe, destructive], true, [safe, destructive])
  assert.deepEqual(enabled.slice(-2), [
    { action: 'plant_lab_delete_lot', resource: '*', effect: 'ask' },
    { action: 'plant_lab_find_lot', resource: '*', effect: 'allow' },
  ])
  const unrelated = { action: 'provider.use', resource: 'internal', effect: 'deny' }
  const skill = capabilityPolicy('skill', 'guide')
  const tool = capabilityPolicy('tool', safe.tool, safe.server)
  assert.deepEqual(tool, { action: 'tool.use', resource: 'plant_lab_find_lot:*', effect: 'deny' })
  assert.deepEqual(capabilityPolicy('tool', 'write'), { action: 'tool.use', resource: 'edit:*', effect: 'deny' })
  const policies = setCapabilityPolicy([unrelated], [skill, tool], false)
  assert.deepEqual(policies, [unrelated, skill, tool])
  assert.deepEqual(setCapabilityPolicy(policies, [skill, tool], true), [unrelated])
  assert.deepEqual(original, rulesForLevel('read'))
})
