import { Vector3, type Camera, type Object3D } from 'three'

export interface EquipmentWarning {
  equipment: string
  label: string
  href: string
}

/** HTML links share the camera projection with their equipment and remain keyboard accessible. */
export function equipmentWarnings(host: HTMLElement, entities: Map<string, Object3D>) {
  const point = new Vector3()
  let entries: { link: HTMLAnchorElement; target: Object3D }[] = []
  function clear() {
    for (const { link } of entries) link.remove()
    entries = []
  }
  return {
    set(warnings: EquipmentWarning[]) {
      clear()
      for (const warning of warnings) {
        const target = entities.get(warning.equipment)
        if (!target) continue
        const link = document.createElement('a')
        link.className = 'equipment-warning'
        link.textContent = '!'
        link.title = warning.label
        link.setAttribute('aria-label', warning.label)
        link.href = warning.href
        host.append(link)
        entries.push({ link, target })
      }
    },
    update(camera: Camera) {
      for (const { link, target } of entries) {
        target.getWorldPosition(point)
        point.y += 2.8
        point.project(camera)
        link.hidden = Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1
        link.style.left = 50 + point.x * 50 + '%'
        link.style.top = 50 - point.y * 50 + '%'
      }
    },
    clear,
  }
}
