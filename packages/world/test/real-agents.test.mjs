import assert from 'node:assert/strict'
import test from 'node:test'
import * as world from '../dist/index.js'
import { residentActorIds } from '../dist/scene.js'

const step = { id: 'go', sessionID: 's', kind: 'tool.start', tool: 'clickhouse_query', created: 0 }
test('a starter is unstaffed until native agents are present', () => {
  const empty = world.createDefaultOffice()
  assert.equal(empty.schemaVersion, 4)
  assert.deepEqual(empty.parts[0].memberIds, [])
  assert.deepEqual([...residentActorIds(empty)], [])
  assert.deepEqual(world.createInterpreter(empty).apply(step).assignments, [])
  assert.equal(world.createInterpreter(empty).apply({ ...step, agent: 'builtin' }).assignments[0].actor, 'agent/builtin')

  const office = world.createDefaultOffice(['agent/one', 'agent/two'])
  assert.equal(world.createInterpreter(office).apply(step).assignments[0].actor, 'agent/one')
  office.parts[0].leadAgent = 'agent/two'
  office.activities.terminal.owner = 'agent/one'
  assert.equal(world.createInterpreter(office).apply(step).assignments[0].actor, 'agent/two')
  assert.equal(world.createInterpreter(office).apply({ ...step, agent: 'unknown' }).assignments[0].actor, 'agent/two')
  assert.deepEqual(world.createInterpreter(empty).apply({ ...step, agent: 'unknown' }).assignments, [])
  const literal = world.createDefaultOffice(['agent/one', 'agent/unknown'])
  assert.equal(world.createInterpreter(literal).apply({ ...step, agent: 'unknown' }).assignments[0].actor, 'agent/unknown')
})

test('v3 reconciles memberships, looks, work and desks to the verified roster and preserves furniture', () => {
  const old = world.createDefaultOffice()
  old.schemaVersion = 3
  old.parts[0].memberIds = ['cast/query', 'agent/alice', 'agent/former']
  old.parts[0].leadAgent = 'agent/alice'
  old.avatars = {
    'cast/query': { preset: 'query', displayName: '쿼리 엔지니어' },
    'agent/alice': { displayName: 'Alice' },
    'agent/former': {},
  }
  old.world.items['desk-query'].deskOwner = 'cast/query'
  old.world.items['desk-query'].label = '쿼리 엔지니어 책상'
  old.world.items['desk-research'].deskOwner = 'agent/alice'
  old.activities.terminal.owner = 'cast/query'
  old.activities.library.owner = 'agent/former'
  const office = world.migrateOffice(old, ['agent/bob', 'agent/alice'])
  assert.deepEqual(office.parts[0].memberIds, ['agent/alice', 'agent/bob'])
  assert.deepEqual(office.avatars, { 'agent/alice': { displayName: 'Alice' } })
  assert.equal(office.activities.terminal.owner, undefined)
  assert.equal(office.activities.library.owner, undefined)
  assert.equal(office.world.items['desk-query'].label, '업무 책상')
  assert.deepEqual(Object.keys(office.world.items), Object.keys(old.world.items))
  assert.deepEqual(office.world.items['desk-research'], old.world.items['desk-research'])
  assert.equal(office.world.items['desk-query'].pose[0], old.world.items['desk-query'].pose[0])
  assert.deepEqual([...residentActorIds(office)].sort(), ['agent/alice', 'agent/bob'])
  assert.deepEqual(world.reconcileOfficeAgents(office, ['agent/bob', 'agent/alice']), office)
  assert.equal(old.schemaVersion, 3)

  office.activities.terminal.owner = 'agent/alice'
  const renamed = world.reconcileOfficeAgents(office, ['agent/bob', 'agent/else'], {
    from: 'agent/alice', to: 'agent/else',
  })
  assert.equal(renamed.avatars['agent/else'].displayName, 'Alice')
  assert.equal(renamed.world.items['desk-research'].deskOwner, 'agent/else')
  assert.equal(renamed.parts[0].leadAgent, 'agent/else')
  assert.equal(renamed.activities.terminal.owner, 'agent/else')
  const retired = world.reconcileOfficeAgents(renamed, [])
  assert.deepEqual([...residentActorIds(retired)], [])
  assert.deepEqual(retired.avatars, {})
  assert.equal(retired.parts[0].leadAgent, undefined)
  assert.equal(retired.activities.terminal.owner, undefined)
  assert.ok(retired.world.items['desk-research'])
})

test('legacy team default is a resident and manifest role costumes remain unassigned', () => {
  const office = world.officeFromLegacy({ team: { default_agent: 'investigator', agents: {} } })
  assert.deepEqual([...residentActorIds(office)], ['agent/investigator'])
  assert.equal(office.avatars['agent/investigator'], undefined)
  assert.equal(office.world.items['desk-leader'].deskOwner, 'agent/investigator')
  assert.equal(office.world.items['desk-leader'].label, '업무 책상')
  assert.ok(Object.values(office.activities).every(a => !a.owner))
})

test('migration releases a chair in the member’s own part and preserves an owned legacy desk', () => {
  const old = world.createDefaultOffice()
  const members = ['agent/reader', 'agent/analyst']
  old.schemaVersion = 3
  old.parts[0].memberIds = members
  const chair = old.world.items['desk-leader']
  chair.type = 'loungeChair'
  chair.label = '독서 의자'
  const furniture = structuredClone(chair)
  chair.deskOwner = members[0]
  Object.assign(old.world.items['desk-query'], { type: 'desk', deskOwner: members[1] })

  const next = world.migrateOffice(old, members)
  assert.deepEqual(next.world.items['desk-leader'], furniture)
  assert.deepEqual(next.world.items['desk-query'], old.world.items['desk-query'])
  const assigned = Object.values(next.world.items).filter(item => item.deskOwner === members[0])
  assert.equal(assigned.length, 1)
  assert.equal(assigned[0].type, 'workstation')
  assert.equal(assigned[0].room, next.parts[0].areaId)
})
