import test from 'node:test'
import assert from 'node:assert/strict'
import { Scene, Vector3 } from 'three'
import { partArea } from '../dist/wayfinding.js'

test('both part signs project inside the pod from the office entrance', t => {
  const previous = globalThis.document
  globalThis.document = {
    fonts: { ready: Promise.resolve() },
    createElement() {
      const canvas = { getContext: () => ({
        clearRect() {}, fillRect() {}, fillText(text) { canvas.text = text },
      }) }
      return canvas
    },
  }
  t.after(() => { globalThis.document = previous })
  const bounds = [-33, -13, -19, -3]
  const part = { name: 'C.PKG 파트', color: '#1428a0' }
  for (const divider of [undefined, {
    room: 'part-cpkg', pose: [-26, 0, -9, 0], scale: [1.5, 1, 1],
  }]) {
    const scene = new Scene()
    partArea(scene, bounds, part, divider)
    scene.updateMatrixWorld(true)
    const labels = []
    scene.traverse(mesh => {
      if (mesh.material?.map?.image.text === part.name) labels.push(mesh)
    })
    assert.equal(labels.length, 2)
    assert.equal(labels.filter(mesh => mesh.rotation.x === -Math.PI / 2).length, 1)
    for (const mesh of labels) {
      const points = mesh.geometry.getAttribute('position')
      for (let i = 0; i < points.count; i++) {
        const p = mesh.localToWorld(new Vector3().fromBufferAttribute(points, i))
        // Project the placard onto the floor along the default office camera ray.
        const z = p.z - p.y * 1.28 / 0.94
        assert.ok(p.x >= bounds[0] && p.x <= bounds[2])
        assert.ok(z >= bounds[1] && z <= bounds[3], 'sign appears over another room: ' + z)
      }
    }
  }
})

test('pod desk nameplates identify the occupant without repeating the area sign', async () => {
  const { deskPlate } = await import('../dist/part-labels.js')
  const office = { avatars: { 'agent/lead': { displayName: '파트장 김민지' } }, world: { rooms: { work: { podSeats: 5 } } } }
  assert.equal(deskPlate(office, { deskOwner: 'agent/lead', room: 'work' }, { name: 'C.PKG 파트' }), '파트장 김민지')
})
