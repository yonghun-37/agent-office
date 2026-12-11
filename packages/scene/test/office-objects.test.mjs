import assert from 'node:assert/strict'
import test from 'node:test'
import * as actions from '../dist/office-objects.js'

test('scene object actions follow the item type across moved and duplicated furniture', () => {
  const typeAction = actions.officeObjectAction
  for (const type of ['screen', 'visualization', 'chartBoard']) assert.equal(typeAction(type), 'dashboard')
  for (const type of ['libraryShelf', 'catalogShelf']) assert.equal(typeAction(type), 'library')
  assert.equal(typeAction('evidenceBoard'), 'evidence')
  assert.equal(typeAction('reportBoard'), 'reports')
  assert.equal(typeAction('desk'), undefined)
  assert.equal(typeAction('toString'), undefined)
})
