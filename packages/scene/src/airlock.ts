import * as THREE from 'three'
import { Asset, box } from './models.js'

import { at, indicator } from './office-props.js'
import type { Position } from './types.js'

function door(parent: THREE.Group, z: number) {
  const panel = at(parent, [0, 0, z])
  box(panel, '#63898b', [1.3, 1.6, 0.09], [0, 0.86, 0])
  box(panel, '#9fc9bf', [0.82, 0.83, 0.03], [0, 1.08, 0.052])
  return panel
}

export class Airlock {
  readonly root: THREE.Group
  private doors: { object: THREE.Object3D; rest: number; travel: number }[] = []
  private rinse: THREE.Points
  private jets: THREE.Mesh[]
  private lamp: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>
  private light: THREE.PointLight
  private doorProgress = [0, 0]

  constructor(scene: THREE.Scene, spec: { position: Position; asset?: string }) {
    this.root = at(scene, spec.position)
    box(this.root, '#4f7478', [4.05, 0.12, 3.04], [0, 0.02, 0])
    box(this.root, '#bed9d0', [3.93, 0.05, 2.91], [0, 0.09, 0])

    // Section the chamber on the camera side. Keep the actual sliding doors and
    // gowning rack, with the nozzle wall and door headers at their outer edges.
    box(this.root, '#749894', [3.58, 1.92, 0.13], [0, 1.06, -1.33])
    box(this.root, '#bed6cb', [3.61, 0.09, 0.17], [0, 2.06, -1.33])
    for (const x of [-1.68, 1.68]) {
      box(this.root, '#77918e', [0.11, 2.88, 0.11], [x, 1.5, -1.33])
      box(this.root, '#748d88', [0.12, 0.11, 2.55], [x, 2.9, -0.1])
      box(this.root, '#96aaa2', [0.085, 2.79, 0.085], [x, 1.46, 1.14])
    }
    const fallback = new THREE.Group()
    this.bindDoors([door(fallback, 1.0), door(fallback, -1.0)], 0.75)
    const asset = new Asset(spec, fallback, (model) => {
      const outer = model.getObjectByName('door_front')
      const inner = model.getObjectByName('door_back')
      if (outer && inner) {
        outer.scale.y = inner.scale.y = 1.2
        this.bindDoors([outer, inner], 1.07)
        // Two small tinted panes do not need a second render of every animated skin.
        const glass = new THREE.MeshStandardMaterial({
          color: '#9ecbc4',
          transparent: true,
          opacity: 0.2,
          roughness: 0.42,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
        for (const door of [outer, inner])
          door.traverse((part) => {
            if (
              part instanceof THREE.Mesh &&
              part.material instanceof THREE.MeshPhysicalMaterial &&
              part.material.transmission > 0
            )
              part.material = glass
          })
      }
      for (const name of ['ceiling', 'wall_right', 'wall_front', 'shell', 'bench']) {
        const panel = model.getObjectByName(name)
        if (panel) panel.visible = false
      }
    })
    asset.object.rotation.y = -Math.PI / 2
    asset.object.scale.set(1.66, 1.6, 1.56)
    this.root.add(asset.object)

    this.lamp = indicator(this.root, '#5c9c92', 2.04, 1.4)
    this.lamp.position.y = 0.121
    this.light = new THREE.PointLight('#f4c542', 0, 5, 1.1)
    this.light.position.set(0, 1.85, 0)
    this.root.add(this.light)

    const positions = new THREE.BufferAttribute(new Float32Array(272 * 3), 3)
    const geometry = new THREE.BufferGeometry().setAttribute('position', positions)
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 3)
    this.rinse = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        color: '#99ffff',
        size: 0.09,
        transparent: true,
        opacity: 0.88,
        sizeAttenuation: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    )
    this.root.add(this.rinse)
    const jetMaterial = new THREE.MeshBasicMaterial({
      color: '#8efbff',
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    this.jets = Array.from({ length: 12 }, (_, index) => {
      const jet = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.025, 1.25, 6), jetMaterial)
      const side = index < 6 ? -1 : 1
      jet.position.set(((index % 3) - 1) * 0.42, 0.55 + (index % 6 >= 3 ? 0.83 : 0), side * 0.48)
      jet.rotation.x = Math.PI / 2 + side * 0.2
      this.root.add(jet)
      return jet
    })
  }

  private bindDoors(doors: THREE.Object3D[], travel: number) {
    this.doors = doors.map((object, index) => ({
      object,
      rest: object.position.x,
      travel: index ? -travel : travel,
    }))
    this.setDoors(this.doorProgress[0], this.doorProgress[1])
  }

  private setDoors(outer: number, inner: number) {
    this.doorProgress = [outer, inner]
    this.doors.forEach(({ object, rest, travel }, index) => {
      object.position.x = rest + this.doorProgress[index] * travel
    })
  }

  update(phase: string, progress: number, time: number, reduced: boolean) {
    const spray = phase === 'shower' || phase === 'exit-shower'
    const open = reduced ? 1 : Math.min(1, progress * 6, (1 - progress) * 7)
    this.setDoors(phase.startsWith('outer') ? open : 0, phase.startsWith('inner') ? open : 0)
    this.light.intensity = spray ? 3.5 : 0
    this.lamp.material.color.set(spray ? '#f4c542' : phase === 'office' ? '#b19c5d' : '#d7ad40')
    this.rinse.visible = spray && !reduced
    for (const jet of this.jets) jet.visible = this.rinse.visible
    if (!this.rinse.visible) return
    const particles = this.rinse.geometry.getAttribute('position')
    for (let index = 0; index < particles.count; index++) {
      const f = (time * (0.00083 + (index % 7) * 0.00005) + index * 0.6731) % 1
      const side = index % 2 ? 1 : -1
      const x = Math.sin(index * 12.137) * (0.76 + f * 0.29)
      const y = 0.29 + ((index * 0.31637) % 1) * 2.36 + 0.22 * f
      particles.setXYZ(index, x, y, side * (1.02 - f * 1.89))
    }
    particles.needsUpdate = true
  }
}
