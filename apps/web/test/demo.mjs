import { startDemo as startIsolatedDemo } from '../../../scripts/viewer-demo.mjs'

export function lineQuery(_prompt, names) {
  const name = names.find(name => name?.includes('clickhouse_query'))
  const sql = 'SELECT 1 AS line_id'
  return name ? { name, args: { sql } } :
    { name: 'execute', args: { code: 'return await tools.plant_clickhouse.clickhouse_query({sql:"' + sql + '"})' } }
}

export function startDemo(adminPassword, options = {}) {
  return startIsolatedDemo(adminPassword, {
    partTeams: false, ephemeral: true, staticDir: process.env.AGENT_OFFICE_TEST_WEB_DIR,
    toolDelayMs: 100, ...options,
  })
}
