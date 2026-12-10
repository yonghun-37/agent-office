import assert from 'node:assert/strict'
import test from 'node:test'
import { Group } from 'three'
import { createDefaultOffice, deriveNavigation, repairShowerGates } from '@agent-office/world'
import { People } from '../dist/people.js'

function twoShowers() {
  const office = createDefaultOffice()
  const spot = (id, x, use) => ({ id, offset: [x, 0, 0], yawDeg: 0, use })
  const item = (room, x, z, workSpots) => ({
    room, pose: [x, 0, z, 0], type: 'marker', tags: [], capabilities: [], workSpots,
  })
  office.world = {
    rooms: {
      office: { kind: 'office', bounds: [-8, -8, 0, 8] },
      cleanroom: { kind: 'cleanroom', bounds: [0, -8, 8, 8] },
    },
    walls: {}, bays: {}, items: {},
  }
  for (const [name, z] of [['north', -4], ['south', 4]]) {
    office.world.items[name] = {
      ...item('office', 0, z, [spot('street', -1.4, 'entry'), spot('fab', 1.4, 'exit')]),
      type: 'airlock', capabilities: ['gown'],
    }
    office.world.items[name + '-home'] = item('office', -5, z, [spot('work', 0, 'work')])
    office.world.items[name + '-tool'] = item('cleanroom', 5, z, [spot('work', 0, 'work')])
  }
  return office
}

test('office errands and unbadged arrivals stay on their side of an edited pair of showers', () => {
  const office = twoShowers()
  office.world.walls.divider = { room: 'office', kind: 'wall', from: [-7.5, 0], to: [0, 0], openings: [] }
  const nav = deriveNavigation(office)
  assert.ok(nav.route('north/street', 'south/street').includes('north/fab'))
  for (const from of ['north/street', 'entrance/outside']) {
    const to = from === 'north/street' ? 'south/street' : 'north/street'
    const path = nav.route(from, to, false)
    assert.equal(path.at(-1), to)
    assert.ok(!path.includes('north/fab') && !path.includes('south/fab'))
  }
  assert.deepEqual(nav.route('north/street', 'north/fab', false), [])
})

test('two edited showers run independently and a second user waits until their chamber clears', () => {
  const { office } = repairShowerGates(twoShowers())
  const people = new People(office)
  const jobs = []
  const wardrobe = new Map()
  for (const [person, lane] of [['agent/a', 'north'], ['agent/b', 'south'], ['agent/c', 'north']]) {
    const home = lane + '-home/work'
    const object = new Group()
    object.position.set(...office.world.items[lane + '-home'].pose.slice(0, 3))
    people.actors.set(person, {
      home, node: home, yaw: 0, resident: true, desk: false, transit: false,
      queue: [], jobs: [], current: '', elapsed: 0, idle: 0, state: { phase: '대기', suited: false },
      model: {
        object, tick() {}, setState() {}, setProp() {}, prepareSuit: () => 'ready',
        getMotion: () => ({ clip: { duration: 1 }, suitSwapFrame: 12 }),
        setSuit: suited => wardrobe.set(person, suited),
      },
    })
    jobs.push({
      id: person, actor: person, place: lane + '-tool', spot: lane + '-tool/work', tour: [],
      status: 'succeeded', gowning: { gown: 'gown', ungown: 'degown', entryShower: 'rinse', exitShower: 'rinse' },
    })
  }
  people.sync(jobs, false)
  let simultaneouslySpraying = false, waited = false
  const crossed = new Set(), scanned = new Set()
  for (let frame = 0; frame < 650; frame++) {
    const active = people.update(0.05, false)
    simultaneouslySpraying ||= ['north', 'south'].every(lock => active.get(lock)?.phase === 'shower')
    for (const [id, actor] of people.actors) {
      if (actor.state.phase === '출입 대기') waited = true
      if (actor.state.phase === '출입증 확인') {
        const side = actor.state.suited ? 'exit' : 'entry'
        if (people.openGates?.has(actor.state.place + '-gate-' + side)) scanned.add(id + '/' + side)
      }
      if (!['inner-entry', 'outer-exit'].includes(actor.state.phase)) continue
      assert.ok(['north', 'south'].includes(actor.state.place))
      const suited = actor.state.phase === 'inner-entry'
      assert.equal(actor.state.suited, suited)
      assert.equal(wardrobe.get(id), suited)
      crossed.add(id + '/' + actor.state.phase)
    }
    for (const lock of ['north', 'south']) {
      const inside = [...people.actors.values()].filter(actor =>
        actor.state.place === lock && actor.state.phase !== '출입 대기')
      assert.ok(inside.length <= 1, lock + ' holds a single user')
    }
  }
  assert.equal(scanned.size, 6, 'the office and fab readers open after each approaching user scans')
  assert.ok(simultaneouslySpraying)
  assert.ok(waited)
  assert.equal(crossed.size, 6, 'all three users cross both doors in both directions')
})

test('retired cast keys and the user never spawn a scene character from history or speech', () => {
  const people = new People(createDefaultOffice())
  const obsolete = ['cast/leader', 'user']
  people.showReplayActors(new Set(obsolete))
  for (const actor of obsolete) {
    people.speaker(actor, Date.now())
    people.sync([{id: actor, actor, spot: 'desk-query/operator', status: 'running'}], false)
  }
  assert.deepEqual([...people.actors.keys()], [])
})
