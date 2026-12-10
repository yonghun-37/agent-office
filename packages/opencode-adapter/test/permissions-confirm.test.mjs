import assert from 'node:assert/strict'
import test from 'node:test'
import { needsFullConfirmation as needs } from '@agent-office/opencode-adapter/permissions-confirm'
import { rulesForLevel } from '@agent-office/opencode-adapter/permissions'

const rule = (action, resource, effect) => ({ action, resource, effect })

test('native grant detection checks ordered raw rules and inherited protections', () => {
  const fallback = rule('*', '*', 'allow')
  const unrelated = rule('webfetch', '*', 'ask')
  const remove = rule('shell', 'rm *', 'deny')
  const destroy = rule('catalog_delete_record', '*', 'allow')
  assert.equal(needs(undefined, [fallback, unrelated]), true)
  assert.equal(needs([fallback, remove], [remove, fallback]), true)
  assert.equal(needs([remove], []), true)
  assert.equal(needs(undefined, [destroy]), true)
  assert.equal(needs([destroy], [destroy, unrelated]), false)
  assert.equal(needs([destroy], []), false)
  assert.equal(needs([fallback], [destroy]), false)
  assert.equal(needs(undefined, [rule('shell', 'run_project_script', 'allow')]), true)
  assert.equal(needs(undefined, [rule('edit', '*', 'allow')]), true)
  assert.equal(needs(undefined, [rule('shell', 'git push origin main --force', 'allow')]), true)
  assert.equal(needs(undefined, [rule('shell', '{env:NATIVE_SCOPE}', 'allow')]), true)
})

test('safe presets work without a confirmation and changing individual delete protections requires one', () => {
  const tools = [
    { server: 'catalog', tool: 'search_catalog' },
    { server: 'db', tool: 'write_rows', annotations: { destructiveHint: false } },
    { server: 'db', tool: 'opaque', annotations: { destructiveHint: true } },
    { server: 'db', tool: 'delete_record' },
  ]
  const read = rulesForLevel('read', tools)
  const work = rulesForLevel('work', tools)
  assert.equal(needs(undefined, read), false)
  assert.equal(needs(read, work, tools), false)
  assert.equal(needs(work, read), false)
  assert.equal(needs(work, undefined, tools), true)
  assert.equal(needs(work, [...work, rule('db_opaque', '*', 'allow')], tools), true)
  for (const restricted of work.filter((row) => row.effect === 'deny' && row.action === 'shell')) {
    assert.equal(
      needs(
        work,
        work.filter((r) => r !== restricted),
      ),
      true,
      restricted.resource,
    )
  }
})
