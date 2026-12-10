import test from 'node:test'
import assert from 'node:assert/strict'
import { openViewerNotifications, notificationPermissionChanged } from '../src/viewer-notifications.ts'

test('viewer opens its scoped notification stream on grant and releases it on revoke or project switch', () => {
  const connections = []
  class Source extends EventTarget {
    closed = false
    constructor(url) {
      super()
      this.url = url
      connections.push(this)
    }
    close() {
      this.closed = true
    }
  }
  class Permission {
    static permission = 'default'
  }
  const browser = new EventTarget()
  const restore = Object.fromEntries(
    ['window', 'Notification', 'EventSource'].map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  )
  Object.assign(globalThis, { window: browser, Notification: Permission, EventSource: Source })
  Object.assign(browser, { Notification: Permission, EventSource: Source })
  try {
    const close = openViewerNotifications('/api/p/alpha/notifications/stream')
    assert.equal(connections.length, 0)
    Permission.permission = 'granted'
    browser.dispatchEvent(new Event(notificationPermissionChanged))
    browser.dispatchEvent(new Event('focus'))
    assert.deepEqual(
      connections.map((s) => s.url),
      ['/api/p/alpha/notifications/stream'],
    )
    Permission.permission = 'denied'
    browser.dispatchEvent(new Event('focus'))
    assert.ok(connections[0].closed)
    close()
    Permission.permission = 'granted'
    browser.dispatchEvent(new Event('focus'))
    assert.equal(connections.length, 1)
    const closeNext = openViewerNotifications('/api/p/beta/notifications/stream')
    assert.equal(connections[1].url, '/api/p/beta/notifications/stream')
    closeNext()
    assert.ok(connections[1].closed)
  } finally {
    for (const [key, descriptor] of Object.entries(restore)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  }
})
