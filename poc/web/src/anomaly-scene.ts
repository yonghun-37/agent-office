import * as THREE from 'three';
import type { MapLabel, MapLabels, MapOverlay } from './labels';
import { box, characterAsset, dark, metal } from './models';
import type { AnalysisReport, Handoff, Lot, Manifest, Status, StepEvent } from './types';

const reportDuration = 30_000;
const arrivalDuration = 2100;
const workAfterArrival = 1650;
const consolidateAfterTransfer = 1600;
const deliveryDuration = 3200;

interface Engineer {
  asset: ReturnType<typeof characterAsset>;
  root: THREE.Group;
  idle: THREE.Vector3;
  work: THREE.Vector3;
  bubble?: MapLabel;
  report: HTMLElement;
  status?: Status;
}

interface Transfer {
  handoff: Handoff;
  root: THREE.Group;
  cargo: THREE.Group;
  cable: THREE.Mesh;
  tag: MapLabel;
  path: THREE.CurvePath<THREE.Vector3>;
  start: number;
  duration: number;
}

function panel(parent: THREE.Group, x: number, y: number, z: number, width: number, height: number) {
  box(parent, dark, [width + 0.13, height + 0.12, 0.15], [x, y, z]);
  box(parent, '#244b66', [width, height, 0.025], [x, y, z + 0.08]);
  for (let column = 0; column < 7; column++) {
    const bar = height * [0.20, 0.43, 0.34, 0.65, 0.49, 0.76, 0.60][column];
    box(parent, column > 3 ? '#64d8bf' : '#65a0c6', [width / 12, bar, 0.025],
      [x + width * (-0.38 + column * 0.126), y - height * 0.38 + bar / 2, z + 0.10]);
  }
}

function makeRoom(scene: THREE.Scene, spec: NonNullable<Manifest['analysis_room']>) {
  const room = new THREE.Group();
  room.position.set(...spec.position);
  scene.add(room);
  box(room, '#58788d', [6.32, 0.18, 3.83], [0, -0.035, 0.30]);
  box(room, '#e7f0f4', [6.17, 0.055, 3.68], [0, 0.076, 0.30]);
  box(room, '#78a1bb', [6.18, 0.055, 0.065], [0, 0.10, 2.10]);
  for (const x of [-3.06, 3.06]) {
    box(room, '#afc6d3', [0.10, 0.35, 3.64], [x, 0.28, 0.29]);
    box(room, '#3d6784', [0.12, 0.075, 3.65], [x, 0.49, 0.29]);
  }

  const [deskX, , deskZ] = spec.spots.desk;
  for (const x of [deskX - 0.65, deskX + 0.65]) {
    box(room, '#a5bbc9', [0.11, 0.78, 0.69], [x, 0.49, deskZ - 0.70]);
  }
  box(room, metal, [1.63, 0.12, 0.80], [deskX, 0.89, deskZ - 0.70]);
  box(room, '#24445a', [1.49, 0.08, 0.045], [deskX, 0.88, deskZ - 0.28]);
  for (const dx of [-0.38, 0.38]) {
    box(room, dark, [0.07, 0.22, 0.13], [deskX + dx, 1.04, deskZ - 0.86]);
    panel(room, deskX + dx, 1.25, deskZ - 0.86, 0.56, 0.34);
  }
  box(room, '#688395', [0.60, 0.03, 0.145], [deskX, 0.97, deskZ - 0.46]);

  const [wallX, , wallZ] = spec.spots.data_wall;
  box(room, '#a9c0ce', [1.81, 1.94, 0.23], [wallX, 1.08, wallZ - 0.66]);
  panel(room, wallX, 1.43, wallZ - 0.50, 1.52, 0.96);
  box(room, '#708da2', [1.82, 0.11, 0.48], [wallX, 0.74, wallZ - 0.43]);

  const [boardX, , boardZ] = spec.spots.whiteboard;
  for (const dx of [-0.73, 0.73]) {
    box(room, '#688ca4', [0.09, 1.65, 0.09], [boardX + dx, 0.93, boardZ - 0.67]);
    box(room, '#688ca4', [0.11, 0.07, 0.62], [boardX + dx, 0.15, boardZ - 0.67]);
  }
  box(room, '#7692a7', [1.87, 1.08, 0.14], [boardX, 1.56, boardZ - 0.66]);
  box(room, '#fcfefd', [1.77, 0.97, 0.025], [boardX, 1.56, boardZ - 0.575]);
  box(room, '#a0b9cb', [1.91, 0.05, 0.18], [boardX, 1.00, boardZ - 0.56]);
  return room.position.clone().add(new THREE.Vector3(boardX, 2.03, boardZ - 0.62));
}

function rail(scene: THREE.Scene, from: THREE.Vector3, to: THREE.Vector3, color: string) {
  const mid = from.clone().lerp(to, 0.5);
  const segment = box(scene, color, [0.62, 0.11, from.distanceTo(to) + 0.11], mid.toArray());
  segment.rotation.y = Math.atan2(to.x - from.x, to.z - from.z);
  const strip = box(segment, '#a9c4d1', [0.35, 0.055, from.distanceTo(to) + 0.12], [0, 0.065, 0]);
  strip.position.x = 0.09;
}

function textElement(parent: HTMLElement, tag: string, text = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  parent.append(element);
  return element;
}

export class AnomalyScene {
  private residents = new Map<string, Engineer>();
  private transfers = new Map<string, Transfer>();
  private known = new Set<string>();
  private jobs = new Map<string, Lot[]>();
  private reports: AnalysisReport[] = [];
  private stationReports = new Map<string, AnalysisReport>();
  private pendingDeliveries = new Map<string, number>();
  private deliveryUntil = 0;
  private analystRun?: string;
  private desiredPhase = '';
  private boardLot: HTMLElement;
  private finding: HTMLElement;
  private roomStatus: MapOverlay;
  private delivery: HTMLElement;
  private railPoints?: [THREE.Vector3, THREE.Vector3, THREE.Vector3];

  constructor(
    private scene: THREE.Scene, private labels: MapLabels, private manifest: Manifest,
    private room: NonNullable<Manifest['analysis_room']>, private showReports: (reports: AnalysisReport[]) => void,
  ) {
    const boardPoint = makeRoom(scene, room);
    const board = document.createElement('section');
    board.className = 'floor-card whiteboard';
    board.lang = 'ko';
    textElement(board, 'h3', '1차 소견');
    this.finding = textElement(board, 'p', '이상감지 이력 분석 대기');
    this.boardLot = textElement(board, 'small');
    this.boardLot.hidden = true;
    labels.overlay(board, boardPoint, { offsetX: -91 });

    const roomStatus = document.createElement('div');
    roomStatus.className = 'floor-card room-status';
    roomStatus.lang = 'ko';
    roomStatus.hidden = true;
    const statusAnchor = new THREE.Vector3(...room.position).add(new THREE.Vector3(1.73, 2.15, -0.20));
    this.roomStatus = labels.overlay(roomStatus, statusAnchor);

    this.delivery = document.createElement('div');
    this.delivery.className = 'floor-card delivery';
    this.delivery.lang = 'ko';
    this.delivery.hidden = true;
    labels.overlay(this.delivery, new THREE.Vector3(...room.position).add(new THREE.Vector3(0, 2.6, 1.0)));

    const roomSign = new THREE.Vector3(...room.position).add(new THREE.Vector3(-0.1, 0.6, 2.12));
    labels.add('ANALYSIS ROOM', roomSign);

    if (manifest.oht && manifest.handoff) {
      const [start, corner, end] = manifest.oht.waypoints.map((point) => new THREE.Vector3(...point));
      this.railPoints = [start, corner, end];
      rail(scene, start, corner, manifest.handoff.railColor);
      rail(scene, corner, end, manifest.handoff.railColor);
      for (const x of [start.x, -5.5, 3, end.x]) {
        const z = x === start.x ? start.z : end.z;
        box(scene, '#67889c', [0.09, end.y, 0.09], [x, end.y / 2, z - 0.36]);
        box(scene, '#67889c', [0.12, 0.075, 0.90], [x, end.y + 0.13, z]);
      }
    }

    for (const [zone, spec] of Object.entries(manifest.engineers ?? {})) {
      const station = manifest.zones[zone];
      if (!station) continue;
      const origin = new THREE.Vector3(...station.position);
      const idle = origin.clone().add(new THREE.Vector3(...spec.idleSpot));
      const work = origin.clone().add(new THREE.Vector3(...spec.workSpot));
      const root = new THREE.Group();
      root.position.copy(idle);
      scene.add(root);
      const asset = characterAsset({ ...manifest.characters.default, ...spec });
      asset.object.rotation.y = -2.32;
      root.add(asset.object);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.46, 24),
        new THREE.MeshBasicMaterial({ color: spec.tint ?? '#688ca4', side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.034;
      root.add(ring);
      const report = document.createElement('article');
      report.className = 'floor-card station-report';
      report.lang = 'ko';
      report.hidden = true;
      labels.overlay(report, origin.add(new THREE.Vector3(0.08, 3.75, -0.13)), { above: true });
      this.residents.set(zone, { asset, root, idle, work, report });
    }
  }

  update(
    analyst: Lot | undefined, finding: StepEvent | undefined, engineers: Lot[],
    handoffs: Handoff[], reports: AnalysisReport[], live?: StepEvent,
  ) {
    const focus = analyst?.focus;
    const room = this.room;
    this.analystRun = analyst?.runId;
    this.roomStatus.element.hidden = !focus;
    if (analyst && focus) {
      const [dx, , dz] = room.spots[analyst.zone] ?? room.spots.desk;
      const [x, y, z] = room.position;
      this.roomStatus.anchor.set(x + dx + 0.28, y + 2.34, z + dz - 0.66);
      const investigating = engineers.some((job) => job.active && job.parentRunId === analyst.runId);
      this.desiredPhase = this.phase(analyst, focus, investigating);
    }
    this.finding.textContent = finding?.summary ?? (analyst?.active ? '이력 조회 중' : '이상감지 이력 분석 대기');
    this.boardLot.hidden = !analyst;
    this.boardLot.textContent = analyst?.runId ?? '';

    this.jobs.clear();
    for (const engineer of engineers) {
      const jobs = this.jobs.get(engineer.zone) ?? [];
      jobs.push(engineer);
      this.jobs.set(engineer.zone, jobs);
    }

    const current = new Set(handoffs.map(({ id }) => id));
    const liveHandoff = live?.step_type === 'handoff' ? JSON.stringify([live.run_id, live.step_id]) : undefined;
    for (const [id, transfer] of this.transfers) {
      if (!current.has(id)) this.removeTransfer(id, transfer);
    }
    for (const handoff of handoffs) {
      if (!this.known.has(handoff.id) && (handoff.stage === 'transfer' || liveHandoff === handoff.id)) {
        this.launch(handoff);
      }
    }
    this.known = current;

    this.reports = reports;
    this.refreshReports();
    if (live?.role === 'analyst' && live.step_type === 'turn' && live.status === 'succeeded') {
      this.pendingDeliveries.set(live.run_id, performance.now());
    } else if (!live) {
      this.pendingDeliveries.clear();
      this.deliveryUntil = 0;
    }
  }

  private phase(analyst: Lot, event: StepEvent, investigating: boolean) {
    if (analyst.complete) return '답변 완료';
    if (!analyst.active) return '분석 종료';
    if (event.step_type === 'tool') return event.tool_name ?? '이력 조회';
    if (event.step_type === 'handoff') return investigating ? '공정 조사 중' : '공정별 조사 요청';
    if (event.step_type === 'answer') return '공정 리포트 취합';
    if (event.step_type === 'thinking') return '이상 이력 분석';
    return event.label ?? '분석 요청 접수';
  }

  private launch(handoff: Handoff) {
    const style = this.manifest.handoff;
    const points = this.railPoints;
    const station = this.manifest.zones[handoff.zone];
    if (!style || !points || !station) return;

    const lane = this.transfers.size % 2 === 0 ? -0.23 : 0.23;
    const [start, corner, end] = points;
    const from = start.clone().add(new THREE.Vector3(lane, -0.13, 0));
    const junction = new THREE.Vector3(corner.x + lane, corner.y - 0.13, corner.z - lane);
    const x = THREE.MathUtils.clamp(station.position[0], Math.min(corner.x, end.x), Math.max(corner.x, end.x));
    const destination = corner.clone().lerp(end, (x - corner.x) / (end.x - corner.x));
    destination.add(new THREE.Vector3(0, -0.13, -lane));
    const path = new THREE.CurvePath<THREE.Vector3>();
    path.add(new THREE.LineCurve3(from, junction));
    path.add(new THREE.LineCurve3(junction, destination));

    const root = new THREE.Group();
    root.position.copy(from);
    this.scene.add(root);
    box(root, '#244155', [0.92, 0.18, 0.53], [0, -0.02, 0]);
    box(root, style.vehicleColor, [0.90, 0.33, 0.48], [0, -0.23, 0]);
    box(root, '#a8e2f2', [0.53, 0.07, 0.025], [0, -0.23, 0.24]);
    const cable = box(root, '#324e62', [0.055, 1, 0.055], [0, -0.53, 0]);
    const cargo = new THREE.Group();
    root.add(cargo);
    box(cargo, style.travelerColor, [0.75, 0.24, 0.49], [0, 0, 0]);
    box(cargo, '#fff0c5', [0.47, 0.035, 0.28], [0, 0.112, 0]);
    const tag = this.labels.add(`OHT  ${handoff.runId} → ${station.label}`, root.position, 0.18, 0.33);
    tag.color = style.travelerColor;
    const sameLot = [...this.transfers.values()].filter((other) => other.handoff.runId === handoff.runId);
    const startTime = performance.now() + sameLot.length * 1460;
    this.transfers.set(handoff.id, {
      handoff, root, cable, cargo, tag, path, start: startTime,
      duration: style.seconds * 1000 * Math.min(1, path.getLength() / 20),
    });
  }

  private removeTransfer(id: string, transfer: Transfer) {
    transfer.root.removeFromParent();
    transfer.root.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        object.material.dispose();
      }
    });
    this.labels.remove(transfer.tag);
    this.transfers.delete(id);
  }

  private refreshReports() {
    const active = [...this.transfers.values()];
    const visible = this.reports.filter((report) => !active.some(({ handoff }) =>
      handoff.zone === report.zone && handoff.runId === report.runId));
    this.stationReports.clear();
    for (const report of visible) {
      if (!this.stationReports.has(report.zone)) this.stationReports.set(report.zone, report);
    }
    this.showReports(visible);
  }

  stationStatus(zone: string) {
    return this.residents.get(zone)?.status;
  }

  tick(time: number, dt: number, reduce: boolean) {
    let redraw = false;
    let transfersEnded = false;
    const arriving = new Set<string>();
    const traveling = new Map<string, Set<string>>();
    const completedWork = new Set<string>();
    for (const [id, transfer] of this.transfers) {
      const { path, root, start, duration, cargo, cable, handoff, tag } = transfer;
      const elapsed = time - start;
      const progress = reduce ? 1 : THREE.MathUtils.clamp(elapsed / duration, 0, 1);
      const lower = this.manifest.handoff!.lowerSeconds * 1000;
      const dropping = reduce ? 1 : THREE.MathUtils.clamp((elapsed - duration) / lower, 0, 1);
      const arrived = dropping === 1;
      const afterArrival = reduce ? elapsed : elapsed - duration - lower;
      const workTail = reduce ? 0 : workAfterArrival;
      if (afterArrival > arrivalDuration + workTail) {
        this.removeTransfer(id, transfer);
        transfersEnded = true;
      } else if (afterArrival > arrivalDuration) {
        root.visible = tag.visible = false;
        if (this.reports.some((report) => report.runId === handoff.runId && report.zone === handoff.zone)) {
          completedWork.add(handoff.zone);
        }
      } else {
        if (arrived) {
          arriving.add(handoff.zone);
        } else {
          const lots = traveling.get(handoff.zone) ?? new Set<string>();
          lots.add(handoff.runId);
          traveling.set(handoff.zone, lots);
        }
        root.visible = tag.visible = elapsed >= 0 || reduce;
        path.getPoint(progress, root.position);
        const drop = THREE.MathUtils.lerp(0.67, root.position.y - 0.66, dropping);
        cable.scale.y = drop - 0.36;
        cable.position.y = -0.36 - cable.scale.y / 2;
        cargo.position.y = -drop;
      }
      redraw = true;
    }
    if (transfersEnded) this.refreshReports();

    const now = Date.now();
    for (const [zone, engineer] of this.residents) {
      const travelingLots = traveling.get(zone);
      const busy = this.jobs.get(zone)?.find((job) => job.active &&
        !travelingLots?.has(job.parentRunId ?? ''));
      const acknowledging = arriving.has(zone);
      const catchUp = completedWork.has(zone);
      engineer.status = acknowledging ? 'waiting' : catchUp ? 'running' : busy?.status;
      const destination = busy || acknowledging || catchUp ? engineer.work : engineer.idle;
      const moving = engineer.root.position.distanceToSquared(destination) > 0.0004;
      if (moving) {
        engineer.root.position.lerp(destination, reduce ? 1 : Math.min(1, dt * 8));
        redraw = true;
      }
      const animation = reduce ? 'idle' : moving ? 'walk' :
        engineer.status === 'running' || engineer.status === 'started' ? 'work' : 'idle';
      engineer.asset.setState(animation);
      engineer.asset.tick(reduce ? 0 : dt);
      if (acknowledging && !engineer.bubble) {
        engineer.bubble = this.labels.add('!', engineer.root.position, 2.35, 0.22);
        engineer.bubble.color = '#daa43d';
        redraw = true;
      }
      if (!acknowledging && engineer.bubble) {
        this.labels.remove(engineer.bubble);
        engineer.bubble = undefined;
        redraw = true;
      }

      const report = this.stationReports.get(zone);
      const visible = Boolean(report && now - report.time < reportDuration);
      if (visible && report && engineer.report.dataset.report !== `${report.id}:${report.time}`) {
        this.renderReport(engineer.report, report);
        redraw = true;
      }
      if (engineer.report.hidden === visible) {
        engineer.report.hidden = !visible;
        redraw = true;
      }
    }

    const movingLots = new Set([...this.transfers.values()].map(({ handoff }) => handoff.runId));
    for (const [runId, readyAt] of this.pendingDeliveries) {
      if (movingLots.has(runId)) {
        this.pendingDeliveries.set(runId, time + consolidateAfterTransfer);
      } else if (time >= readyAt && time >= this.deliveryUntil) {
        this.deliveryUntil = time + deliveryDuration;
        this.delivery.textContent = `✓ 답변 전달 · ${runId}`;
        this.pendingDeliveries.delete(runId);
        redraw = true;
      }
    }
    const pending = this.analystRun && this.pendingDeliveries.has(this.analystRun);
    const phase = pending
      ? (movingLots.has(this.analystRun!) ? '공정 조사 중' : '공정 리포트 취합')
      : this.desiredPhase;
    if (this.roomStatus.element.textContent !== phase) {
      this.roomStatus.element.textContent = phase;
      redraw = true;
    }
    const delivering = time < this.deliveryUntil;
    if (this.delivery.hidden === delivering) {
      this.delivery.hidden = !delivering;
      redraw = true;
    }
    return redraw;
  }

  private renderReport(card: HTMLElement, report: AnalysisReport) {
    card.replaceChildren();
    card.dataset.report = `${report.id}:${report.time}`;
    card.dataset.confirmed = String(report.confirmed);
    textElement(card, 'small', this.manifest.zones[report.zone].label);
    textElement(card, 'h3', report.title);
    if (report.summary) textElement(card, 'p', report.summary);
  }
}
