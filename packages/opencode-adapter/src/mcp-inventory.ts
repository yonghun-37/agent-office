import type { InventoryTool } from './native-client.js'
import { frames } from './sse.js'

type Fields = Record<string, unknown>
const record = (value: unknown): Fields =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {}

/** Read catalogue metadata from a configured Streamable HTTP endpoint. */
export async function remoteMcpInventory(server: string, url: URL, fetcher = fetch): Promise<InventoryTool[]> {
  const signal = AbortSignal.timeout(4000)
  const headers = new Headers({ 'content-type': 'application/json', accept: 'application/json, text/event-stream' })
  let id = 0
  async function request(method: string, params?: Fields) {
    const requestId = method === 'notifications/initialized' ? undefined : ++id
    const response = await fetcher(url, {
      method: 'POST', headers, signal, redirect: 'error',
      body: JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }),
    })
    if (!response.ok || requestId === undefined) {
      await response.body?.cancel()
      if (!response.ok) throw new Error('MCP inventory response unavailable')
      return {}
    }
    if (method === 'initialize') {
      const session = response.headers.get('mcp-session-id')
      if (session) headers.set('mcp-session-id', session)
    }
    let answer: Fields = {}
    if (response.headers.get('content-type')?.startsWith('text/event-stream')) {
      for await (const frame of frames(response, signal)) {
        if (record(frame).id === requestId) { answer = record(frame); break }
      }
    } else {
      answer = record(await response.json())
    }
    if (answer.id !== requestId || !answer.result || answer.error) throw new Error('Invalid MCP inventory response')
    return record(answer.result)
  }

  try {
    const initialized = await request('initialize', {
      protocolVersion: '2025-11-25',
      clientInfo: { name: 'Agent Office inventory', version: '1' },
      capabilities: {},
    })
    if (typeof initialized.protocolVersion !== 'string') throw new Error('Missing MCP protocol version')
    headers.set('mcp-protocol-version', initialized.protocolVersion)
    await request('notifications/initialized')
    const tools = new Map<string, InventoryTool>()
    let cursor: unknown
    for (let page = 0; page < 20; page++) {
      const result = await request('tools/list', typeof cursor === 'string' ? { cursor } : undefined)
      if (!Array.isArray(result.tools)) throw new Error('Invalid MCP tool list')
      for (const item of result.tools) {
        const { name, description, annotations } = record(item)
        if (typeof name !== 'string' || !name || name.length > 256) continue
        const { readOnlyHint, destructiveHint } = record(annotations)
        tools.set(name, {
          server, tool: name, description: typeof description === 'string' ? description.slice(0, 480) : '',
          annotations: {
            ...(typeof readOnlyHint === 'boolean' && { readOnlyHint }),
            ...(typeof destructiveHint === 'boolean' && { destructiveHint }),
          },
        })
      }
      cursor = result.nextCursor
      if (typeof cursor !== 'string' || !cursor) return [...tools.values()]
    }
    throw new Error('MCP tool list exceeded the pagination limit')
  } finally {
    if (headers.has('mcp-session-id') && !signal.aborted) {
      try {
        const closed = await fetcher(url, { method: 'DELETE', headers, signal, redirect: 'error' })
        await closed.body?.cancel()
      } catch {
        // Some MCP servers do not accept client-initiated session termination.
      }
    }
  }
}
