import test from 'node:test'
import assert from 'node:assert/strict'
import { createDefaultOffice } from '@agent-office/world'
import * as world from '@agent-office/world/scene'
import { records } from '../src/records.ts'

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
  assert.match(rows[2].what, /위임/)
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
  assert.equal(value.actor, office.activities.terminal.owner)
  assert.ok(value.places.includes(value.place))
  assert.equal(value.matched, true)
})
test('restoring names, light and housing keeps added objects, geometry and privacy', async () => {
  const { restoreDisplay, ruleError, placeChoices } = await import('../src/office-settings.ts')
  const original = createDefaultOffice(),
    draft = structuredClone(original)
  draft.display.shareText = false
  draft.display.housingCutaway = 'off'
  draft.display.titles.product = '편집'
  draft.world.rooms.office.label = '편집'
  draft.world.rooms.extra = { ...draft.world.rooms.office, label: '추가' }
  restoreDisplay(draft, original)
  assert.equal(draft.world.rooms.office.label, original.world.rooms.office.label)
  assert.equal(draft.world.rooms.extra.label, '추가')
  assert.equal(draft.display.shareText, false)
  assert.equal(draft.display.housingCutaway, 'working')
  assert.deepEqual(draft.display.titles, original.display.titles)
  assert.ok(ruleError('keyword: '))
  assert.equal(ruleError('server:*'), '')
  assert.ok(placeChoices(draft).includes('instrument-terminal'))
})

test('the question shown in the heading separates work from the previous turn', () => {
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
  assert.equal(rows.length, 2)
  assert.ok(rows.every((row) => row.what.includes('1건')))
})

test('avatar edits preserve independent slots, accessories and a preset shared by other members', async () => {
  const { savedLook } = await import('@agent-office/scene/avatar')
  const catalog = JSON.parse(
    await (
      await import('node:fs/promises')
    ).readFile(
      new URL('../../../assets/runtime/characters/avatar-catalog.json', import.meta.url),
      'utf8',
    ),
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
