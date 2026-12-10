import { CurvePath, Group, LineCurve3, MathUtils, Object3D, Vector3 } from 'three'
import {
  buildOhtNetwork,
  dockApproach,
  itemBounds,
  OHT_HEIGHT,
  transform,
  type Office,
  type Position,
} from '@agent-office/world/scene'
import { ohtRoute } from './oht-fleet.js'
import { trolleyModel } from './hardware.js'
import { line, moveLine } from './office-props.js'

interface Delivery {
  shelf: string
  terminal: string
  path: Position[]
  dock: Position
  yaw: number
}

// Query assignments expose the station, while table names may be private.
// The unlabelled shelf slot is the shared FOUP for that case.
export function queryDelivery(office: Office, shelfId: string): Delivery | undefined {
  const shelf = office.world.items[shelfId]
  const slot = shelf.slots?.find((s) => !s.tableLabel)
  const room = office.world.rooms[shelf.room]
  if (!slot || !room) return
  const nearby = Object.entries(office.world.items).filter(([, i]) => i.room === shelf.room)
  const footprints = nearby.filter(([, i]) => i.footprint).map(([id, i]) => ({ id, bounds: itemBounds(i) }))
  const lip = Math.max(...shelf.slots!.map((s) => s.offset[2])) + 2.325
  const start = (z: number) => transform([slot.offset[0], 0, z], shelf.pose, shelf.scale)
  const pickup = { id: shelfId, position: start(lip), approach: start(lip + 0.9) }
  for (const [id, item] of nearby) {
    if (item.type !== 'queryTool') continue
    const dock = transform([0, 0.96, 1.2], item.pose, item.scale)
    const yaw = MathUtils.degToRad(item.pose[3])
    const approach = dockApproach(item, dock, Math.sin(yaw), Math.cos(yaw))
    const network = buildOhtNetwork([pickup, { id, position: dock, approach }], room.bounds, footprints)
    const path = ohtRoute(network, shelfId, id)
    if (path.length > 1)
      return {
        shelf: shelfId,
        terminal: id,
        path: path.map(([x, , z]) => [x, OHT_HEIGHT + 2.3, z]),
        dock,
        yaw,
      }
  }
}

export class QueryShuttle {
  readonly car = trolleyModel()
  private route = new CurvePath<Vector3>()
  private elapsed = 0
  private home: Vector3
  private homeYaw: number
  private hook
  private tip = new Vector3()
  private dock: Vector3

  constructor(
    scene: Object3D,
    private pod: Group,
    private delivery: Delivery,
  ) {
    this.home = pod.getWorldPosition(new Vector3())
    this.homeYaw = Math.atan2(pod.matrixWorld.elements[8], pod.matrixWorld.elements[10])
    scene.attach(pod)
    this.car.userData.entity = pod.userData.entity = delivery.shelf
    this.dock = new Vector3(...delivery.dock)
    const points = delivery.path.map((p) => new Vector3(...p))
    for (let i = 1; i < points.length; i++) {
      this.route.add(new LineCurve3(points[i - 1], points[i]))
    }
    this.car.position.copy(points[0])
    scene.add(this.car)
    this.hook = line(scene, points[0], points[0], '#728890', 0.035)
    this.hook.visible = false
  }

  update(active: boolean, dt: number, reduced: boolean) {
    const end = 2.8
    const target = active ? end : 0
    if (target === this.elapsed) return
    this.elapsed = reduced ? target : MathUtils.clamp(this.elapsed + (active ? dt : -dt), 0, end)
    const extend = MathUtils.smoothstep(this.elapsed, 0, 0.33)
    const lift = MathUtils.smoothstep(this.elapsed, 0.33, 0.76)
    const travel = MathUtils.smoothstep(this.elapsed, 0.76, 2.36)
    const lower = MathUtils.smoothstep(this.elapsed, 2.36, end)
    this.car.userData.entity = this.pod.userData.entity =
      travel === 1 ? this.delivery.terminal : this.delivery.shelf
    const position = this.route.getPointAt(travel, this.car.position)
    this.pod.position.copy(this.home).lerp(position, extend)
    this.pod.position.y = MathUtils.lerp(
      MathUtils.lerp(this.home.y, position.y - 1.57, lift),
      this.dock.y,
      lower,
    )
    this.pod.rotation.y = MathUtils.lerp(this.homeYaw, this.delivery.yaw, travel)
    this.hook.visible = extend === 1 && lower < 1
    if (this.hook.visible) {
      this.tip.copy(this.pod.position).y += 0.94
      moveLine(this.hook, position, this.tip)
    }
  }
}
