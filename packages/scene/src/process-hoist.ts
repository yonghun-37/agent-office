import * as THREE from 'three'
import { box, loadModel } from './models.js'
import { line, sign } from './office-props.js'
import type { OhtPose } from './oht-fleet.js'
import { OHT_HEIGHT } from '@agent-office/world/scene'
type CarrierKind = 'magazine' | 'wafer-frame-cassette'

const kinds: CarrierKind[] = ['magazine', 'wafer-frame-cassette']

/** Each lot gets a private scene instance, with the geometry shared between lots. */
export function lotModel(template: THREE.Group, lotId: string) {
  const instance = template.clone()
  let seed = 0
  for (const ch of lotId) seed = (Math.imul(seed, 31) + ch.charCodeAt(0)) >>> 0
  const slots: THREE.Object3D[] = []
  instance.traverse((part) => {
    if (/^Payload\d+$/.test(part.name)) slots.push(part)
  })
  slots.sort((a, b) => a.name.localeCompare(b.name))
  const fill = Math.ceil(slots.length / 2) + (seed % (Math.floor(slots.length / 2) + 1))
  slots.forEach((part, index) => {
    part.visible = (index + seed) % slots.length < fill
  })
  return instance
}

export class ProcessHoist {
  readonly car: THREE.Group
  readonly lot = new THREE.Group()
  readonly gripper = new THREE.Group()
  readonly bodies = { magazine: new THREE.Group(), 'wafer-frame-cassette': new THREE.Group() }
  private cable: THREE.Mesh
  private jaws: THREE.Group[] = []

  constructor(car: THREE.Group, lotId: string, cableColor: string) {
    this.car = car
    this.lot.name = lotId
    this.lot.userData.mobilePart = true
    this.lot.add(...Object.values(this.bodies))
    car.add(this.lot, this.gripper)
    this.cable = line(car, new THREE.Vector3(), new THREE.Vector3(0, 1, 0), cableColor, 0.025)
    box(this.gripper, '#435564', [0.46, 0.078, 0.17], [0, 0.039, 0])
    for (const side of [-1, 1]) {
      const jaw = new THREE.Group()
      box(jaw, '#8799a2', [0.032, 0.1, 0.14], [0, -0.015, 0])
      box(jaw, '#daaa50', [0.07, 0.025, 0.14], [-side * 0.026, -0.064, 0])
      this.gripper.add(jaw)
      this.jaws.push(jaw)
    }
  }

  async load() {
    await Promise.all(
      kinds.map(async (kind) => {
        const { scene } = await loadModel('/assets/pkg/' + kind + '.glb')
        const model = lotModel(scene, this.lot.name)
        sign(
          model,
          0.82,
          0.098,
          0,
          0.085,
          kind === 'magazine' ? 0.452 : 0.522,
          '#263941',
          '#ffffff',
          this.lot.name,
          0,
        )
        this.bodies[kind].add(model)
      }),
    )
  }

  update(pose: OhtPose, kind: CarrierKind, dock?: THREE.Group) {
    this.car.position.set(pose.x, OHT_HEIGHT, pose.z)
    this.car.rotation.y = pose.yaw - Math.PI / 2
    const travel = -1.57
    const base = THREE.MathUtils.lerp(travel, dock ? dock.position.y - OHT_HEIGHT : travel, pose.hoist)
    this.gripper.position.y = base + 1
    this.gripper.rotation.y = dock ? dock.rotation.y - this.car.rotation.y : 0
    const bottom = this.gripper.position.y + 0.078,
      top = -0.42
    this.cable.position.y = (top + bottom) / 2
    this.cable.scale.y = Math.max(0, top - bottom)
    const aperture = pose.attached ? 0.177 : 0.24
    this.jaws[0].position.x = -aperture
    this.jaws[1].position.x = aperture

    const mount = pose.attached ? this.car : dock!
    if (this.lot.parent !== mount) mount.add(this.lot)
    this.lot.position.set(0, pose.attached ? base : 0, 0)
    this.lot.rotation.y = pose.attached ? this.gripper.rotation.y : 0
    this.bodies.magazine.visible = kind === 'magazine'
    this.bodies['wafer-frame-cassette'].visible = kind === 'wafer-frame-cassette'
  }
}
