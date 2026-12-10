import test from 'node:test'
import assert from 'node:assert/strict'
import { needsFullConfirmation } from '@agent-office/opencode-adapter/permissions-confirm'
import { detectLevel, rulesForLevel } from '@agent-office/opencode-adapter/permissions'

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

test('confirmation follows the effective full grant even with redundant or superseded raw rules', () => {
  const full = rulesForLevel('full')
  const deny = { action: 'shell', resource: '*', effect: 'deny' }
  assert.equal(needsFullConfirmation(undefined, full), true)
  assert.equal(needsFullConfirmation(full, full), false)
  assert.equal(needsFullConfirmation([], [deny, ...full, { ...deny, effect: 'allow' }]), true)
  assert.equal(needsFullConfirmation([], [...full, deny]), true)
  assert.equal(needsFullConfirmation([...full, deny], [...full, deny, { ...deny, effect: 'allow' }]), true)
})
