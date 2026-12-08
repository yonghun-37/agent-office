import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { box } from './models';
import { at, configureProp, line, moveLine, propPalette } from './office-props';
import type { Artifact, Manifest, Station } from './types';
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

// A real equipment screen/placard remains attached to the machine at every zoom level.
export function sign(parent: THREE.Object3D, width: number, height: number,
  x: number, y: number, z: number, background: string, foreground: string, initial: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = Math.max(56, Math.round(canvas.width * height / width));
  const ctx = canvas.getContext('2d')!;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height),
    new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }));
  mesh.position.set(x, y, z);
  mesh.rotation.x = -0.40;
  parent.add(mesh);
  let current = initial;
  function draw(value: string) {
    current = value;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.fillStyle = foreground;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.round(canvas.height * 0.69)}px "IBM Plex Sans KR"`;
    ctx.fillText(value, canvas.width / 2, canvas.height * 0.48, canvas.width * 0.93);
    map.needsUpdate = true;
  }
  draw(initial);
  void document.fonts.ready.then(() => draw(current));
  return (value: string) => { if (current !== value) draw(value); };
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

export class DataFab {
  private slots = new Map<string, { pod: THREE.Group; home: THREE.Vector3; tag: THREE.Group; holdLabel: ReturnType<MapLabels['add']> }>();
  private spine: THREE.Vector3[];
  private trolley: THREE.Group;
  private hook: THREE.Mesh;
  private lights: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>[] = [];
  private scan: THREE.Mesh;
  private screen: ReturnType<typeof sign>;
  private payload: ReturnType<MapLabels['add']>;
  private dock: THREE.Vector3;
  private rail: THREE.CurvePath<THREE.Vector3> | undefined;
  private selected?: string;
  private elapsed = 0;
  private scanTime = 0;
  private state = '대기';
  private standby: string;
  private ohtLabel?: string;
  readonly tableNames: string[];

  constructor(private scene: THREE.Scene, spec: Manifest['cleanroom'], private labels: MapLabels, station: Station) {
    const { stocker, query_tool, oht_path } = spec;
    this.spine = oht_path.map((p) => new THREE.Vector3(...p));
    const shelf = at(scene, stocker.position);
    const worldSlots = stocker.slots.map((slot) => new THREE.Vector3(...slot.position));
    const minX = Math.min(...worldSlots.map((p) => p.x));
    const maxX = Math.max(...worldSlots.map((p) => p.x));
    const center = (maxX + minX) / 2 - shelf.position.x;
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
    labels.add(stocker.prop.params?.label ?? stocker.label, shelf.localToWorld(new THREE.Vector3(0, 0.15, 1.40)));
    this.tableNames = stocker.slots.map((slot) => slot.table);
    const body = carrierBody();
    for (const { table, position } of [...stocker.slots, { table: '공용 캐리어', position: stocker.generic_position }]) {
      const home = new THREE.Vector3(...position);
      const pod = body.clone();
      pod.position.copy(home);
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
    const rail = at(scene, [0, 0, 0]);
    for (let i = 1; i < this.spine.length; i++) {
      line(rail, this.spine[i - 1], this.spine[i], '#7d929b', 0.115);
      const top = new THREE.Vector3(0, 0.16, 0);
      line(rail, this.spine[i - 1].clone().add(top), this.spine[i].clone().add(top), '#cbd9dd', 0.065);
    }
    for (const p of [this.spine[0], this.spine[1], this.spine[2]]) {
      const outside = p === this.spine[0] ? -0.91 : 0.91;
      const foot = new THREE.Vector3(p.x + outside, 0.08, p.z - 0.68);
      const joint = new THREE.Vector3(foot.x, p.y + 0.20, foot.z);
      line(rail, foot, joint, '#a3b1b6', 0.09);
      line(rail, joint, p.clone().add(new THREE.Vector3(0, 0.18, 0)), '#97a9af', 0.09);
    }
    this.trolley = at(scene, [0, 0, 0]);
    this.trolley.position.copy(this.spine[0]);
    this.trolley.userData.mobilePart = true;
    const trolleyBody = at(this.trolley, [0, 0, 0]);
    enclosure(trolleyBody, porcelain, 1.38, 0.48, 0.86, 0, -0.20, 0);
    box(trolleyBody, '#325774', [1.32, 0.14, 0.91], [0, -0.20, 0]);
    box(trolleyBody, oht?.accent ?? '#f4c542', [0.30, 0.09, 0.045], [0.39, -0.18, 0.48]);
    configureProp(trolleyBody, oht);
    batchHardware(trolleyBody);
    this.hook = line(scene, this.spine[0], this.spine[0], propPalette(oht).get(steel) ?? steel, 0.045);
    configureProp(rail, { colors: oht?.colors });
    batchHardware(rail, true);
    this.hook.visible = false;
    this.payload = labels.add('', this.trolley.position, 0.72, 0.18);
    this.payload.color = '#2e6fd0';
    this.payload.visible = false;

    const consoleSpec = spec.instruments?.find(item => item.spot === station.spot);
    const tool = at(scene, station.position ?? consoleSpec?.position ?? query_tool.position);
    tool.rotation.y = station.yaw ?? consoleSpec?.yaw ?? 0;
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
    this.dock = tool.localToWorld(new THREE.Vector3(0, 0.96, 1.20));
    labels.add(station.label, tool.localToWorld(new THREE.Vector3(-0.78, 0.12, 2.35)));
    this.signal('대기');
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
      slot.holdLabel.visible = slot.tag.visible;
    }
    this.selected = undefined;
    this.elapsed = 0;
    this.trolley.position.copy(this.spine[0]);
    this.hook.visible = this.payload.visible = this.scan.visible = false;
  }

  private begin(table?: string) {
    this.reset();
    this.selected = table ?? '공용 캐리어';
    const slot = this.slots.get(this.selected)!;
    this.trolley.position.set(slot.home.x, this.spine[0].y, this.spine[0].z);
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
    this.rail!.getPointAt(THREE.MathUtils.smoothstep(t, 0, 1), position);
    const travelY = -1.57;
    const liftY = THREE.MathUtils.lerp(slot.home.y - position.y, travelY, rise);
    slot.pod.position.set(0, THREE.MathUtils.lerp(liftY, this.dock.y - position.y, lower),
      (1 - extension) * (slot.home.z - this.spine[0].z));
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
    return { moving, inAisle: moving && position.z > this.spine[0].z + 1.85 && lower === 0,
      state: this.state, table: this.selected! };
  }
}
