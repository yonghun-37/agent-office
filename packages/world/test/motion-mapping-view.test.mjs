import test from 'node:test'
import assert from 'node:assert/strict'
import { createDefaultOffice } from '../dist/index.js'
import { mergeMotionTools, motionMappingView, setMotionCard } from '../dist/scene.js'

const tool = { server: 'workflow', tool: 'catalog_search', description: '' }

test('the mapping view follows the tool, server and legacy rules and shows missing places', () => {
  const office = createDefaultOffice(['agent/resident'])
  assert.equal(motionMappingView(office, tool).status, 'recommended')
  assert.equal(motionMappingView(office, { ...tool, tool: 'raw' }).status, 'unassigned')
  assert.equal(motionMappingView(office, tool).route, '자기 자리')

  setMotionCard(office, { server: tool.server }, 'catalog')
  const inherited = motionMappingView(office, tool)
  assert.equal(inherited.mapping.source, 'server')
  assert.equal(inherited.status, 'ok')
  assert.equal(inherited.route, '자기 자리 → ' + office.world.items['resource-catalog'].label)

  setMotionCard(office, tool, 'document')
  office.world.items['resource-library'].workSpots = []
  const missing = motionMappingView(office, tool)
  assert.equal(missing.mapping.source, 'override')
  assert.equal(missing.status, 'missing')
  assert.equal(missing.route, '자기 자리')

  const legacy = motionMappingView(office, { ...tool, server: 'plant_catalog' })
  assert.equal(legacy.mapping.source, 'legacy')
  assert.equal(legacy.route, inherited.route)
})

test('the query route names the desk, terminal and the caller’s production line', () => {
  const office = createDefaultOffice(['agent/resident'])
  setMotionCard(office, tool, 'query')
  const query = motionMappingView(office, tool)
  const terminal = office.world.items['instrument-terminal']
  const line = office.lines.find(line => line.id === 'cpkg')
  assert.equal(query.route, ['자기 자리', terminal.label, line.name + ' 라인'].join(' → '))
  assert.equal(query.status, 'ok')
  assert.equal(query.stops.length, 3)
  terminal.workSpots = []
  assert.equal(motionMappingView(office, tool).status, 'missing')
  assert.equal(motionMappingView(office, tool).route, '자기 자리')
})

test('motion tools prefer live inventory and retain historical tools and built-ins', () => {
  const live = { ...tool, source: 'live', description: 'live description' }
  const serverHistory = { server: 'workflow', tool: 'old_tool' }
  const nativeHistory = { server: '', tool: 'execute' }
  const tools = mergeMotionTools([{ ...live, source: 'history' }, live], [tool, serverHistory, nativeHistory])
  assert.deepEqual(tools.find(row => row.tool === tool.tool && row.server === tool.server), live)
  assert.deepEqual(tools.find(row => row.tool === 'old_tool'), { ...serverHistory, description: '', source: 'history' })
  assert.equal(tools.find(row => row.tool === 'execute').server, null)
  const fallback = mergeMotionTools([], [tool, nativeHistory])
  assert.equal(fallback.find(row => row.tool === tool.tool).source, 'history')
  assert.equal(fallback.find(row => row.tool === 'read').source, 'builtin')
  assert.ok(mergeMotionTools([], []).some(row => row.tool === 'shell'))
})

test('an explicit workstation is a work destination and an unmapped tool uses the caller’s own desk', () => {
  const office = createDefaultOffice(['agent/resident'])
  const workstation = Object.values(office.world.items).find(item => item.deskOwner === 'agent/resident')
  office.world.items.sharedWorkstation = { ...workstation, deskOwner: undefined, label: '공용 단말' }
  setMotionCard(office, tool, 'document')
  office.activities['motion-document'].main = 'sharedWorkstation'
  const view = motionMappingView(office, tool)
  assert.equal(view.route, '자기 자리 → 공용 단말')
  assert.equal(view.status, 'ok')
  assert.deepEqual(view.stops, [['item:sharedWorkstation', '공용 단말']])

  for (const item of Object.values(office.world.items)) {
    if (!item.deskOwner && ['desk', 'workstation'].includes(item.type)) item.visitable = false
  }
  assert.equal(motionMappingView(office, { ...tool, tool: 'raw' }).route, '자기 자리')
})
