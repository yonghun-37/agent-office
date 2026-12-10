import test from 'node:test'
import assert from 'node:assert/strict'
import inventory from '../plugin/inventory.mjs'
import plugin from '../plugin/agent-office.mjs'

test('reports hook-only evidence and omits a reused parent ID on OpenCode 2.3.0', async () => {
  const hooks = {},
    emitted = []
  const ctx = {
    mcp: { transform: async (fn) => fn({ list: () => [['fab', {}]] }) },
    tool: {
      hook: async (name, fn) => {
        hooks[name] = fn
      },
      list: async () => [
        { id: 'fab_inspect', description: 'Inspect', options: { codemode: true } },
        { id: 'read', description: 'Read', options: { codemode: false } },
      ],
    },
    rpc: {
      register: async () => ({
        events: {
          emit: async (_, e) => {
            emitted.push(e)
          },
        },
        dispose: async () => {},
      }),
    },
  }
  await plugin.setup(ctx)
  const common = { sessionID: 's', messageID: 'm' }
  const run = (kind, tool, id, more) => hooks['execute.' + kind]({ ...common, tool, id, ...more })
  await run('before', 'execute', 'outer')
  await run('before', 'fab_inspect', 'outer', { input: { secret: 'private' } })
  await run('before', 'read', 'parallel')
  await run('before', 'fab_inspect', 'host-id', { input: { secret: 'private' } })
  await run('after', 'fab_inspect', 'host-id', {
    status: 'completed',
    result: { content: [{ type: 'text', text: 'secret' }] },
  })
  await run('after', 'execute', 'outer', { status: 'completed' })
  assert.deepEqual(
    emitted.map((e) => [e.callID, e.status, e.resultChars]),
    [
      ['host-id', 'started', undefined],
      ['host-id', 'succeeded', 6],
    ],
  )
  assert.ok(!JSON.stringify(emitted).includes('private'))
  assert.ok(!JSON.stringify(emitted).includes('secret'))
})

test('registry returns only boolean MCP permission hints exposed by the host', async () => {
  let list
  const ctx = {
    mcp: { transform: async (fn) => fn({ list: () => [['db', {}]] }) },
    rpc: {
      register: async (_, methods) => {
        list = methods.list
        return {}
      },
    },
    tool: {
      hook: async () => {},
      list: async () => [
        {
          id: 'db_search',
          description: '',
          annotations: { readOnlyHint: true, destructiveHint: false, title: 'private' },
        },
        { id: 'db_old', description: '' },
        { id: 'db_invalid', description: '', annotations: { readOnlyHint: 'true' } },
      ],
    },
  }
  await plugin.setup(ctx)
  const { tools } = await list()
  assert.deepEqual(tools[0].annotations, { readOnlyHint: true, destructiveHint: false })
  assert.ok(!('annotations' in tools[1]))
  assert.ok(!('annotations' in tools[2]))
})

test('inventory-only managed observer lists tools without registering execution hooks', async () => {
  let list
  await inventory.setup({
    mcp: { transform: async fn => fn({ list: () => [['factory', {}]] }) },
    rpc: { register: async (_, methods) => { list = methods.list; return { dispose() {} } } },
    tool: {
      hook: () => assert.fail('inventory does not need execution hooks'),
      list: async () => [{ id: 'factory_scan', description: 'Scan wafers' }],
    },
  })
  assert.deepEqual((await list()).tools, [{ server: 'factory', tool: 'scan', description: 'Scan wafers' }])
})
