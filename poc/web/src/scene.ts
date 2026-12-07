import * as THREE from 'three';
import { AnomalyScene } from './anomaly-scene';
import { MapLabels } from './labels';
import type { MapLabel } from './labels';
import { Asset, box, characterAsset, dark, stationPrimitive } from './models';
import { WorkSpots, workSpotsFor } from './slots';
import { StationMotion } from './station-motion';
import type { AnalysisReport, Handoff, Lot, Manifest, Status, StepEvent } from './types';

const aisle = 2.5;
const walkingSpeed = 8;
const defaultQueueOrigin: [number, number] = [0.5, 4.3];
const defaultQueueStep: [number, number] = [0, 1.02];
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const colors = {
  idle: '#819ba9', running: '#29b49c', waiting: '#e7ad35', failed: '#e16866',
};
const beaconColors = {
  idle: new THREE.Color(colors.idle), running: new THREE.Color(colors.running),
  waiting: new THREE.Color(colors.waiting), failed: new THREE.Color(colors.failed),
};
const priority: Record<Status, number> = {
  cancelled: 0, succeeded: 1, failed: 2, waiting: 3, started: 4, running: 4,
};

function statusTone(status?: Status) {
  if (status === 'started' || status === 'running') return 'running';
  if (status === 'waiting' || status === 'failed') return status;
  return 'idle';
}

interface Station {
  id: string;
  asset: Asset;
  motion?: StationMotion;
  light: THREE.MeshBasicMaterial;
  position: THREE.Vector3;
  spots: [number, number][];
  flashUntil: number;
  status?: Status;
}

interface Operator {
  root: THREE.Group;
  asset: Asset;
  ring: THREE.MeshBasicMaterial;
  tag: MapLabel;
  closed: boolean;
  complete: boolean;
  status: Status;
  parked: boolean;
  queued: boolean;
  waypoints: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  waypoint: number;
  finishedSince?: number;
  parkingSpot: number;
  zone?: string;
  analyst: boolean;
}

function grid(scene: THREE.Scene, start: number, end: number) {
  const lines: number[] = [];
  for (let x = Math.ceil(start); x < end; x += 1) {
    lines.push(x, 0.012, -3.8, x, 0.012, 6.4);
  }
  for (let z = -3; z <= 6; z += 1) {
    lines.push(start, 0.012, z, end, 0.012, z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  scene.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: '#c5d2dc' })));
}

export class Cleanroom {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera();
  private renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  private labels: MapLabels;
  private labelsDirty = true;
  private stations = new Map<string, Station>();
  private stationList: Station[] = [];
  private operators = new Map<string, Operator>();
  private operatorList: Operator[] = [];
  private ringGeometry = new THREE.RingGeometry(0.27, 0.34, 24);
  private nextParkingSpot = 0;
  private spots: WorkSpots;
  private anomaly?: AnomalyScene;
  private queueOrigin: [number, number];
  private queueStep: [number, number];
  private lots: Lot[] = [];
  private previous = performance.now();
  private left: number;
  private right: number;

  constructor(
    private viewport: HTMLElement, private manifest: Manifest, showReports: (reports: AnalysisReport[]) => void,
  ) {
    const zones = Object.entries(manifest.zones);
    this.left = Math.min(...zones.map(([, zone]) => zone.position[0]));
    this.right = Math.max(...zones.map(([, zone]) => zone.position[0]));
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    this.viewport.append(this.renderer.domElement);
    this.labels = new MapLabels(viewport);
    this.queueOrigin = manifest.layout?.queueOrigin ?? defaultQueueOrigin;
    this.queueStep = manifest.layout?.queueStep ?? defaultQueueStep;

    this.scene.add(new THREE.HemisphereLight('#f4fbff', '#8a9ba7', 2.0));
    const key = new THREE.DirectionalLight('#fff5e5', 2.25);
    key.position.set(-10, 18, 12);
    this.scene.add(key);

    this.buildFloor();
    for (const spec of manifest.environment ?? []) {
      const fallback = spec.fallback ? stationPrimitive(spec.fallback, spec.color ?? dark) : new THREE.Group();
      const asset = new Asset(spec, fallback);
      asset.object.position.set(...spec.position);
      this.scene.add(asset.object);
    }
    for (const [id, zone] of zones) this.buildStation(id, zone);
    this.spots = new WorkSpots(new Map(zones.map(([id]) => [id, this.stations.get(id)!.spots.length])));
    if (manifest.analysis_room) {
      this.anomaly = new AnomalyScene(this.scene, this.labels, manifest, manifest.analysis_room, showReports);
    }
    new ResizeObserver(() => this.resize()).observe(this.viewport);
    this.resize();
    this.renderer.setAnimationLoop((time) => this.animate(time));
  }

  private buildFloor() {
    const start = this.left - 2.7;
    const end = this.right + 3.4;
    const span = end - start;
    const center = (start + end) / 2;
    box(this.scene, '#728ca0', [span + 0.55, 0.28, 10.7], [center, -0.42, 1.3]);
    box(this.scene, '#e2e9ed', [span, 0.29, 10.2], [center, -0.145, 1.3]);
    grid(this.scene, start, end);

    for (const z of [1.78, 3.55]) {
      box(this.scene, '#7795a8', [span - 0.8, 0.018, 0.034], [center, 0.022, z]);
    }
    for (let x = start + 1; x < end - 0.5; x += 1.25) {
      box(this.scene, '#7899ab', [0.38, 0.018, 0.035], [x, 0.025, aisle]);
    }
    for (const z of [4.2, 6.1]) {
      box(this.scene, '#75aaa9', [4.82, 0.025, 0.045], [this.right + 0.47, 0.025, z]);
    }
    for (const x of [this.right - 1.94, this.right + 2.88]) {
      box(this.scene, '#75aaa9', [0.045, 0.025, 1.9], [x, 0.025, 5.15]);
    }
    this.labels.add('IDLE BAY', new THREE.Vector3(this.right + 0.45, 0.68, 5.83));
  }

  private buildStation(id: string, zone: Manifest['zones'][string]) {
    const [x, y, z] = zone.position;
    const spec = this.manifest.stations[zone.station] ?? {};
    const accent = spec.color ?? '#6b8ca3';
    const base = new THREE.Group();
    base.position.set(x, y, z);
    this.scene.add(base);
    box(base, '#a5b8c5', [3.1, 0.17, 2.35], [0, 0.085, 0]);
    box(base, '#d3dfe6', [2.99, 0.04, 2.26], [0, 0.18, 0]);
    box(base, accent, [2.99, 0.055, 0.068], [0, 0.151, 1.19]);
    const fallback = stationPrimitive(spec.fallback ?? spec.asset?.split(':')[1] ?? zone.station, accent);
    const asset = new Asset(spec, fallback, (model) => motion?.bind(model));
    asset.object.position.y = 0.205;
    base.add(asset.object);
    const motion = spec.motion ? new StationMotion(asset.object, spec.motion) : undefined;

    const light = new THREE.MeshBasicMaterial({ color: beaconColors.idle });
    const beacon = new THREE.Group();
    const beaconPosition = spec.beaconPosition ?? this.manifest.layout?.beaconPosition ?? [-1.39, 1.83, 0.96];
    beacon.position.set(...beaconPosition);
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.042, 0.058, Math.max(0.1, beacon.position.y - 0.205), 8),
      new THREE.MeshStandardMaterial({ color: dark, roughness: 0.8 }),
    );
    stem.position.y = (0.2 - beacon.position.y) / 2;
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.103, 0.103, 0.24, 12), light);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.106, 0.106, 0.046, 12), stem.material);
    cap.position.y = 0.139;
    beacon.add(stem, lens, cap);
    base.add(beacon);
    this.labels.add(zone.label, new THREE.Vector3(x, y + 2.9, z - 0.05), 0, 0, -28);
    const station = {
      id, asset, light, motion, flashUntil: 0, position: base.position,
      spots: workSpotsFor(zone, this.manifest.layout?.workSpots),
    };
    this.stations.set(id, station);
    this.stationList.push(station);
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.viewport;
    if (width === 0 || height === 0) return;
    const aspect = width / height;
    const center = (this.left + this.right) / 2;
    const narrow = aspect < 1.25;
    this.camera.position.set(center - (narrow ? 46 : 23), narrow ? 39 : 33, narrow ? 19 : 34);
    this.camera.lookAt(center, narrow ? 1.2 : 0.85, narrow ? 1.35 : 1.15);
    this.camera.updateMatrixWorld();
    let halfHeight = Math.max(10.15, (this.right - this.left + 6) / (2 * aspect));
    if (narrow) {
      const corner = new THREE.Vector3();
      halfHeight = 0;
      for (const x of [this.left - 3, this.right + 3.7]) {
        for (const y of [-0.56, 3.5]) {
        for (const z of [-4.05, this.anomaly ? 7.65 : 6.65]) {
            corner.set(x, y, z).applyMatrix4(this.camera.matrixWorldInverse);
            halfHeight = Math.max(halfHeight, Math.abs(corner.y) + 0.33, (Math.abs(corner.x) + 0.55) / aspect);
          }
        }
      }
    }
    this.camera.top = halfHeight;
    this.camera.bottom = -halfHeight;
    this.camera.left = -halfHeight * aspect;
    this.camera.right = halfHeight * aspect;
    this.camera.near = 0.1;
    this.camera.far = 120;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.labels.resize(width, height, this.renderer.getPixelRatio(), narrow);
    this.labelsDirty = true;
  }

  flash(zone: string) {
    const station = this.stations.get(zone);
    if (station) station.flashUntil = performance.now() + 1300;
  }

  setAnalysis(
    analyst: Lot | undefined, finding: StepEvent | undefined, engineers: Lot[],
    handoffs: Handoff[], reports: AnalysisReport[], live?: StepEvent,
  ) {
    if (!this.anomaly) return false;
    this.anomaly.update(analyst, finding, engineers, handoffs, reports, live);
    this.labelsDirty = true;
    return true;
  }

  setLots(lots: Lot[]) {
    this.lots = lots;
    const live = new Map(lots.map((lot) => [lot.runId, lot]));
    const roomSpec = (lot: Lot) => lot.role === 'analyst' && this.manifest.analysis_room?.spots[lot.zone]
      ? this.manifest.analysis_room : undefined;
    for (const [runId, operator] of this.operators) {
      const lot = live.get(runId);
      if (lot && operator.analyst === Boolean(roomSpec(lot))) continue;
      operator.root.removeFromParent();
      operator.ring.dispose();
      this.labels.remove(operator.tag);
      this.operatorList.splice(this.operatorList.indexOf(operator), 1);
      this.operators.delete(runId);
    }
    if (this.operators.size === 0) this.nextParkingSpot = 0;

    const assignments = this.spots.assign(lots.filter((lot) => {
      const operator = this.operators.get(lot.runId);
      return !roomSpec(lot) && (lot.active || !operator?.parked || operator.complete !== lot.complete);
    }));
    for (const station of this.stationList) station.status = undefined;
    for (const lot of lots) {
      const station = this.stations.get(lot.zone);
      const room = roomSpec(lot);
      const roomSpot = room?.spots[lot.zone];
      if (!station && !roomSpot) continue;
      const operator = this.operators.get(lot.runId) ?? this.addOperator(lot, room);
      if (lot.active || operator.complete !== lot.complete) {
        operator.finishedSince = undefined;
        operator.parked = false;
      }
      operator.closed = !lot.active;
      operator.complete = lot.complete;
      operator.status = lot.status;
      const tone = statusTone(lot.status);
      if (room && roomSpot) {
        const [x, y, z] = room.position;
        const [dx, dy, dz] = roomSpot;
        operator.ring.opacity = lot.active ? 0.95 : 0.55;
        this.routeOperator(operator, x + dx, y + dy + 0.10, z + dz);
        operator.zone = lot.zone;
        continue;
      }
      if (!station) continue;
      operator.tag.color = colors[tone];
      operator.ring.color.copy(beaconColors[tone]);
      operator.ring.opacity = tone === 'idle' ? 0.38 : 0.85;
      if (operator.parked) continue;
      const assignment = assignments.get(lot.runId)!;
      const spot = station.spots[assignment];
      const queueIndex = assignment - station.spots.length;
      const dx = spot?.[0] ?? this.queueOrigin[0] + queueIndex * this.queueStep[0];
      const dz = spot?.[1] ?? this.queueOrigin[1] + queueIndex * this.queueStep[1];
      operator.queued = spot === undefined;
      const stationStatus = lot.complete ? 'running' : lot.status;
      if (spot && (!station.status || priority[stationStatus] > priority[station.status])) {
        station.status = stationStatus;
      }
      const { x, y, z } = station.position;
      this.routeOperator(operator, x + dx, y, z + dz, operator.zone !== lot.zone);
      operator.zone = lot.zone;
    }
    this.labelsDirty = true;
  }

  private addOperator(lot: Lot, room?: Manifest['analysis_room']) {
    const defaults = this.manifest.characters.default ?? {};
    const spec = { ...defaults, ...room?.character, ...this.manifest.characters[lot.agentId] };
    const scale = spec.scale ?? 1.5;
    const labelHeight = spec.labelHeight ?? 1.64;
    const root = new THREE.Group();
    const asset = characterAsset(spec, Boolean(room));
    root.add(asset.object);
    const ring = new THREE.MeshBasicMaterial({
      color: spec.tint ?? beaconColors.idle, transparent: true, opacity: 0.4, depthWrite: false,
    });
    const marker = new THREE.Mesh(this.ringGeometry, ring);
    marker.rotation.x = -Math.PI / 2;
    marker.position.y = 0.035;
    marker.scale.setScalar(scale);
    root.add(marker);
    root.position.set(...(room?.entrance ?? [this.left, 0, aisle]));
    this.scene.add(root);
    const text = lot.runId.length > 16 ? `${lot.runId.slice(0, 8)}…${lot.runId.slice(-6)}` : lot.runId;
    const tag = this.labels.add(text, root.position, labelHeight * scale, 0.40 * scale);
    if (spec.tint) tag.color = spec.tint;
    const operator: Operator = {
      root, asset, tag, ring, closed: false, complete: false, status: lot.status, parked: false, queued: false,
      waypoints: [new THREE.Vector3(), new THREE.Vector3(), root.position.clone()],
      waypoint: 3, parkingSpot: room ? 0 : this.nextParkingSpot++, analyst: Boolean(room),
    };
    this.operators.set(lot.runId, operator);
    this.operatorList.push(operator);
    return operator;
  }

  private routeOperator(operator: Operator, x: number, y: number, z: number, viaAisle = false) {
    const [exit, alongAisle, target] = operator.waypoints;
    if (target.x === x && target.y === y && target.z === z) return;
    target.set(x, y, z);
    const from = operator.root.position;
    if (reducedMotion.matches) {
      from.copy(target);
      operator.waypoint = 3;
    } else if (viaAisle && Math.abs(from.x - x) > 1) {
      exit.set(from.x, 0, aisle);
      alongAisle.set(x, 0, aisle);
      operator.waypoint = 0;
    } else {
      operator.waypoint = 2;
    }
  }

  private tickStation(station: Station, time: number, dt: number, reduce: boolean) {
    const flashing = station.flashUntil > time;
    const engineer = this.anomaly?.stationStatus(station.id);
    const status = engineer && (!station.status || priority[engineer] >= priority[station.status])
      ? engineer : station.status;
    const tone = flashing ? 'failed' : statusTone(status);
    let intensity = 1;
    if (!reduce) {
      if (tone === 'running') intensity = 0.80 + 0.20 * Math.sin(time / 220);
      if (tone === 'waiting') intensity = time % 980 < 620 ? 1 : 0.28;
      if (tone === 'failed') intensity = time % 520 < 300 ? 1 : 0.22;
    }
    station.light.color.copy(beaconColors[tone]).multiplyScalar(intensity);

    const state = reduce ? 'idle' : flashing ? 'failed' : status ?? 'idle';
    station.asset.setState(state);
    station.motion?.tick(dt, !reduce && tone === 'running' && !station.asset.hasAnimation(state));
    station.asset.tick(reduce ? 0 : dt);
  }

  private tickOperator(operator: Operator, time: number, dt: number, reduce: boolean) {
    const { root, asset } = operator;
    if (reduce && operator.waypoint < 3) {
      root.position.copy(operator.waypoints[2]);
      operator.waypoint = 3;
      this.labelsDirty = true;
    }
    const target = operator.waypoints[operator.waypoint];
    if (target) {
      const position = root.position;
      const x = target.x - position.x;
      const y = target.y - position.y;
      const z = target.z - position.z;
      const distance = Math.hypot(x, y, z);
      const travel = dt * walkingSpeed;
      if (distance <= travel) {
        position.copy(target);
        operator.waypoint++;
      } else {
        const fraction = travel / distance;
        position.set(position.x + x * fraction, position.y + y * fraction, position.z + z * fraction);
        asset.object.rotation.y = Math.atan2(x, z);
      }
      this.labelsDirty = true;
    }
    const moving = operator.waypoint < 3;
    asset.object.position.y = moving && !asset.hasAnimation('walk')
      ? Math.abs(Math.sin(time / 84)) * 0.095 : 0;
    let state = 'idle';
    if (!moving) asset.object.rotation.y = operator.analyst ? 2.55 : operator.parked ? -0.80 : -1.58;
    if (!reduce) {
      if (moving) state = 'walk';
      else if (operator.complete && !operator.parked && !operator.queued && !operator.analyst) state = 'cheer';
      else if (operator.status === 'failed') state = 'error';
      else if (!operator.queued && statusTone(operator.status) === 'running') state = 'work';
    }
    asset.setState(state);
    asset.tick(reduce ? 0 : dt);
  }

  private animate(time: number) {
    const dt = Math.max(0, Math.min((time - this.previous) / 1000, 0.05));
    this.previous = time;
    const reduce = reducedMotion.matches;
    if (this.anomaly?.tick(time, dt, reduce)) this.labelsDirty = true;
    let releasedSpot = false;
    for (let i = 0; i < this.operatorList.length; i++) {
      const operator = this.operatorList[i];
      this.tickOperator(operator, time, dt, reduce);
      if (!operator.analyst && operator.closed && !operator.parked && operator.waypoint === 3 &&
          (!operator.complete || !operator.queued)) {
        operator.finishedSince ??= time;
        const reaction = operator.complete ? 'cheer' : 'error';
        if (time - operator.finishedSince > 850 && !operator.asset.isPlayingOnce(reaction)) {
          const column = operator.parkingSpot % 5;
          const x = this.right - 1.4 + column * 0.84;
          const z = 4.48 + column * 0.29 + (Math.floor(operator.parkingSpot / 5) % 2) * 0.67;
          operator.parked = true;
          this.routeOperator(operator, x, 0, z);
          releasedSpot = true;
        }
      }
    }
    if (releasedSpot) this.setLots(this.lots);
    for (let i = 0; i < this.stationList.length; i++) {
      this.tickStation(this.stationList[i], time, dt, reduce);
    }
    this.renderer.render(this.scene, this.camera);
    if (this.labelsDirty) {
      this.labels.draw(this.camera);
      this.labelsDirty = false;
    }
  }
}
