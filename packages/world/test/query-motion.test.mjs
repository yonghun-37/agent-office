import assert from 'node:assert/strict'
import test from 'node:test'
import { createDefaultOffice, createInterpreter } from '../dist/index.js'
import { placeMotion, setMotionCard } from '../dist/scene.js'

function events(number, created, extra = {}) {
  const row = { sessionID: 's', agent: 'worker', server: 'plant_clickhouse', tool: 'clickhouse_query', stepId: String(number), ...extra }
  return ['tool.start', 'tool.end'].map((kind, i) => ({ ...row, id: number + kind, kind, created: created + i }))
}

for (const savedCard of [false, true]) test('short queries, one fab visit, balanced follow-ups and idle reset (card=' + savedCard + ')', () => {
  const o = createDefaultOffice(['agent/worker'])
  if (savedCard) setMotionCard(o, { server: 'plant_clickhouse' }, 'query')
  const stream = [0, 5000, 10000, 13000, 16000, 46001].flatMap((time, i) => events(i, time))
  const interpreter = createInterpreter(o)
  for (const event of stream) interpreter.apply(event)
  const snap = interpreter.snapshot()
  const [a,b,c,d,e,f] = snap.assignments
  assert.equal(o.world.items[a.place].deskOwner, 'agent/worker')
  assert.equal(a.place, b.place)
  assert.equal(a.gowning, undefined)
  assert.equal(a.workMotions[a.place], 'typing')
  assert.equal(o.world.items[c.place].type, 'queryTool')
  assert.equal(c.workMotions[c.place], 'typing')
  assert.ok(c.gowning)
  assert.equal(d.fabSession, c.fabSession)
  assert.equal(e.fabSession, c.fabSession)
  assert.notEqual(d.place, e.place)
  const bays = o.lines.find(l => l.id === o.parts[0].lineIds[0]).bayIds
  assert.ok([d,e].every(job => bays.includes(o.world.items[job.place].bay)))
  assert.match(d.workMotions[d.place], /read_screen|inspect|clipboard|point/)
  assert.equal(e.returnAt, 46001)
  assert.equal(f.place, a.place)
  assert.deepEqual(createInterpreter(o).applyMany(stream), snap)
})

test('duration crosses its threshold without another call and input context can promote immediately', () => {
  const o = createDefaultOffice(['agent/worker'])
  const engine = createInterpreter(o)
  const [start, end] = events(1, 1000)
  engine.apply(start)
  engine.advanceTime(20999)
  assert.equal(engine.snapshot().assignments[0].gowning, undefined)
  engine.advanceTime(21000)
  assert.ok(engine.snapshot().assignments[0].gowning)
  const snap = engine.apply({...end, created: 22000})
  assert.deepEqual(createInterpreter(o).applyMany([start, {...end, created: 22000}]), snap)
  assert.ok(createInterpreter(o).apply({...start, fabContext: true}).assignments[0].gowning)
  assert.equal(createInterpreter(o).apply({...start, lot: 'native-question-id'}).assignments[0].gowning, undefined)
})

test('independent actors, customized boundaries and an idle gap shorter than the counting window', () => {
  const office = createDefaultOffice(['agent/worker', 'agent/reader'])
  office.display.shortQueries = { calls: 2, windowSeconds: 12, longSeconds: 5, idleSeconds: 2 }
  const engine = createInterpreter(office)
  const query = (id, at, extra = {}) => engine.applyMany(events(id, at, extra)).assignments.at(-1)
  assert.equal(query(1, 0).gowning, undefined)
  assert.equal(query(2, 2000, { agent: 'reader' }).gowning, undefined)
  assert.equal(query(3, 12001).gowning, undefined)
  assert.ok(query(4, 24001).gowning) // including a call exactly on the window boundary
  assert.equal(query(5, 26002).gowning, undefined)
  const [start] = events(6, 45000)
  engine.apply(start)
  engine.advanceTime(49999)
  assert.equal(engine.snapshot().assignments.at(-1).gowning, undefined)
  engine.advanceTime(50000)
  assert.ok(engine.snapshot().assignments.at(-1).gowning)
})

test('place variants include standing inspections and clipboard gestures, and boards use the writing clip', () => {
  const motions = type => new Set(Array.from({ length: 14 }, (_, i) => placeMotion({ type }, i)))
  assert.deepEqual(motions('hbm-kgd-prober'), new Set(['standing:read_screen', 'inspect_crouch', 'clipboard_check', 'point_screen_explain']))
  for (const type of ['whiteboard', 'evidenceBoard']) assert.deepEqual(motions(type), new Set(['write_whiteboard']))
  for (const type of ['met-film-ellipsometer', 'histogram']) assert.deepEqual(motions(type), new Set(['take_notes']))
  assert.deepEqual(motions('queryTool'), new Set(['typing']))
  assert.deepEqual(motions('desk'), new Set(['typing', 'read_screen']))
})
