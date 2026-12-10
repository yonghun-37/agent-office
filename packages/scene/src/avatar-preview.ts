import * as T from 'three'
import { TeamCharacter } from './models.js'
import type { AvatarLook } from './avatar.js'
import { suitAt } from './logic.js'

export function avatarPreview(host: HTMLElement, look: AvatarLook) {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
  renderer.domElement.setAttribute('role', 'img')
  renderer.domElement.setAttribute('aria-label', '캐릭터 3D 미리보기')
  host.append(renderer.domElement)
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-2, 2, 1.24, -1.24, 0.1, 20)
  camera.position.set(0.65, 1.6, 6)
  camera.lookAt(0, 0.96, 0)
  scene.add(new T.HemisphereLight(0xfffaf0, 0xb8d1da, 1.9))
  const sun = new T.DirectionalLight(0xfff7eb, 2)
  sun.position.set(-3, 5, 4)
  scene.add(sun)
  const stand = new T.Mesh(
    new T.CylinderGeometry(0.7, 0.7, 0.065, 48),
    new T.MeshStandardMaterial({ color: 0xb9cccb }),
  )
  stand.position.y = -0.04
  scene.add(stand)
  const model = new TeamCharacter(
    { default: { scale: 1, animationBank: '/assets/characters/animations.glb' } },
    {
      id: 'preview',
      color: look.colors.topAccent,
      avatar: look,
    },
  )
  scene.add(model.object)
  function resize() {
    const { clientWidth: w, clientHeight: h } = host
    if (!w || !h) return
    camera.right = (camera.top * w) / h
    camera.left = -camera.right
    camera.updateProjectionMatrix()
    renderer.setSize(w, h, false)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  resize()
  let previous = 0,
    elapsed = 0,
    clip = '',
    changed = false
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  renderer.setAnimationLoop((now) => {
    if (now - previous < 33) return
    const dt = Math.min((now - previous) / 1000, 0.08)
    previous = now
    if (clip) {
      const motion = model.getMotion(clip)
      if (motion) {
        elapsed += dt
        model.tick(dt, Math.min(elapsed, motion.clip.duration))
        if (!changed && suitAt(elapsed, motion.clip.duration, motion.suitSwapFrame)) {
          changed = true
          void model.setSuit(true)
        }
        if (elapsed >= motion.clip.duration) {
          clip = ''
          model.setState('idle')
        }
      }
    } else if (!reduced.matches) model.tick(dt)
    renderer.render(scene, camera)
  })
  return {
    update: (value: AvatarLook) => model.setAvatar(value),
    async gown(name: string) {
      await model.ready
      await model.setSuit(false)
      model.setState('idle')
      clip = name
      elapsed = 0
      changed = false
      model.setState(name)
    },
    reset() {
      clip = ''
      void model.setSuit(false)
      model.setState('idle')
    },
    dispose() {
      renderer.setAnimationLoop(null)
      observer.disconnect()
      model.dispose()
      stand.geometry.dispose()
      stand.material.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
    },
  }
}
