import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { box } from './models';
import { at, configureProp, line, moveLine, propPalette, sign } from './office-props';
export { sign } from './office-props';
import type { Artifact, Manifest, Position, Station } from './types';
import type { OfficeNavigation } from './office-layout';
import { planFabRails } from './fab-rails';
import { ProcessHoist } from './process-hoist';
import type { CarrierKind } from './oht-ports';
import { OhtFleet } from './oht-fleet';
import { propScale, type PropParams } from './props/catalog';
import type { MapLabels } from './labels';

const steel = '#728890';
const porcelain = '#e9eff0';
const ink = '#263941';
const amber = '#E0A21B';
const green = '#2F9E5F';
const red = '#D2392B';

function enclosure(parent: THREE.Object3D, color: string, w: number, h: number, d: number, x: number, y: number, z: number) {
  const shell = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 1, 0.09),
    new THREE.MeshStandardMaterial({ color, roughness: 0.46, metalness: 0.07 }));
  shell.position.set(x, y, z);
  parent.add(shell);
  return shell;
}

// Bake fixed pieces in the mount's local space. The mount can still move with its
// FOUP or trolley. Screens, signal lamps and other live pieces are left separate.
function batchHardware(group: THREE.Group, unlit = false, moving?: THREE.Mesh) {
  const parts: THREE.BufferGeometry[] = [];
  for (const part of [...group.children]) {
    if (!(part instanceof THREE.Mesh) || part === moving) continue;
    const paint = part.material;
    if (unlit ? !(paint instanceof THREE.MeshBasicMaterial) : !(paint instanceof THREE.MeshStandardMaterial)) continue;
    if (paint.map || paint.opacity < 1) continue;
    part.updateMatrix();
    const geometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry;
    geometry.applyMatrix4(part.matrix);
    geometry.deleteAttribute('uv');
    const count = geometry.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) paint.color.toArray(colors, i * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(geometry);
    part.removeFromParent();
    if (geometry !== part.geometry) part.geometry.dispose();
    paint.dispose();
  }
  if (!parts.length) return;
  const material = unlit ? new THREE.MeshBasicMaterial({ vertexColors: true }) :
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .64, metalness: .035 });
  const combined = mergeGeometries(parts)!;
  group.add(new THREE.Mesh(mergeVertices(combined), material));
  combined.dispose();
  for (const geometry of parts) geometry.dispose();
}

function carrierBody() {
  const body = new THREE.Group();
  enclosure(body, '#526c7f', 1.04, 0.82, 0.89, 0, 0.49, 0);
  enclosure(body, '#91b4c6', 1.10, 0.82, 0.25, 0, 0.49, 0.36);
  box(body, ink, [1.16, 0.105, 1.02], [0, 0.055, 0]);
  box(body, '#dae4e6', [0.47, 0.10, 0.38], [0, 0.96, 0]);
  for (const side of [-1, 1]) {
    box(body, '#486571', [0.050, 0.54, 0.51], [side * 0.54, 0.48, 0]);
    for (const y of [0.31, 0.45, 0.59]) box(body, '#aac4ce', [0.09, 0.046, 0.51], [side * 0.55, y, 0]);
  }
  for (const y of [0.32, 0.45, 0.58]) box(body, '#6b8592', [0.8, 0.036, 0.034], [0, y, 0.503]);
  batchHardware(body);
  body.userData.mobilePart = true;
  return body;
}

function trolleyModel(oht?: PropParams) {
  const trolley = new THREE.Group();
  trolley.userData.mobilePart = true;
  const trolleyBody = at(trolley, [0, 0, 0]);
  enclosure(trolleyBody, porcelain, 1.38, 0.48, 0.86, 0, -0.20, 0);
  box(trolleyBody, '#325774', [1.32, 0.14, 0.91], [0, -0.20, 0]);
  box(trolleyBody, oht?.accent ?? '#f4c542', [0.30, 0.09, 0.045], [0.39, -0.18, 0.48]);
  configureProp(trolleyBody, oht);
  batchHardware(trolleyBody);
  return trolley;
}

// Both beams share a rounded joint at each endpoint. Short ceiling hangers
// keep the walking aisles open underneath the network.
function railModel(paths: Position[][], params?: PropParams) {
  const rail = new THREE.Group();
  const joints = new Set<string>();
  for (const path of paths) {
    for (const [i, point] of path.entries()) {
      const end = new THREE.Vector3(...point);
      const key = point.join(',');
      if (!joints.has(key)) {
        joints.add(key);
        for (const [dy, radius, color] of [[0, .115, '#7d929b'], [.16, .065, '#cbd9dd']] as const) {
          const joint = new THREE.Mesh(new THREE.SphereGeometry(radius, 8, 6), new THREE.MeshBasicMaterial({ color }));
          joint.position.copy(end).y += dy;
          rail.add(joint);
        }
      }
      if (!i) continue;
      const start = new THREE.Vector3(...path[i - 1]);
      const length = start.distanceTo(end);
      if (!length) continue;
      line(rail, start, end, '#7d929b', .115);
      const top = new THREE.Vector3(0, .16, 0);
      line(rail, start.clone().add(top), end.clone().add(top), '#cbd9dd', .065);
      const hangers = Math.floor(length / 5);
      for (let j = 0; j < hangers; j++) {
        const at = start.clone().lerp(end, (j + .5) / hangers);
        line(rail, at, at.clone().add(new THREE.Vector3(0, .65, 0)), '#9babb1', .052);
        box(rail, '#8fa1a9', [.42, .09, .37], [at.x, at.y + .65, at.z]);
      }
    }
  }
  configureProp(rail, { colors: params?.colors });
  batchHardware(rail, true);
  batchHardware(rail);
  return rail;
}

export class DataFab {
  private slots = new Map<string, { pod: THREE.Group; home: THREE.Vector3; tag: THREE.Group; holdLabel: ReturnType<MapLabels['add']> }>();
  private spine: THREE.Vector3[] = [];
  private railModel?: THREE.Group;
  private processFleet?: OhtFleet;
  private processDocks = new Map<string, { mount: THREE.Group; carrier: CarrierKind }>();
  private lotCars: ProcessHoist[] = [];
  private handoff: THREE.Group;
  private trolley: THREE.Group;
  private hook: THREE.Mesh;
  private lights: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>[] = [];
  private scan: THREE.Mesh;
  private screen: ReturnType<typeof sign>;
  private payload: ReturnType<MapLabels['add']>;
  private dock = new THREE.Vector3();
  private pickupOffset = new THREE.Vector3();
  private pickupRailLength = 0;
  private shelfYaw: number;
  private dockYaw: number;
  private rail: THREE.CurvePath<THREE.Vector3> | undefined;
  private selected?: string;
  private elapsed = 0;
  private scanTime = 0;
  private state = '대기';
  private standby: string;
  private ohtLabel?: string;
  readonly tableNames: string[];

  constructor(private scene: THREE.Scene, spec: Manifest['cleanroom'], private labels: MapLabels, station: Station, obstacles: OfficeNavigation['obstacles']) {
    const { stocker, query_tool } = spec;
    const shelf = at(scene, stocker.position);
    this.shelfYaw = stocker.yaw ?? 0;
    shelf.rotation.y = this.shelfYaw;
    const localSlots = stocker.slots.map(slot => shelf.worldToLocal(new THREE.Vector3(...slot.position)));
    const minX = Math.min(...localSlots.map((p) => p.x));
    const maxX = Math.max(...localSlots.map((p) => p.x));
    const center = (maxX + minX) / 2;
    const span = maxX - minX + 1.65;
    for (const y of [0.22, 1.54]) {
      box(shelf, '#adbdc2', [span, 0.19, 1.62], [center, y, 0]);
      box(shelf, '#edf3f4', [span, 0.13, 0.10], [center, y, 0.84]);
    }
    box(shelf, '#758e98', [span, 0.12, 0.10], [center, 2.93, -0.72]);
    for (const x of [center - span / 2 + 0.08, center, center + span / 2 - 0.08]) {
      box(shelf, steel, [0.13, 3.06, 0.16], [x, 1.56, -0.72]);
    }
    box(shelf, '#bbc9cd', [span, 2.86, 0.09], [center, 1.6, -0.78]);
    configureProp(shelf, stocker.prop.params);
    batchHardware(shelf);
    const shelfPlate = labels.add(stocker.prop.params?.label ?? stocker.label, shelf.localToWorld(new THREE.Vector3(0, 0.15, 1.40)));
    const stockerId = spec.instruments?.find(item=>item.prop.type === 'stocker')?.id;
    if (stockerId) shelfPlate.editKey = 'instrument:'+stockerId;
    this.tableNames = stocker.slots.map((slot) => slot.table);
    const body = carrierBody();
    for (const { table, position } of [...stocker.slots, { table: '공용 캐리어', position: stocker.generic_position }]) {
      const home = new THREE.Vector3(...position);
      const pod = body.clone();
      pod.position.copy(home);
      pod.rotation.y = this.shelfYaw;
      scene.add(pod);
      sign(pod, 1.01, 0.20, 0, 0.78, 0.51, '#253943', '#ffffff', table);
      const tag = at(pod, [0.34, 0.35, 0.544]);
      box(tag, amber, [0.45, 0.35, 0.04], [0, 0, 0]);
      sign(tag, 0.45, 0.32, 0, 0, 0.033, '#e0a21b', '#30260c', '보류');
      tag.visible = false;
      const holdLabel = labels.add(`${table} 보류`, home.clone().add(new THREE.Vector3(0, 1.16, 0.62)), 0.19, 0.08);
      holdLabel.color = amber;
      holdLabel.visible = false;
      this.slots.set(table, { pod, home, tag, holdLabel });
    }
    const oht = spec.oht_prop.params;
    this.ohtLabel = oht?.label;
    this.handoff = at(scene, [0, 0, 0]);
    box(this.handoff, '#aabac0', [1.4, .14, 1.32], [0, -.07, 0]);
    box(this.handoff, ink, [.98, .06, .9], [0, -.025, 0]);
    box(this.handoff, steel, [.55, 1.6, .70], [0, -.9, 0]);
    batchHardware(this.handoff);
    this.trolley = trolleyModel(oht);
    scene.add(this.trolley);
    this.hook = line(scene, this.trolley.position, this.trolley.position, propPalette(oht).get(steel) ?? steel, .045);
    this.hook.visible = false;
    this.payload = labels.add('', this.trolley.position, 0.72, 0.18);
    this.payload.color = '#2e6fd0';
    this.payload.visible = false;

    const consoleSpec = spec.instruments?.find(item => item.spot === station.spot);
    const tool = at(scene, station.position ?? consoleSpec?.position ?? query_tool.position);
    this.dockYaw = station.yaw ?? consoleSpec?.yaw ?? 0;
    tool.rotation.y = this.dockYaw;
    const params = station.prop.params ?? consoleSpec?.prop.params;
    box(tool, '#91a2aa', [4.4, 0.20, 3.18], [-0.65, 0.12, -0.10]);
    enclosure(tool, porcelain, 4.02, 2.78, 2.25, -0.63, 1.58, -0.46);
    box(tool, '#728b9a', [3.95, 0.10, 2.22], [-0.63, 0.45, -0.46]);
    enclosure(tool, ink, 1.85, 1.36, 0.12, -1.44, 1.75, 0.71);
    enclosure(tool, '#597a86', 1.56, 1.10, 0.13, -1.44, 1.75, 0.75);
    this.scan = box(tool, params?.accent ?? '#67f0b5', [1.53, 0.065, 0.15], [-1.44, 1.75, 0.80]);
    this.scan.visible = false;
    this.scan.userData.mobilePart = true;
    enclosure(tool, ink, 1.37, 1.48, 0.14, 0.19, 1.45, 0.73);
    box(tool, '#aabac0', [1.62, 0.19, 1.23], [0, 0.80, 1.18]);
    box(tool, ink, [1.41, 0.07, 1.07], [0, 0.92, 1.20]);
    // Separate operator input from the FOUP load port.
    enclosure(tool, '#b6c6c9', 1.46, .10, .75, -1.44, .805, 1.78);
    box(tool, ink, [.58, .036, .24], [-1.44, .873, 1.87]);
    box(tool, ink, [.11, .045, .16], [-1.02, .878, 1.87]);
    this.standby = params?.label ?? '조회 대기';
    this.screen = sign(tool, 1.72, 0.55, -1.44, 2.61, 0.74, '#253943', '#dcfff0', this.standby);
    const postX = 0.98;
    box(tool, steel, [0.10, 0.40, 0.10], [postX, 3.05, -0.64]);
    for (const [i] of [green, amber, red].entries()) {
      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.20, 12), new THREE.MeshBasicMaterial());
      lamp.position.set(postX, 3.27 + i * 0.225, -0.64);
      tool.add(lamp);
      this.lights.push(lamp);
    }
    configureProp(tool, params);
    batchHardware(tool, false, this.scan);
    const toolPlate = labels.add(station.label, tool.localToWorld(new THREE.Vector3(-0.78, 0.12, 2.35)));
    toolPlate.editKey = consoleSpec ? 'instrument:'+consoleSpec.id : 'station:'+station.id;
    this.rebuildOhtNetwork(spec, station, obstacles);
    this.signal('대기');
  }

  rebuildOhtNetwork(spec: Manifest['cleanroom'], station: Station, obstacles: OfficeNavigation['obstacles']) {
    const { ports, network, delivery, dock } = planFabRails(spec, station, obstacles);
    const params = spec.oht_prop.params;
    const [sx,,sz] = propScale(params?.scale);
    const spacing = Math.max(2.2, Math.hypot(1.38 * sx, 1.01 * sz) + .1);
    const fleet = network && new OhtFleet(network, spacing);
    const model = railModel([delivery, ...(network?.polylines ?? [])], params);
    const selected = this.selected, elapsed = this.elapsed;
    this.reset();
    if (this.railModel) {
      this.railModel.removeFromParent();
      this.railModel.traverse(part => {
        if (part instanceof THREE.Mesh) {
          part.geometry.dispose();
          part.material.dispose();
        }
      });
    }
    this.scene.add(model);
    this.railModel = model;
    this.spine = delivery.map(p => new THREE.Vector3(...p));
    this.trolley.position.copy(this.spine[0]);
    this.dock.set(...dock);
    for (const { mount } of this.processDocks.values()) mount.removeFromParent();
    this.processDocks.clear();
    for (const port of ports) {
      const mount = at(this.scene, port.position);
      mount.name = port.id + '-load-port';
      mount.rotation.y = port.yaw;
      this.processDocks.set(port.id, { mount, carrier: port.carrier });
    }
    const stocker = spec.instruments?.find(item => item.prop.type === 'stocker');
    const handoff = ports.find(p => p.id === 'instrument-' + (stocker?.id ?? 'stocker'));
    this.handoff.visible = !!handoff;
    if (handoff) {
      this.handoff.position.set(...handoff.position);
      this.handoff.rotation.y = handoff.yaw;
    }
    this.processFleet = fleet;
    const count = fleet?.poses.length ?? 0;
    while (this.lotCars.length < count) {
      const car = this.trolley.clone();
      car.name = 'process-oht-' + (this.lotCars.length + 1);
      const lotId = 'PKG-' + String(this.lotCars.length + 1).padStart(3, '0');
      const hoist = new ProcessHoist(car, lotId, propPalette(params).get(steel) ?? steel);
      void hoist.load().catch(error => console.warn('공정 캐리어 GLB 로드 실패', error));
      this.scene.add(car);
      this.lotCars.push(hoist);
    }
    for (const [i, hoist] of this.lotCars.entries()) {
      hoist.car.visible = hoist.lot.visible = i < count;
      if (i >= count) hoist.car.add(hoist.lot);
    }
    this.updateLots(0, false);
    if (selected) {
      this.begin(selected);
      this.elapsed = elapsed;
    }
  }

  private updateLots(dt: number, reduced: boolean) {
    this.processFleet?.update(dt, reduced);
    for (const [i, pose] of (this.processFleet?.poses ?? []).entries()) {
      const kind = this.processDocks.get(pose.carrierPort)!.carrier;
      const dock = pose.port ? this.processDocks.get(pose.port)!.mount : undefined;
      this.lotCars[i].update(pose, kind, dock);
    }
  }

  transport() { return { table: this.selected, elapsed: this.elapsed }; }

  restore(state: ReturnType<DataFab['transport']>) {
    if (state.table && this.slots.has(state.table)) {
      this.begin(state.table);
      this.elapsed = state.elapsed;
    }
  }

  hold(tables: Set<string>) {
    for (const [name, slot] of this.slots) {
      slot.tag.visible = tables.has(name);
      slot.holdLabel.visible = slot.tag.visible && name !== this.selected;
    }
  }

  reset() {
    if (this.selected) {
      const slot = this.slots.get(this.selected)!;
      this.scene.attach(slot.pod);
      slot.pod.position.copy(slot.home);
      slot.pod.rotation.y = this.shelfYaw;
      slot.holdLabel.visible = slot.tag.visible;
    }
    this.selected = undefined;
    this.elapsed = 0;
    if (this.spine.length) this.trolley.position.copy(this.spine[0]);
    this.hook.visible = this.payload.visible = this.scan.visible = false;
  }

  private begin(table?: string) {
    this.reset();
    this.selected = table ?? '공용 캐리어';
    const slot = this.slots.get(this.selected)!;
    // Project the slot onto the pickup rail, which rotates with the stocker.
    const railAxis = this.spine[1].clone().sub(this.spine[0]).setY(0).normalize();
    const along = slot.home.clone().sub(this.spine[0]).dot(railAxis);
    this.trolley.position.copy(this.spine[0]).addScaledVector(railAxis, along);
    this.pickupOffset.copy(slot.home).sub(this.trolley.position);
    this.pickupRailLength = this.trolley.position.distanceTo(this.spine[1]);
    this.rail = new THREE.CurvePath<THREE.Vector3>();
    const points = [this.trolley.position.clone(), ...this.spine.slice(1)];
    for (let i = 1; i < points.length; i++) {
      if (points[i - 1].distanceToSquared(points[i]) > 0.001) this.rail.add(new THREE.LineCurve3(points[i-1], points[i]));
    }
    const label = this.ohtLabel ? this.ohtLabel + ' · ' + this.selected : this.selected;
    this.labels.rename(this.payload, label);
    this.trolley.attach(slot.pod);
    slot.holdLabel.visible = false;
  }

  private signal(state: string) {
    this.state = state;
    const active = state === '알람' ? 2 : state === '가동' ? 0 : 1;
    this.lights.forEach((lamp, i) => lamp.material.color.set(active === i ? [green, amber, red][i] : '#6b777d'));
  }

  // Lift the selected physical pod out of its slot, carry it under the rail and lower it onto the load port.
  update(active: boolean, table: string | undefined, event: {status: string; tool_kind?: string | null; artifact?: Artifact | null} | undefined,
    dt: number, reduced: boolean, atConsole = active) {
    this.updateLots(dt, reduced);
    if (!reduced) this.scanTime += dt * (atConsole ? 4.5 : .85);
    this.scan.position.y = 1.75 + (reduced ? 0 : Math.sin(this.scanTime) * (atConsole ? .47 : .19));
    this.scan.scale.x = atConsole ? 1 : .58;
    if (!active) {
      if (this.selected) this.reset();
      this.signal(atConsole ? '가동' : '대기');
      this.scan.visible = true;
      this.screen(this.standby);
      return { moving: false, inAisle: false, state: this.state, table: '' };
    }
    if (this.selected !== (table ?? '공용 캐리어')) this.begin(table);
    this.elapsed = reduced ? 2.80 : this.elapsed + dt;
    const slot = this.slots.get(this.selected!)!;
    const position = this.trolley.position;
    // The stocker extends the pod past the shelf lip before the OHT lifts it.
    const extension = THREE.MathUtils.smoothstep(this.elapsed, 0, 0.33);
    const rise = THREE.MathUtils.smoothstep(this.elapsed, 0.33, 0.76);
    const t = THREE.MathUtils.clamp((this.elapsed - 0.76) / 1.60, 0, 1);
    const lower = THREE.MathUtils.smoothstep(this.elapsed, 2.36, 2.79);
    const moving = lower < 1;
    if (reduced) position.copy(this.spine[0]);
    else this.rail!.getPointAt(THREE.MathUtils.smoothstep(t, 0, 1), position);
    const travelY = -1.57;
    const liftY = THREE.MathUtils.lerp(slot.home.y - position.y, travelY, rise);
    slot.pod.position.set((1 - extension) * this.pickupOffset.x, THREE.MathUtils.lerp(liftY, this.dock.y - position.y, lower),
      (1 - extension) * this.pickupOffset.z);
    slot.pod.rotation.y = THREE.MathUtils.lerp(this.shelfYaw, this.dockYaw, t);
    if (!moving && slot.pod.parent === this.trolley) {
      this.scene.attach(slot.pod);
      slot.pod.position.copy(this.dock);
    } else if (slot.pod.parent === this.scene) slot.pod.position.copy(this.dock);
    const failed = event?.status === 'failed' || Boolean(event?.artifact?.error);
    this.signal(failed ? '알람' : moving || !atConsole || event?.status === 'waiting' ? '대기' : '가동');
    this.payload.visible = moving;
    this.hook.visible = moving && extension >= 1;
    if (this.hook.visible) moveLine(this.hook, position, slot.pod.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.94, 0)));
    this.scan.visible = true;
    const m = event?.artifact?.metrics;
    this.screen(failed ? (event?.tool_kind === 'sql' ? 'SQL 오류' : '분석 오류') : m?.rows != null || m?.ms != null
      ? [m.rows != null ? `${m.rows}행` : '', m.ms != null ? `${m.ms} ms` : ''].filter(Boolean).join('  ')
      : moving ? '캐리어 수신 중' : this.state);
    const travel = this.rail!.getLength() * THREE.MathUtils.smoothstep(t, 0, 1);
    return { moving, inAisle: moving && travel > this.pickupRailLength + 1.85 && lower === 0,
      state: this.state, table: this.selected! };
  }
}
