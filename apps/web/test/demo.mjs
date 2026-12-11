import { startDemo as startIsolatedDemo } from '../../../scripts/viewer-demo.mjs'

export function lineQuery(_prompt, names) {
  const name = names.find(name => name?.includes('clickhouse_query'))
  const sql = 'SELECT 1 AS line_id'
  return name ? { name, args: { sql } } :
    { name: 'execute', args: { code: 'return await tools.plant_clickhouse.clickhouse_query({sql:"' + sql + '"})' } }
}

export async function startDemo(adminPassword, { routingMode, ...options } = {}) {
  const demo = await startIsolatedDemo(adminPassword, {
    partTeams: false, ephemeral: true, staticDir: process.env.AGENT_OFFICE_TEST_WEB_DIR,
    toolDelayMs: 100, ...options,
  })
  if (!routingMode) return demo
  try {
    const endpoint = demo.url + '/api/office'
    const original = await fetch(endpoint)
    if (!original.ok) throw new Error('Demo office: ' + original.status)
    const office = await original.json()
    office.routing.mode = routingMode
    const saved = await fetch(endpoint, {
      method: 'PUT',
      headers: { authorization: 'Bearer ' + adminPassword, 'content-type': 'application/json', 'if-match': original.headers.get('etag') },
      body: JSON.stringify(office),
    })
    if (!saved.ok) throw new Error('Demo routing mode: ' + await saved.text())
    return demo
  } catch (error) {
    await demo.close()
    throw error
  }
}
