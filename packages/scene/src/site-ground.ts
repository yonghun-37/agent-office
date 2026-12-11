import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Office } from '@agent-office/world/scene'

export const siteGroundColor = 0x0b0d10

export function buildSiteGround(scene: T.Scene, office: Office) {
  const floors = Object.values(office.world.rooms).filter(room => !room.parent).map(room => room.bounds)
  if (!floors.length) return { dispose() {} }

  const left = Math.min(...floors.map(b => b[0]))
  const north = Math.min(...floors.map(b => b[1]))
  const right = Math.max(...floors.map(b => b[2]))
  const south = Math.max(...floors.map(b => b[3]))
  // Extend beyond the viewer and editor's far clips. At any wider view the
  // identical clear color also covers rays that do not hit the ground.
  const margin = 720
  const ground = new T.Mesh(
    new T.PlaneGeometry(right - left + 2 * margin, south - north + 2 * margin).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ color: siteGroundColor, toneMapped: false }),
  )
  ground.name = 'site-ground'
  ground.position.set((left + right) / 2, -0.38, (north + south) / 2)

  const pieces = floors.map(([l, n, r, s]) =>
    new T.BoxGeometry(r - l + 0.24, 0.33, s - n + 0.24).translate((l + r) / 2, -0.225, (n + s) / 2))
  const foundations = new T.Mesh(mergeGeometries(pieces), new T.MeshLambertMaterial({ color: '#89938c' }))
  for (const piece of pieces) piece.dispose()
  foundations.name = 'site-foundations'
  foundations.receiveShadow = true
  ground.raycast = foundations.raycast = () => {}
  scene.add(ground, foundations)
  return {
    dispose() {
      scene.remove(ground, foundations)
      for (const mesh of [ground, foundations]) {
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
