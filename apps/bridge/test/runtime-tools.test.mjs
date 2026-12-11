import assert from 'node:assert/strict'
import test from 'node:test'
import { OpenCodeError } from '@agent-office/opencode-adapter'
import { runtime } from '../dist/settings-routes.js'

test('runtime prefers live descriptions, keeps historical tools and handles a missing inventory', async () => {
  const observed = [
    { server: 'factory', tool: 'read_lot', description: 'Old description' },
    { server: 'archive', tool: 'lookup', description: 'Historical tool' },
  ]
  const live = { server: 'factory', tool: 'read_lot', description: 'Read a lot' }
  const client = {
    mcp: async () => Object.entries({ factory: 'connected', empty: 'connected', failed: 'failed', secured: 'needs_auth' })
      .map(([name, status]) => ({ name, status: { status } })),
    agents: async () => [],
    models: async () => [],
    config: async () => [],
    inventory: async () => ({ tools: [live, live] }),
  }
  const state = await runtime(client, observed, '/project')
  assert.equal(state.registry, true)
  assert.deepEqual(state.tools, [{ ...live, source: 'live' }, { ...observed[1], source: 'history' }])
  assert.deepEqual(state.mcp, [
    { name: 'factory', status: 'connected' }, { name: 'empty', status: 'connected' },
    { name: 'failed', status: 'failed' }, { name: 'secured', status: 'needs_auth' },
    { name: 'archive', status: 'unknown' },
  ])
  client.inventory = async () => { throw new OpenCodeError(404, 'inventory') }
  const fallback = await runtime(client, observed, '/project')
  assert.equal(fallback.registry, false)
  assert.deepEqual(fallback.tools, observed.map(tool => ({ ...tool, source: 'history' })))
})
