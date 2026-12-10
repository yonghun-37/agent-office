import assert from 'node:assert/strict'
import test from 'node:test'
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { CleanroomLight } from '../dist/cleanroom-light.js'
import { equipmentHousing } from '../dist/housing.js'

const geometry = new BoxGeometry()
function prototype() {
  const source = new Group()
  const paint = new MeshStandardMaterial()
  const glass = new MeshStandardMaterial({ transparent: true, opacity: 0.35, depthWrite: false })
  glass.name = 'housing-safety-glass'
  for (const face of ['front', 'back', 'left', 'right', 'roof']) {
    // GLTFLoader represents a named node with multiple material primitives as a group.
    const frame = new Group()
    frame.name = 'housing_frame_' + face
    const rail = new Mesh(geometry, paint)
    rail.castShadow = true
    frame.add(rail)
    const pane = new Mesh(geometry, glass)
    pane.name = 'housing_glass_' + face
    source.add(frame, pane)
  }
  const motor = new Mesh(geometry, paint)
  motor.name = 'mechanism_stage'
  source.add(motor)
  const lamp = new MeshStandardMaterial()
  lamp.name = 'pkg-signal'
  const beacon = new Mesh(geometry, lamp)
  beacon.name = 'mechanism_beacon'
  source.add(beacon)
  return source
}

test('cutaway follows the orthographic view in equipment space and leaves the far shell and stage visible', () => {
  const model = prototype()
  const shell = equipmentHousing(model, Math.PI / 2)
  const rightOfScene = new Vector3(1, 1, 0).normalize()
  assert.equal(shell.update('working', false, rightOfScene), true)
  for (const face of ['front', 'roof']) {
    const pane = model.getObjectByName('housing_glass_' + face)
    const frame = model.getObjectByName('housing_frame_' + face).children[0]
    assert.equal(pane.visible, true)
    assert.equal(pane.material.opacity, 0.35 * 0.34)
    assert.equal(frame.material.opacity, 0.34)
    assert.equal(frame.castShadow, false)
  }
  assert.equal(model.getObjectByName('housing_glass_back').material.opacity, 0.35)
  assert.equal(model.getObjectByName('housing_glass_left').material.opacity, 0.35)
  assert.equal(model.getObjectByName('mechanism_stage').visible, true)
  assert.equal(shell.update('working', false, rightOfScene), false)
  shell.update('working', false, new Vector3(0, 1, -1).normalize())
  assert.equal(model.getObjectByName('housing_glass_front').material.opacity, 0.35)
  assert.equal(model.getObjectByName('housing_glass_right').material.opacity, 0.35 * 0.34)
})

test('focus fades one instance across faces, keeps original glass and shadow state on restore, always and off override focus', () => {
  const source = prototype()
  const model = source.clone(true)
  const other = source.clone(true)
  const view = new Vector3(0, 1, 1).normalize()
  const shell = equipmentHousing(model, 0)
  const getFrame = (root) => root.getObjectByName('housing_frame_front').children[0]
  const frame = getFrame(model)
  const original = frame.material
  const glass = model.getObjectByName('housing_glass_front')
  const originalGlass = glass.material
  shell.update('working', true, view)
  assert.equal(frame.visible, true)
  assert.equal(frame.material.opacity, 0.2)
  assert.equal(frame.material.depthWrite, false)
  assert.equal(frame.material.transparent, true)
  assert.equal(frame.castShadow, false)
  assert.equal(glass.material.opacity, 0.35 * 0.2)
  assert.equal(model.getObjectByName('mechanism_beacon').material, shell.signal)
  assert.notEqual(shell.signal, other.getObjectByName('mechanism_beacon').material)
  assert.equal(shell.signal.opacity, 1)
  assert.equal(getFrame(other).material.opacity, 1)
  assert.equal(model.getObjectByName('mechanism_stage').material, original)
  shell.update('off', true, view)
  assert.equal(frame.material, original)
  assert.equal(frame.castShadow, true)
  assert.equal(glass.material, originalGlass)
  assert.equal(glass.material.forceSinglePass, true)
  assert.equal(glass.castShadow, false)
  shell.update('always', false, view)
  assert.equal(frame.material.opacity, 0.2)
  assert.equal(glass.visible, true)
  shell.dispose()
})

test('late equipment keeps the cleanroom ceiling light on the cutaway shell and signal', () => {
  const mount = new Group()
  new CleanroomLight().set(mount, true)
  const model = prototype()
  mount.add(model)
  const frame = model.getObjectByName('housing_frame_front').children[0]
  const original = frame.material
  const shell = equipmentHousing(model, 0)
  const view = new Vector3(0, 1, 1).normalize()
  function shaderFor(material) {
    const shader = { fragmentShader: '#include <lights_fragment_end>' }
    material.onBeforeCompile(shader)
    return shader.fragmentShader
  }
  const lit = shaderFor(original)
  assert.match(lit, /ceilingDirection/)
  for (const [mode, opacity] of [['working', 0.34], ['always', 0.2], ['off', 1]]) {
    shell.update(mode, false, view)
    assert.equal(frame.material.opacity, opacity)
    assert.equal(shaderFor(frame.material), lit)
    assert.equal(shaderFor(shell.signal), lit)
  }
  shell.dispose()
})
