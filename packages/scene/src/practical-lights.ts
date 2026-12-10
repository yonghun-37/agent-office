import * as T from 'three'
import type { Bounds } from '@agent-office/world/scene'

// Pooling the lamp light onto the floor avoids a shadow or point light per prop.
export function practicalLights() {
  const screen = new T.MeshStandardMaterial({ roughness: 0.44, emissive: '#66b4b0', emissiveIntensity: 0.03 })
  const shades = new Set<T.MeshStandardMaterial>()
  let shadePower = 0
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d')!
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  gradient.addColorStop(0, 'rgba(255,199,119,0.90)')
  gradient.addColorStop(0.35, 'rgba(255,185,97,0.56)')
  gradient.addColorStop(1, 'rgba(255,172,89,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 64, 64)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  const pool = new T.MeshBasicMaterial({
    map,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: T.AdditiveBlending,
  })
  return {
    screen,
    shade(material: T.MeshStandardMaterial) {
      const result = material.clone()
      result.emissive.set('#ffc47f')
      result.emissiveIntensity = shadePower
      shades.add(result)
      return result
    },
    lamp(scene: T.Scene, mount: T.Group, bounds: Bounds) {
      const { x, z } = mount.position
      const radius = 2.3 * Math.max(mount.scale.x, mount.scale.z)
      const left = Math.max(bounds[0], x - radius),
        right = Math.min(bounds[2], x + radius)
      const top = Math.max(bounds[1], z - radius),
        bottom = Math.min(bounds[3], z + radius)
      const w = right - left,
        d = bottom - top
      if (w <= 0 || d <= 0) return
      const floor = new T.PlaneGeometry(w, d)
      const uv = floor.attributes.uv
      for (let i = 0; i < uv.count; i++)
        uv.setXY(
          i,
          (left - x + radius + uv.getX(i) * w) / (2 * radius),
          (z - bottom + radius + uv.getY(i) * d) / (2 * radius),
        )
      const spill = new T.Mesh(floor, pool)
      spill.position.set((left + right) / 2, 0.04, (top + bottom) / 2)
      spill.rotation.x = -Math.PI / 2
      scene.add(spill)
    },
    setLampPower(power: number) {
      screen.emissiveIntensity = 0.07 + 0.82 * power
      shadePower = 0.68 * power
      for (const shade of shades) shade.emissiveIntensity = shadePower
      pool.opacity = 0.52 * power
    },
  }
}
