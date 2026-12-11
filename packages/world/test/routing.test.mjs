import assert from 'node:assert/strict'
import test from 'node:test'
import { createDefaultOffice, createInterpreter, matchQuestion } from '../dist/index.js'

const question = '오늘 HBM OO 제품 불량 현황 요약해줘'
function fixture() {
  const office = createDefaultOffice()
  office.parts = [
    {
      id: 'general',
      name: '일반',
      memberIds: [],
      lineIds: [],
      areaId: 'work',
      color: '#000000',
      description: '',
    },
    {
      id: 'special',
      name: 'S.PKG',
      memberIds: ['agent/lead', 'agent/worker'],
      leadAgent: 'agent/lead',
      lineIds: ['s'],
      areaId: 'work',
      color: '#000000',
      description: 'HBM 분석',
    },
  ]
  office.lines = [
    { id: 's', name: 'S.PKG', bayIds: ['alpha'] },
    { id: 'c', name: 'C.PKG', bayIds: ['beta'] },
  ]
  office.routing = {
    defaultPartId: 'general',
    llmFallback: false,
    rules: [
      { id: 'hbm', kind: 'keyword', pattern: 'HBM', partId: 'special' },
      { id: 'ko', kind: 'regex', pattern: '불량\\s*현황', partId: 'general' },
      { id: 'line', kind: 'line', pattern: 's', partId: 'special' },
    ],
  }
  return office
}
test('ordered rules match Korean questions, Unicode, product keywords and configured line names', () => {
  const office = fixture()
  assert.deepEqual(matchQuestion(office, question), {
    partId: 'special',
    source: 'rule',
    ruleId: 'hbm',
    pattern: 'HBM',
  })
  assert.equal(matchQuestion(office, 'hbm3e 생산량').partId, 'special')
  assert.equal(matchQuestion(office, '금일 불량현황'.normalize('NFD')).ruleId, 'ko')
  assert.equal(matchQuestion(office, 's.pkg 담당자').ruleId, 'line')
  assert.deepEqual(matchQuestion(office, '통합 보고서'), { partId: 'general', source: 'default' })
})
test('a routed lead receives the question and members only visit machines on eligible lines', () => {
  const office = fixture()
  const part = office.parts[1]
  const equipment = Object.values(office.world.items).find((i) => i.bay)
  for (const [index, bay] of ['alpha', 'alpha', 'beta', 'beta', 'outside'].entries())
    office.world.items['routed-' + index] = {
      ...equipment,
      bay,
      tags: ['routed'],
      pose: [index * 5, 0, 0, 0],
    }
  office.activities.probe = {
    zone: 'cleanroom',
    label: '조사',
    verb: '조사',
    places: ['tag:routed'],
    main: 'tag:routed',
    tour: 'balanced',
  }
  office.rules.unshift({ match: 'probe', activity: 'probe' })
  function run(lines) {
    part.lineIds = lines
    const interpreter = createInterpreter(office)
    const step = { sessionID: 's', partId: 'special', created: 1, agent: 'lead' }
    const scene = interpreter.apply({
      ...step,
      id: 'q',
      agent: 'user',
      kind: 'session.status',
      timelineKind: 'prompt',
      text: question,
    })
    assert.ok(scene.chat.some((c) => c.speaker === 'agent/lead'))
    for (let i = 0; i < 4; i++) {
      interpreter.apply({ ...step, id: 'start' + i, stepId: 'job' + i, kind: 'tool.start', tool: 'probe' })
      interpreter.apply({ ...step, id: 'end' + i, stepId: 'job' + i, kind: 'tool.end', tool: 'probe' })
    }
    return interpreter.snapshot().assignments
  }
  const single = run(['s'])
  assert.ok(single.every((a) => a.actor === 'agent/lead' && a.caller === 'agent/lead'))
  assert.ok(single.every((a) => [a.place, ...a.tour].every((p) => office.world.items[p].bay === 'alpha')))
  const both = run(['s', 'c'])
  assert.deepEqual(
    both.map((a) => office.world.items[a.place].bay),
    ['alpha', 'beta', 'alpha', 'beta'],
  )
  assert.ok(both.every((a) => a.tour.every((p) => ['alpha', 'beta'].includes(office.world.items[p].bay))))
  const free = run([])
  assert.ok(free.some((a) => a.tour.some((p) => office.world.items[p].bay === 'outside')))
})

test('the user’s HBM question sends the built-in query activity to the S.PKG line on a four-line template', async () => {
  const { defaultLayoutRecipe, generateOfficeLayout, lineTemplateNames } = await import('../dist/layout.js')
  const base = createDefaultOffice()
  const recipe = defaultLayoutRecipe()
  recipe.parts = Object.entries(lineTemplateNames).map(([id, name]) => ({
    id,
    name,
    areaId: 'work-' + id,
    color: '#2444AA',
    description: name,
    lineIds: [id],
    leadAgent: 'agent/lead-' + id,
    memberIds: ['agent/lead-' + id, 'agent/member-' + id],
  }))
  recipe.lines = Object.entries(lineTemplateNames).map(([template, name]) => ({
    id: template,
    template,
    name,
    metrology: false,
  }))
  const office = generateOfficeLayout(base, recipe)
  office.routing.rules = [{ id: 'product', kind: 'keyword', pattern: 'HBM', partId: 'hbm' }]
  const { partId } = matchQuestion(office, question)
  const interpreter = createInterpreter(office)
  const step = {
    kind: 'tool.start',
    id: 'one',
    stepId: 'one',
    partId,
    sessionID: 's',
    created: 1,
    agent: 'lead-hbm',
    tool: 'clickhouse_query', fabContext: true,
    server: 'plant_clickhouse',
  }
  const first = interpreter.apply(step).assignments[0]
  assert.equal(office.world.items[first.place].type, 'queryTool')
  interpreter.apply({ ...step, id: 'end', kind: 'tool.end' })
  const assignment = interpreter.apply({ ...step, id: 'two', stepId: 'two' }).assignments[1]
  assert.equal(assignment.activity, 'terminal')
  assert.equal(assignment.actor, 'agent/lead-hbm')
  const allowed = office.lines.find((line) => line.id === 'hbm').bayIds
  assert.ok(assignment.spot)
  assert.ok(assignment.tour.length)
  assert.ok(
    [assignment.place, ...assignment.tour].every((id) => allowed.includes(office.world.items[id].bay)),
  )
  office.activities.terminal.places = ['type:queryTool']
  const fallback = createInterpreter(office).apply(step).assignments[0]
  assert.ok(fallback.spot)
  assert.equal(office.world.items[fallback.place].type, 'queryTool')
})
