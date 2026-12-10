import assert from 'node:assert/strict'
import { once } from 'node:events'
import { after, before, test } from 'node:test'
import { demoServer } from './mcp-demo.mjs'

const base = 'http://127.0.0.1:8964'
let server
const latency = process.env.MCP_DEMO_LATENCY

before(async () => {
  process.env.MCP_DEMO_LATENCY = '0'
  server = demoServer()
  server.listen(8964, '127.0.0.1')
  await once(server, 'listening')
})
after(async () => {
  if (latency === undefined) delete process.env.MCP_DEMO_LATENCY
  else process.env.MCP_DEMO_LATENCY = latency
  if (server?.listening) await new Promise((done) => server.close(done))
})

const post = (service, body) =>
  fetch(base + '/' + service + '/mcp', {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/json' },
  })
const rpc = async (server, method, params = {}) =>
  (await post(server, JSON.stringify({ jsonrpc: '2.0', id: 12, method, params }))).json()
const call = async (server, name, args) => (await rpc(server, 'tools/call', { name, arguments: args })).result
async function output(server, name, args) {
  const result = await call(server, name, args)
  assert.equal(result.isError, false, result.content[0].text)
  const value = JSON.parse(result.content[0].text)
  assert.equal(value.synthetic, true)
  return value
}

test('negotiates MCP, accepts notifications and distinguishes transport and protocol failures', async () => {
  const init = await rpc('catalog', 'initialize', { protocolVersion: '2025-11-25' })
  assert.equal(init.id, 12)
  assert.equal(init.result.protocolVersion, '2025-11-25')
  assert.deepEqual(init.result.capabilities.tools, {})
  assert.deepEqual((await rpc('catalog', 'ping')).result, {})
  const notification = await post(
    'catalog',
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  )
  assert.equal(notification.status, 202)
  assert.equal(await notification.text(), '')
  assert.equal((await fetch(base + '/catalog/mcp')).status, 405)
  assert.equal((await fetch(base + '/health')).status, 200)
  assert.equal((await (await post('catalog', '{')).json()).error.code, -32700)
  assert.equal((await (await post('catalog', 'null')).json()).error.code, -32600)
  assert.equal((await rpc('catalog', 'unknown')).error.code, -32601)
})

test('each endpoint lists only its own tools and rejects malformed arguments', async () => {
  for (const [service, names] of Object.entries({
    catalog: ['catalog_search', 'catalog_table'],
    clickhouse: ['clickhouse_query'],
    docs: ['doc_search'],
  })) {
    const { tools } = (await rpc(service, 'tools/list')).result
    assert.deepEqual(
      tools.map((tool) => tool.name),
      names,
    )
    assert.ok(
      tools.every((tool) => tool.inputSchema.required.length && !tool.inputSchema.additionalProperties),
    )
  }
  for (const params of [
    { name: 'catalog_table' },
    { name: 'doc_search', arguments: { query: 'yield', top_k: true } },
    { name: 'doc_search', arguments: { query: 'yield', top_k: 1, extra: true } },
  ])
    assert.equal((await rpc('docs', 'tools/call', params)).error.code, -32602)
})

test('discovers a synthetic catalog with data freshness and lineage', async () => {
  assert.ok(
    (await output('catalog', 'catalog_search', { query: '수율' })).tables.some(
      (t) => t.fqn === 'fab.yield_summary',
    ),
  )
  assert.deepEqual((await output('catalog', 'catalog_search', { query: 'nonexistent' })).tables, [])
  const table = await output('catalog', 'catalog_table', { fqn: 'fab.anomaly_mart' })
  assert.ok(table.freshness_hours > 24 && table.schema.anomaly_code && table.lineage.length)
})

test('aggregates read-only data and bounds the number of returned rows', async () => {
  const result = await output('clickhouse', 'clickhouse_query', {
    sql: "SELECT 100.0 * sum(pass_units) / sum(tested_units) AS yield_pct FROM fab.yield_summary WHERE observed_date = '2026-12-08';",
  })
  assert.deepEqual(result.rows, [{ yield_pct: 99.1 }])
  assert.equal(result.truncated, false)
  const many = await output('clickhouse', 'clickhouse_query', {
    sql: 'SELECT 1 FROM fab.yield_summary a, fab.yield_summary b, fab.yield_summary c',
  })
  assert.equal(many.rows.length, 10)
  assert.equal(many.truncated, true)
})

test('rejects writes and multiple statements while preserving quoted semicolons', async () => {
  for (const sql of ['DELETE FROM fab.yield_summary', 'SELECT 1; DELETE FROM fab.yield_summary'])
    assert.equal((await call('clickhouse', 'clickhouse_query', { sql })).isError, true)
  assert.deepEqual((await output('clickhouse', 'clickhouse_query', { sql: "SELECT ';' AS mark;" })).rows, [
    { mark: ';' },
  ])
})

test('ranks matching Korean guides and honors top_k', async () => {
  const { hits } = await output('docs', 'doc_search', { query: '이상 코드', top_k: 1 })
  assert.deepEqual(
    hits.map((hit) => hit.path),
    ['anomaly-codes.md'],
  )
  assert.match(hits[0].text, /DEMO-YIELD-LOW/)
  assert.equal((await call('docs', 'doc_search', { query: '수율', top_k: 0 })).isError, true)
})

test('applies the configured demo latency', async () => {
  process.env.MCP_DEMO_LATENCY = '0.04'
  try {
    const start = performance.now()
    await output('catalog', 'catalog_search', { query: 'yield' })
    assert.ok(performance.now() - start >= 39)
  } finally {
    process.env.MCP_DEMO_LATENCY = '0'
  }
})
