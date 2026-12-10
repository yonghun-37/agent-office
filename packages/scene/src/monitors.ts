import * as T from 'three'
import { sceneHash, type Assignment, type Office } from '@agent-office/world/scene'
import { createMonitorAtlas, screenStyles, tileHeight, tileWidth } from './monitor-atlas.js'

type Mode = Office['display']['monitorScreen']
export function monitorStyle(mode: Mode, item: string, slot: string, task: string) {
  if (mode && mode !== 'random') return mode
  const hash = sceneHash(JSON.stringify([item, slot, task]))
  return screenStyles[(hash ^ (hash >>> 16)) & 3]
}

export function monitorTask(assignments: Assignment[], id: string, owner?: string) {
  let last: Assignment | undefined
  for (let i = assignments.length - 1; i >= 0; i--) {
    const job = assignments[i]
    if (job.status === 'waiting' || (owner ? job.actor !== owner : job.place !== id)) continue
    if (job.status === 'running') return job
    last ??= job
  }
  return last
}

export type MonitorFace = (width: number, height: number, slot?: string) => T.Mesh<T.PlaneGeometry>

// Measured in the laptop GLB's root coordinates, just in front of its tilted glass.
export function attachLaptopScreen(model: T.Object3D, face: MonitorFace, slot = 'laptop') {
  const panel = face(0.406, 0.242, slot)
  panel.rotation.x = -0.18
  panel.position.set(0, 0.164, -0.144)
  model.add(panel)
}

type Panel = {
  id: string
  slot: string
  owner?: string
  mesh: T.Mesh<T.PlaneGeometry>
  column: number
  active: boolean
  tile: number
}

export class OfficeMonitors {
  private panels: Panel[] = []
  private lit = new T.MeshBasicMaterial({ toneMapped: false })
  private dark = new T.MeshBasicMaterial({ color: '#101820', toneMapped: false })
  private assignments: Assignment[] = []
  private sharedSeed = ''

  constructor(private mode: Mode) {}

  forItem(id: string, owner?: string): MonitorFace {
    return (width, height, slot = 'main') => {
      const mesh = new T.Mesh(new T.PlaneGeometry(width, height), this.dark)
      mesh.name = 'monitor/' + slot
      const panel = { id, slot, owner, mesh, column: -1, active: false, tile: -1 }
      this.panels.push(panel)
      this.sync(panel)
      return mesh
    }
  }

  setAssignments(assignments: Assignment[]) {
    this.assignments = assignments
    // Unattended lobby and wall displays rotate every eighth project task, even without a visitor.
    const milestone = Math.floor(assignments.length / 8) * 8
    this.sharedSeed = assignments[milestone - 1]?.id ?? ''
    for (const panel of this.panels) this.sync(panel)
  }

  private sync(panel: Panel) {
    const task = monitorTask(this.assignments, panel.id, panel.owner)
    const seed = task?.id ?? (panel.owner ? '' : this.sharedSeed)
    const style = monitorStyle(this.mode, panel.id, panel.slot, seed)
    panel.active = task?.status === 'running'
    if (style === 'off') return
    this.lit.map ??= createMonitorAtlas()
    panel.mesh.material = this.lit
    panel.column = screenStyles.indexOf(style)
    this.show(panel, 0)
  }

  private show(panel: Panel, frame: number) {
    const tile = panel.column + frame * screenStyles.length
    if (panel.column < 0 || tile === panel.tile) return
    panel.tile = tile
    const uv = panel.mesh.geometry.attributes.uv
    // Inset to texel centres at the border between neighbouring atlas frames.
    const left = (panel.column + 0.5 / tileWidth) / screenStyles.length
    const right = (panel.column + 1 - 0.5 / tileWidth) / screenStyles.length
    const top = 1 - (frame + 0.5 / tileHeight) / 2
    const bottom = 1 - (frame + 1 - 0.5 / tileHeight) / 2
    uv.setXY(0, left, top)
    uv.setXY(1, right, top)
    uv.setXY(2, left, bottom)
    uv.setXY(3, right, bottom)
    uv.needsUpdate = true
  }

  update(time: number, reduced: boolean) {
    const frame = reduced ? 0 : Math.floor(time / 700) % 2
    for (const panel of this.panels) this.show(panel, panel.active ? frame : 0)
  }

  setLampPower(power: number) {
    this.lit.color.setScalar(0.82 + 0.18 * power)
  }

  dispose() {
    for (const { mesh } of this.panels) mesh.geometry.dispose()
    this.lit.map?.dispose()
    this.lit.dispose()
    this.dark.dispose()
  }
}
