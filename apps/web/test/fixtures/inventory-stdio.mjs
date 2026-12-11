// A standard-input MCP server for discovery tests. This fixture never executes a tool.
import { createInterface } from 'node:readline'

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) continue
  const result = method === 'initialize'
    ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'metrology', version: '1' } }
    : method === 'tools/list'
      ? { tools: process.argv.includes('--empty') ? [] : [
        { name: 'read_measurement', description: '측정값 조회', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
        ...(process.argv.includes('--destructive') ? [
          { name: 'delete_measurement', description: '측정값 삭제', inputSchema: { type: 'object' }, annotations: { destructiveHint: true } },
        ] : []),
      ] }
      : {}
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n')
}
