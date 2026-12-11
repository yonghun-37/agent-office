import { startDemo as startIsolatedDemo } from '../../../scripts/viewer-demo.mjs'

// Existing settings, migration and single-actor scenarios start from the original two-agent project.
// Workspace suites run serially and share the reserved test ports.
const testPorts = { upstream: 9060, model: 9061, mcp: 9062, readOnly: 9063, bridge: 9069 }

export function lineQuery(_prompt, names) {
  const name = names.find(name => name?.includes('clickhouse_query'))
  const sql = 'SELECT 1 AS line_id'
  return name ? { name, args: { sql } } :
    { name: 'execute', args: { code: 'return await tools.plant_clickhouse.clickhouse_query({sql:"' + sql + '"})' } }
}

export function startDemo(adminPassword, options = {}) {
  return startIsolatedDemo(adminPassword, { partTeams: false, ...options, testPorts: options.testPorts ?? testPorts })
}
