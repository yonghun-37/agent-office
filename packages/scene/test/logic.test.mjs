import test from 'node:test'
import assert from 'node:assert/strict'
import { Group, Mesh } from 'three'
import { pickedEntity, cameraExtent, clampTarget, workAnimation, suitAt } from '../dist/logic.js'
import { avatarPartPaths } from '../dist/avatar.js'

test('raycast child mesh resolves the nearest registered entity', () => {
  const desk = new Group(),
    person = new Group(),
    mesh = new Mesh()
  desk.userData.entity = 'desk-query'
  person.userData.entity = 'agent/analyst'
  desk.add(person)
  person.add(mesh)
  assert.equal(pickedEntity(mesh), 'agent/analyst')
  person.remove(mesh)
  assert.equal(pickedEntity(mesh), undefined)
})
test('front frame contains wide rooms in portrait and clamps orbit pan to the site', () => {
  assert.ok(cameraExtent(30, 15, 0.5) * 0.5 >= 30)
  assert.ok(cameraExtent(15, 30, 2) >= 30)
  assert.equal(clampTarget(-4, 0, 60), 0)
  assert.equal(clampTarget(92, -45, 60), 60)
})
test('work and gown clips use assignment motion and authored swap frame at 24 fps', () => {
  assert.equal(workAnimation({ status: 'running', motion: 'write_whiteboard' }, false), 'write_whiteboard')
  assert.equal(workAnimation({ status: 'succeeded', motion: 'cheer' }, true), 'typing')
  assert.equal(suitAt(1.99, 6, 48), false)
  assert.equal(suitAt(2, 6, 48), true)
})
test('catalog facial hair and vivid hair use the shared rig and hide under a hood', () => {
  const look = {
    body: 'slim',
    eyes: 'round',
    brows: 'soft',
    mouth: 'smile',
    hair: 'wolf-cut',
    facialHair: 'goatee',
    top: 'shirt',
    bottom: 'jeans',
    shoes: 'sneakers',
    accessories: [],
  }
  assert.ok(avatarPartPaths(look, false).includes('facialHair/goatee'))
  assert.ok(avatarPartPaths(look, false).includes('hair/wolf-cut'))
  assert.ok(!avatarPartPaths(look, true).includes('hair/wolf-cut'))
  assert.ok(!avatarPartPaths({ ...look, hair: 'bald' }, false).includes('hair/bald'))
})

test('shared query FOUP follows the raised rail, parks on the console, and returns to its own shelf', async () => {
  const { createDefaultOffice } = await import('@agent-office/world')
  const { queryDelivery, QueryShuttle } = await import('../dist/query-shuttle.js')
  const { Vector3 } = await import('three')
  const office = createDefaultOffice()
  const delivery = queryDelivery(office, 'instrument-stocker')
  assert.equal(delivery.terminal, 'instrument-terminal')
  assert.ok(delivery.path.length > 2)
  assert.ok(delivery.path.every(([, height]) => height > 7))
  const scene = new Group(),
    shelf = new Group(),
    pod = new Group()
  scene.add(shelf)
  shelf.add(pod)
  shelf.position.set(2, 0, -3)
  pod.position.set(1, 0.8, 0)
  const home = pod.getWorldPosition(new Vector3())
  const shuttle = new QueryShuttle(scene, pod, delivery)
  shuttle.update(true, 1.5, false)
  assert.ok(pod.position.y > 5)
  assert.ok(pod.position.distanceTo(home) > 1)
  shuttle.update(true, 2, false)
  assert.ok(pod.position.distanceTo(new Vector3(...delivery.dock)) < 0.0001)
  assert.equal(pickedEntity(pod), delivery.terminal)
  shuttle.update(false, 0, true)
  assert.equal(pickedEntity(pod), delivery.shelf)
  assert.ok(pod.position.distanceTo(home) < 0.0001)
})
