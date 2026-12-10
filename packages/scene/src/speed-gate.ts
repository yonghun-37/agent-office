import * as T from 'three'
import { loadModel } from './gltf.js'

/** Scrub the authored two-wing clip so a second entrant can reverse a closing gate. */
export class SpeedGate {
  private progress = 0
  private action?: T.AnimationAction

  constructor(mount: T.Group, private shadowChanged: () => void) {
    void loadModel('/assets/furniture/speedGate.glb')
      .then(({ scene, animations }) => {
        const model = scene.clone(true)
        const open = T.AnimationClip.findByName(animations, 'Open')
        if (!open) throw Error('스피드 게이트 모델에 Open 클립이 없습니다.')
        const action = new T.AnimationMixer(model).clipAction(open)
        action.setLoop(T.LoopOnce, 1).play()
        action.clampWhenFinished = true
        action.paused = true
        this.action = action
        model.traverse((part) => {
          if (part instanceof T.Mesh) part.receiveShadow = part.castShadow = true
        })
        mount.add(model)
        this.apply()
      })
      .catch(console.warn)
  }

  update(open: boolean, dt: number, reduced: boolean) {
    const target = open ? 1 : 0
    if (this.progress === target) return
    const duration = this.action?.getClip().duration || 0.5
    const step = Math.max(0, dt) / duration
    if (reduced) this.progress = target
    else this.progress += Math.sign(target - this.progress) * Math.min(step, Math.abs(target - this.progress))
    this.apply()
  }

  private apply() {
    if (!this.action) return
    this.action.time = this.progress * this.action.getClip().duration
    this.action.getMixer().update(0)
    this.shadowChanged()
  }
}
