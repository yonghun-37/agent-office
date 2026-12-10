import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import tables from './tables.json' with { type: 'json' }

const run = promisify(execFile)
const versions = ['2025-06-18', '2025-03-26', '2025-11-25']

function score(query, text) {
  const terms = new Set(query.toLowerCase().match(/[\p{L}\p{N}_]+/gu))
  return [...terms].filter((term) => text.toLowerCase().includes(term)).length
}

function tool(description, fields, call) {
  const properties = Object.fromEntries(Object.entries(fields).map(([name, type]) => [name, { type }]))
  return {
    description,
    inputSchema: { type: 'object', properties, required: Object.keys(fields), additionalProperties: false },
    call,
  }
}

const tools = {
  catalog: {
    catalog_search: tool(
      'Search synthetic fab table names and descriptions.',
      { query: 'string' },
      ({ query }) => ({
        tables: Object.entries(tables)
          .filter(([fqn, table]) => score(query, fqn + ' ' + table.description))
          .map(([fqn, { description, freshness_hours }]) => ({ fqn, description, freshness_hours })),
      }),
    ),
    catalog_table: tool(
      'Read a synthetic table’s schema, lineage and freshness in hours.',
      { fqn: 'string' },
      ({ fqn }) => {
        const name = fqn.trim().toLowerCase()
        if (!Object.hasOwn(tables, name))
          throw Error('Unknown synthetic table. Use catalog_search to discover table names.')
        const { rows, ...metadata } = tables[name]
        return { fqn: name, ...metadata }
      },
    ),
  },
  clickhouse: {
    clickhouse_query: tool(
      'Query synthetic fab data with one SQLite SELECT on fab.yield_summary or fab.anomaly_mart. Returns up to ten rows.',
      { sql: 'string' },
      async ({ sql }) => {
        if (Buffer.byteLength(sql) > 100000) throw Error('Query is too long.')
        let result
        try {
          const { stdout } = await run(
            process.execPath,
            [fileURLToPath(new URL('./query.mjs', import.meta.url)), sql],
            {
              timeout: 2000,
              killSignal: 'SIGKILL',
              maxBuffer: 1024 * 1024,
            },
          )
          result = JSON.parse(stdout)
        } catch {
          throw Error('Query exceeded the demo resource limit.')
        }
        if (result.error) throw Error(result.error)
        return result
      },
    ),
  },
  docs: {
    doc_search: tool(
      'Search synthetic Korean yield and anomaly guides. top_k must be between 1 and 10.',
      { query: 'string', top_k: 'integer' },
      async ({ query, top_k }) => {
        if (top_k < 1 || top_k > 10) throw Error('top_k must be between 1 and 10.')
        const hits = await Promise.all(
          ['anomaly-codes.md', 'yield-guide.md'].map(async (path) => {
            const text = await readFile(new URL('project/' + path, import.meta.url), 'utf8')
            return { path, text, score: score(query, text) }
          }),
        )
        return {
          hits: hits
            .filter((hit) => hit.score)
            .sort((a, b) => b.score - a.score)
            .slice(0, top_k)
            .map(({ path, text }) => ({ path, text })),
        }
      },
    ),
  },
}

function latency() {
  const seconds =
    process.env.MCP_DEMO_LATENCY === undefined ? 2 + Math.random() * 4 : Number(process.env.MCP_DEMO_LATENCY)
  if (!Number.isFinite(seconds) || seconds < 0)
    throw Error('MCP_DEMO_LATENCY must be a finite, non-negative number of seconds.')
  return seconds * 1000
}

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } })
const content = (isError, text) => ({ isError, content: [{ type: 'text', text }] })

async function demoRpc(server, msg) {
  const id = msg?.id ?? null
  if (!object(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string')
    return rpcError(id, -32600, 'Invalid request')
  if (!Object.hasOwn(msg, 'id')) return null
  const params = msg.params === undefined ? {} : msg.params
  if (!object(params)) return rpcError(id, -32602, 'Invalid params')
  const available = tools[server]
  let result
  switch (msg.method) {
    case 'initialize':
      result = {
        protocolVersion: versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'agent_office_demo_' + server, version: '1' },
      }
      break
    case 'ping':
      result = {}
      break
    case 'tools/list':
      result = {
        tools: Object.entries(available).map(([name, { description, inputSchema }]) => ({
          name,
          description,
          inputSchema,
        })),
      }
      break
    case 'tools/call': {
      if (typeof params.name !== 'string' || !Object.hasOwn(available, params.name))
        return rpcError(id, -32602, 'Unknown tool')
      const { inputSchema, call } = available[params.name]
      const args = params.arguments
      if (
        !object(args) ||
        Object.keys(args).length !== inputSchema.required.length ||
        inputSchema.required.some((k) =>
          inputSchema.properties[k].type === 'integer'
            ? !Number.isInteger(args[k])
            : typeof args[k] !== 'string',
        )
      )
        return rpcError(id, -32602, 'Invalid tool arguments')
      try {
        await sleep(latency())
        result = content(false, JSON.stringify({ synthetic: true, ...(await call(args)) }))
      } catch (error) {
        result = content(true, error.message)
      }
      break
    }
    default:
      return rpcError(id, -32601, 'Method not found')
  }
  return { jsonrpc: '2.0', id, result }
}

export function demoServer() {
  return createServer(async (req, res) => {
    const send = (status, value) => {
      res.writeHead(status, value === undefined ? {} : { 'Content-Type': 'application/json' })
      res.end(value === undefined ? undefined : JSON.stringify(value))
    }
    if (req.method === 'GET' && req.url === '/health') return send(200, { ok: true })
    const route = /^\/(catalog|clickhouse|docs)\/mcp$/.exec(req.url)
    if (!route) return send(404)
    if (req.method !== 'POST') return send(405)
    try {
      const chunks = []
      let length = 0
      for await (const chunk of req) {
        length += chunk.length
        if (length > 1024 * 1024) return send(413)
        chunks.push(chunk)
      }
      const message = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const reply = await demoRpc(route[1], message)
      if (reply === null) return send(202)
      send(200, reply)
    } catch (error) {
      if (error instanceof SyntaxError) return send(200, rpcError(null, -32700, 'Parse error'))
      send(500)
    }
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { port: { type: 'string', default: '8962' } } })
  const port = Number(values.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid demo MCP port')
  demoServer().listen(port, '127.0.0.1')
}
