import assert from 'node:assert/strict'
import test from 'node:test'
import { Group } from 'three'
import { createDefaultOffice, createInterpreter } from '@agent-office/world'
import { People } from '../dist/people.js'

const office = createDefaultOffice(Array.from({ length: 10 }, (_, i) => 'agent/' + i))
const routed = office.parts[1]
const question = { id: 'native-HBM-1', partId: routed.id, startedAt: 1000 }

function residents() {
  const people = new People({ ...office, parts: [] })
  Object.assign(people.office, { parts: office.parts })
  for (const [place, item] of Object.entries(office.world.items)) {
    if (!item.deskOwner) continue
    const home = place + '/' + item.workSpots[0].id
    const object = new Group()
    object.position.set(...people.nav.nodes[home])
    people.actors.set(item.deskOwner, {
      model: { object, tick() {}, setState() {}, setProp() {}, setSuit() {}, getMotion() {}, prepareSuit: () => 'ready' },
      node: home, home, resident: true, desk: true, jobs: [], queue: [], transit: false,
      state: { phase: '대기', suited: false }, current: '', elapsed: 0, idle: 0, yaw: 0,
    })
  }
  people.setTeamQuestion(question)
  return people
}

test('ten residents stagger their preparation by question, avoid overlaps and replay at the same positions', () => {
  const live = residents(), replay = residents(), movers = new Set()
  let lighter = 0, usedMachine = false
  assert.equal(live.actors.size, 10)
  for (let time = 0; time <= 54000; time += 100) {
    const now = question.startedAt + time
    live.update(0.1, false, false, now)
    for (const activity of live.teamActivity) {
      if (activity.motion === 'walk' && time <= 2000) movers.add(activity.actor)
      if (!routed.memberIds.includes(activity.actor)) {
        assert.notEqual(activity.motion, 'walk')
        lighter++
      }
      const item = office.world.items[activity.place]
      if (!item.bay) continue
      assert.ok(routed.lineIds.some(id => office.lines.find(line => line.id === id).bayIds.includes(item.bay)))
      const actor = live.actors.get(activity.actor)
      if (actor.node === activity.place + '/' + item.workSpots[0].id && actor.state.suited) usedMachine = true
    }
    const people = [...live.actors.values()]
    for (const [i, actor] of people.entries()) for (const other of people.slice(i + 1))
      assert.ok(actor.model.object.position.distanceTo(other.model.object.position) >= 0.625, 'time=' + time)
    if ([1900, 7600, 16400, 42400].includes(time)) {
      replay.update(0, true, true, now, false)
      assert.deepEqual(replay.teamActivity, live.teamActivity)
      for (const [id, actor] of live.actors) {
        assert.deepEqual(replay.actors.get(id).model.object.position.toArray(), actor.model.object.position.toArray())
        assert.equal(replay.actors.get(id).state.phase, actor.state.phase)
        assert.equal(replay.actors.get(id).state.place, actor.state.place)
        assert.equal(replay.actors.get(id).state.suited, actor.state.suited)
      }
    }
  }
  assert.deepEqual([...movers].sort(), [...routed.memberIds].sort())
  assert.ok(usedMachine)
  assert.ok(lighter > 0 && lighter < 5 * 540 / 3)
})

test('each dense pod can send every member out when an occupied desk blocks the first route', () => {
  for (const part of office.parts) {
    const people = residents(), movers = new Set()
    people.setTeamQuestion({ ...question, id: 'q5', partId: part.id })
    for (let time = 0; time <= 2000; time += 100) {
      people.update(.1, false, false, question.startedAt + time)
      for (const activity of people.teamActivity) if (activity.motion === 'walk') movers.add(activity.actor)
    }
    assert.deepEqual([...movers].sort(), [...part.memberIds].sort(), part.id)
  }
})

test('a real native job preempts the visual path without teleportation or modifications to the recording', () => {
  const people = residents()
  const time = question.startedAt + 1900
  people.update(0.05, false, false, time)
  const { actor } = people.teamActivity.find(a => a.motion === 'walk')
  const person = people.actors.get(actor), before = person.model.object.position.clone()
  const interpreter = createInterpreter(office)
  const snapshot = interpreter.apply({ id: 'native-call', kind: 'tool.start', created: time, sessionID: 's', agent: actor.slice(6), tool: 'read' })
  const original = structuredClone(snapshot)
  people.sync(snapshot.assignments, false)
  people.update(0.05, false, false, time + 50)
  assert.ok(person.model.object.position.distanceTo(before) <= 0.251)
  assert.equal(people.teamActivity.find(a => a.actor === actor)?.kind, 'work')
  assert.equal(people.workLabel(actor), snapshot.assignments[0].label + ' · read')
  assert.match(people.tooltip(actor), /read$/)
  const preparing = people.teamActivity.find(a => a.kind === 'ambient')
  assert.match(people.tooltip(preparing.actor), /준비 중$/)
  assert.deepEqual(snapshot, original)
  for (const a of people.actors.values()) {
    assert.ok(a.jobs.every(id => original.assignments.some(job => job.id === id)))
    assert.ok(!a.current || original.assignments.some(job => job.id === a.current))
  }
  assert.deepEqual([...people.workingPlaces], [])
})

test('answer tail and disabled setting stop preparation, reduced motion holds actors at their own seats', () => {
  const people = residents()
  people.setTeamQuestion({ ...question, finishedAt: question.startedAt + 2000 })
  for (const elapsed of [1900, 3000]) {
    people.update(0, true, false, question.startedAt + elapsed)
    assert.equal(people.teamActivity.filter(a => routed.memberIds.includes(a.actor)).length, 5)
    for (const detail of people.teamActivity) {
      const actor = people.actors.get(detail.actor)
      assert.equal(detail.motion, 'typing')
      assert.deepEqual(actor.model.object.position.toArray(), people.nav.nodes[actor.home])
    }
  }
  people.update(0, true, false, question.startedAt + 3200)
  assert.deepEqual(people.teamActivity, [])
  people.setTeamQuestion(undefined)
  people.update(0, true, true, question.startedAt + 1900)
  assert.deepEqual(people.teamActivity, [])
})

test('a historic tool that already finished keeps its actor and destination free of preparation on a direct seek', () => {
  const replay = residents()
  const time = question.startedAt + 1800
  replay.update(0, true, true, time)
  const [worker, observer] = replay.teamActivity.filter(a => a.motion === 'walk')
  const place = observer.place, spot = place + '/' + office.world.items[place].workSpots[0].id
  const job = { actor: worker.actor, id: 'native-job', status: 'succeeded', place, spot, tour: [place], motion: 'nod_yes' }
  replay.setTeamQuestion({ ...question, workIds: [job.id] })
  replay.sync([job], true)
  replay.update(0, true, true, time + 6000)
  assert.ok(!replay.teamActivity.some(a => a.actor === worker.actor))
  const fallback = replay.teamActivity.find(a => a.actor === observer.actor)
  assert.ok(fallback && office.world.items[fallback.place].deskOwner === observer.actor)
  assert.equal(fallback.motion, 'typing')
  replay.setTeamQuestion(question)
  replay.sync([], true)
  replay.update(0, true, true, time)
  assert.ok(replay.teamActivity.some(a => a.actor === worker.actor && a.kind === 'ambient'))
})

test('the display switch suppresses both preparation and idle excursions while leaving native work visible', () => {
  const people = residents()
  people.office.display = { ...office.display, teamActivity: false }
  people.update(43, false, false, question.startedAt + 43000)
  assert.deepEqual(people.teamActivity, [])
  for (const actor of people.actors.values()) assert.equal(actor.queue.length, 0)
  const [id, actor] = [...people.actors][0]
  people.sync([{ id: 'work', actor: id, status: 'running', place: actor.home.split('/')[0],
    spot: actor.home, tour: [], motion: 'typing', label: '조회' }], false)
  people.update(0.01, false, false, question.startedAt + 43010)
  assert.deepEqual(people.teamActivity.map(a => a.kind), ['work'])
  assert.equal(people.workLabel(id), '조회')
})
