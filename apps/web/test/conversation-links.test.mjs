import assert from 'node:assert/strict'
import test from 'node:test'
import { conversationId, currentPath, projectLink } from '../src/operations/routes.ts'

test('R20 conversation URLs remain shareable on the default and additional projects', () => {
  for (const [id, url] of [['default', '/c/ses_example'], ['factory', '/p/factory/c/ses_example']]) {
    globalThis.location = new URL(url, 'http://localhost')
    let redirect
    globalThis.history = { replaceState(_state, _title, next) { redirect = next } }
    try {
      assert.equal(currentPath(), '/c/ses_example')
      assert.equal(redirect, undefined)
      assert.equal(projectLink('/c/ses_example', id), url)
    } finally {
      delete globalThis.location
      delete globalThis.history
    }
  }
})

test('conversation routing accepts single canonical session IDs and rejects malformed segments', () => {
  assert.equal(conversationId('/c/ses_one-2/?view=record'), 'ses_one-2')
  assert.equal(conversationId('/c/%73es_one'), 'ses_one')
  for (const path of ['/c/%', '/c/one%2Ftwo', '/c/a/b', '/c/'])
    assert.equal(conversationId(path), undefined)
})

test('part configuration bookmarks redirect within their project and keep the selected part', () => {
  for (const [url, target] of [
    ['/p/factory/settings/routing#parts', '/settings/organization'],
    ['/p/factory/settings/routing?part=spkg&tab=parts', '/settings/organization?part=spkg'],
    ['/p/factory/settings/parts', '/settings/organization'],
  ]) {
    globalThis.location = new URL(url, 'http://localhost')
    let redirect
    globalThis.history = { replaceState(_state, _title, next) { redirect = next } }
    try {
      assert.equal(currentPath(), target)
      assert.equal(redirect, '/p/factory' + target)
    } finally {
      delete globalThis.location
      delete globalThis.history
    }
  }
})
