// A standard-input MCP server with one discoverable tool. This fixture never executes a tool.
import { createInterface } from 'node:readline'

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) continue
  const result = method === 'initialize'
    ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'metrology', version: '1' } }
    : method === 'tools/list'
      ? { tools: process.argv.includes('--empty') ? [] : [
        { name: 'read_measurement', description: '측정값 조회', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
      ] }
      : {}
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n')
}
