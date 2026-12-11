import test from 'node:test'
import assert from 'node:assert/strict'
import { createDefaultOffice } from '@agent-office/world'
import * as world from '@agent-office/world/scene'
import { records, recordBubbles } from '../src/records.ts'

test('record groups adjacent calls with a stable first id, preserving real messages, delegations and failures', () => {
  const make = (id, kind, props = {}) => ({
    id,
    kind,
    sessionID: 's',
    agent: 'worker',
    created: ++clock,
    ...props,
  })
  let clock = 0
  const tool = (id) => make(id, 'tool.start', { stepId: id, timelineKind: 'tool', tool: id })
  const timeline = [
    make('run', 'session.status', { timelineKind: 'execution' }),
    tool('lookup'),
    tool('measure'),
    make('instrumentation', 'tool.detail', { tool: 'measure', status: 'started' }),
    make('speech', 'text', { messageID: 'reply', timelineKind: 'speech', text: '측정 결과입니다.' }),
    make('assignment', 'delegation', { timelineKind: 'delegation', childAgent: 'qa' }),
    tool('scan'),
    make('scan-failed', 'tool.end', { stepId: 'scan', timelineKind: 'tool', tool: 'scan', status: 'failed' }),
  ]
  const rows = records({ timeline, assignments: [] }, undefined, 's', [
    { id: 'reply', type: 'assistant', text: '측정 결과입니다.', created: 4 },
  ])
  assert.equal(rows.length, 5)
  assert.match(rows[0].what, /2건/)
  assert.equal(rows[1].what, '측정 결과입니다.')
  assert.equal(rows[2].what, 'worker → qa에게 요청')
  assert.match(rows[4].what, /실패/)
  assert.equal(
    records({ timeline: timeline.slice(0, 2), assignments: [] }, undefined, 's', [])[0].id,
    rows[0].id,
  )
})
test('preview uses the same ordered rule, owner and destination as the world interpreter', () => {
  const office = createDefaultOffice()
  office.rules.unshift({ match: 'keyword:yield', activity: 'terminal' })
  const value = world.previewTool(
    office,
    { server: 'demo', tool: 'find', description: 'yield lookup' },
    'worker',
  )
  assert.equal(value.activity, 'terminal')
  assert.equal(value.actor, 'agent/worker')
  assert.ok(value.places.includes(value.place))
  assert.equal(value.matched, true)
})
test('an unidentified reply uses the real default member and creates no visitor in an empty office', () => {
  const reply = { id: 'reply', kind: 'text', sessionID: 'session', created: 1, text: '완료' }
  const rows = (office, agent) => records({ timeline: [{ ...reply, agent }], assignments: [] }, office, 'session', [])
  const empty = createDefaultOffice()
  assert.equal(rows(empty)[0].who, '에이전트')
  assert.deepEqual(recordBubbles(rows(empty), 'full'), [])
  assert.deepEqual(recordBubbles(rows(empty, 'unknown'), 'full'), [])
  const staffed = createDefaultOffice(['agent/office-analyst'])
  assert.equal(rows(staffed)[0].actor, 'agent/office-analyst')
  assert.equal(rows(staffed, 'unknown')[0].actor, 'agent/office-analyst')
  assert.equal(rows(staffed, 'build')[0].actor, 'agent/build')
  assert.deepEqual(staffed.parts.flatMap(p => p.memberIds), ['agent/office-analyst'])
})

test('restoring display settings preserves theme, lighting, geometry and privacy', async () => {
  const { restoreDisplay, ruleError, placeChoices } = await import('../src/office-settings.ts')
  const original = createDefaultOffice(),
    draft = structuredClone(original)
  draft.display.shareText = false
  const appearance = { officeTheme: 'winter', themeOutfits: false, mascotDolls: false,
    lighting: { mode: 'auto', sunrise: 4, sunset: 21 } }
  Object.assign(draft.display, appearance)
  draft.display.monitorScreen = 'off'
  draft.display.housingCutaway = 'off'
  draft.display.titles.product = '편집'
  draft.world.rooms.office.label = '편집'
  draft.world.rooms.extra = { ...draft.world.rooms.office, label: '추가' }
  restoreDisplay(draft, original)
  assert.equal(draft.world.rooms.office.label, original.world.rooms.office.label)
  assert.equal(draft.world.rooms.extra.label, '추가')
  assert.equal(draft.display.shareText, false)
  for (const [key, value] of Object.entries(appearance)) assert.deepEqual(draft.display[key], value)
  assert.equal(draft.display.monitorScreen, 'random')
  assert.equal(draft.display.housingCutaway, 'working')
  assert.deepEqual(draft.display.titles, original.display.titles)
  assert.ok(ruleError('keyword: '))
  assert.equal(ruleError('server:*'), '')
  assert.ok(placeChoices(draft).includes('instrument-terminal'))
})

test('a question in the thread separates work from the previous turn', () => {
  const call = (id, time) => ({
    id,
    kind: 'tool.start',
    timelineKind: 'tool',
    sessionID: 's',
    agent: 'worker',
    tool: 'search',
    created: time,
  })
  const timeline = [
    call('one', 1),
    {
      id: 'q',
      kind: 'session.status',
      sessionID: 's',
      timelineKind: 'prompt',
      agent: 'user',
      text: '이어서 조사',
      created: 2,
    },
    call('two', 3),
  ]
  const rows = records({ timeline, assignments: [] }, undefined, 's', [])
  assert.deepEqual(rows.map(row => row.kind), ['work', 'question', 'work'])
  assert.ok(rows.filter(row => row.kind === 'work').every(row => row.what.includes('1건')))
})

test('avatar edits preserve independent slots, accessories and a preset shared by other members', async () => {
  const { savedLook } = await import('@agent-office/scene/avatar')
  const catalog = JSON.parse(
    await (
      await import('node:fs/promises')
    ).readFile(new URL('../../../assets/runtime/characters/avatar-catalog.json', import.meta.url), 'utf8'),
  )
  const modified = savedLook(catalog, {
    preset: 'generic',
    parts: { hair: 'mohawk', facialHair: 'goatee', accessories: ['earrings'] },
    colors: { hair: '#abcdef' },
  })
  assert.equal(modified.hair, 'mohawk')
  assert.equal(modified.facialHair, 'goatee')
  assert.deepEqual(modified.accessories, ['earrings'])
  assert.equal(modified.colors.hair, '#abcdef')
  assert.notEqual(savedLook(catalog, { preset: 'generic' }).colors.hair, '#abcdef')
})

test('work bubbles link grouped tools to their row and redact targets and speech when private', () => {
  const office = createDefaultOffice()
  const timeline = [
    { id: '1', stepId: '1', sessionID: 'root', kind: 'tool.start', created: 100 },
    { id: '2', stepId: '2', sessionID: 'root', kind: 'tool.start', created: 110 },
    {
      id: '3',
      sessionID: 'root',
      kind: 'text',
      timelineKind: 'speech',
      text: '단면을 확인했어요.',
      created: 120,
    },
    {
      id: '4',
      stepId: '4',
      sessionID: 'root',
      kind: 'delegation',
      agent: 'chief',
      childAgent: 'worker',
      created: 130,
    },
  ]
  const scene = {
    timeline,
    assignments: ['1', '2', '4'].map((id) => ({
      id,
      session: 'root',
      actor: 'agent/office-analyst',
      activity: 'terminal',
      place: 'instrument-terminal',
      status: 'running',
    })),
  }
  const check = () => records(scene, office, 'root', [])
  const [work, speech, delegation] = check()
  assert.equal(work.bubble?.job, '2')
  assert.match(work.bubble.text, /조회 장비/)
  assert.equal(speech.bubble.text, '단면을 확인했어요.')
  assert.equal(delegation.actor, 'agent/chief')
  assert.match(delegation.bubble.text, /worker에게 요청/)
  office.display.shareText = false
  const hidden = check()
  assert.equal(hidden[0].bubble.text, office.activities.terminal.verb)
  assert.equal(hidden[1].bubble.text, '발화')
  assert.equal(hidden[2].bubble.text, '작업 위임')
})

test('an old animation bookmark redirects within the same project and keeps its query and fragment', async (t) => {
  const { currentPath } = await import('../src/operations/routes.ts')
  Object.defineProperty(globalThis, 'location', { configurable: true,
    value: new URL('http://localhost/p/second/settings/activities/?tab=a#rules') })
  let redirected
  Object.defineProperty(globalThis, 'history', { configurable: true,
    value: { state: {}, replaceState: (_, __, url) => { redirected = url } } })
  t.after(() => { delete globalThis.location; delete globalThis.history })
  assert.equal(currentPath(), '/settings/animations?tab=a')
  assert.equal(redirected, '/p/second/settings/animations?tab=a#rules')
})
