import * as THREE from 'three';
import { Airlock, AnalystPassage, phaseLabel } from './airlock';
import { MapLabels } from './labels';
import type { MapLabel } from './labels';
import { Asset, box, characterAsset, stationPrimitive } from './models';
import { at, catalogShelf, consoleDesk, evidenceBoard, indicator, libraryShelf, line, moveLine, packageModel } from './office-props';
import { displayRun } from './state';
import type { AnalysisReport, Artifact, Handoff, Lot, Manifest, StepEvent } from './types';

const motion = matchMedia('(prefers-reduced-motion: reduce)');
const idleColor = '#749898';
const processColor = '#2f9f8b';
const warningColor = '#f0ad53';
const errorColor = '#ce5c4a';
const number = new Intl.NumberFormat('ko-KR');

type Surface = { group: THREE.Group; label: MapLabel; name: string; ring: ReturnType<typeof indicator> };
type Bay = Surface & {
  equipment: Asset; engineer: ReturnType<typeof characterAsset>; point: THREE.Vector3;
  idle: THREE.Vector3; work: THREE.Vector3; beacon: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  console: THREE.Vector3; scan: ReturnType<typeof line>; bubble: MapLabel; card: HTMLElement;
};
type Transfer = {
  path: THREE.CurvePath<THREE.Vector3>; shuttle: THREE.Group; guide: THREE.Group; tag: MapLabel;
  start: number; duration: number; handoff: Handoff;
};

function article(className: string) {
  const result = document.createElement('article');
  result.className = `floor-card ${className}`;
  result.hidden = true;
  return result;
}

function text(root: HTMLElement, tag: string, value: string) {
  const node = document.createElement(tag);
  node.textContent = value;
  root.append(node);
}

function card(element: HTMLElement, header: string, title: string, detail?: string, tone = '') {
  const signature = [header, title, detail, tone].join('\n');
  element.hidden = false;
  if (element.dataset.signature === signature) return;
  element.dataset.signature = signature;
  element.dataset.tone = tone;
  element.replaceChildren();
  text(element, 'small', header);
  text(element, 'strong', title);
  if (detail) text(element, 'p', detail);
}

function artifactTone(artifact?: Artifact | null, failed = false) {
  if (failed || artifact?.error) return 'error';
  if ((artifact?.metrics?.freshness_hours ?? 0) > 24 || artifact?.title === '데이터 이상') return 'warning';
  return '';
}

function scanGrid(parent: THREE.Object3D, position: THREE.Vector3, width: number, depth: number) {
  const group = at(parent, [position.x, 0.095, position.z]);
  const plane = new THREE.PlaneGeometry(width, depth);
  const material = new THREE.MeshBasicMaterial({
    color: '#54d5c8', transparent: true, opacity: 0.30, side: THREE.DoubleSide, depthWrite: false,
  });
  const field = new THREE.Mesh(plane, material);
  field.rotation.x = -Math.PI / 2;
  group.add(field);
  const beam = new THREE.Mesh(new THREE.BoxGeometry(width, 0.05, 0.045),
    new THREE.MeshBasicMaterial({ color: '#75f7e2' }));
  group.add(beam);
  return (active: boolean, time: number, failed: boolean, reduced: boolean) => {
    group.visible = active;
    if (!active) return;
    beam.position.z = reduced ? 0 : (((time / 1100) % 1) - 0.5) * depth;
    (beam.material as THREE.MeshBasicMaterial).color.set(failed ? '#ff8679' : '#75f7e2');
    material.color.set(failed ? '#b43d36' : '#54d5c8');
  };
}

export class Cleanroom {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera();
  private renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  private labels: MapLabels;
  private office = new Map<string, Surface>();
  private bays = new Map<string, Bay>();
  private airlock: Airlock;
  private passage: AnalystPassage;
  private terminal: Surface;
  private analystLabel: MapLabel;
  private airlockCard: HTMLElement;
  private activeCard: ReturnType<MapLabels['overlay']>;
  private sqlCard: HTMLElement;
  private scans: ReturnType<typeof scanGrid>;
  private shelf: ReturnType<typeof catalogShelf>;
  private library: ReturnType<typeof libraryShelf>;
  private board: ReturnType<typeof evidenceBoard>;
  private package: ReturnType<typeof packageModel>;
  private beam: ReturnType<typeof line>;
  private packageAnchor: THREE.Group;
  private packageProgress = 0;
  private progress = 0;
  private selectedZone = 'board';
  private activeRun?: string;
  private requestedEntry = false;
  private lot?: Lot;
  private evidence?: StepEvent;
  private finding?: StepEvent;
  private pinned = 0;
  private sql?: StepEvent;
  private sqlUntil = 0;
  private jobs = new Map<string, Lot>();
  private reports = new Map<string, AnalysisReport>();
  private transfers = new Map<string, Transfer>();
  private seen = new Set<string>();
  private previous = performance.now();

  constructor(private viewport: HTMLElement, private manifest: Manifest) {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    viewport.append(this.renderer.domElement);
    this.labels = new MapLabels(viewport);
    this.scene.add(new THREE.HemisphereLight('#e9fffb', '#6e7a80', 2.05));
    const sun = new THREE.DirectionalLight('#ffedce', 2.12);
    sun.position.set(-14, 23, 12);
    this.scene.add(sun);

    this.buildFloor();
    for (const [id, spec] of Object.entries(manifest.office.zones)) {
      this.office.set(id, this.surface(spec.label, at(this.scene, spec.position), id === 'structure' ? 1.59 : 1.35));
    }
    consoleDesk(this.office.get('glossary')!.group);
    this.shelf = catalogShelf(this.office.get('catalog')!.group);
    this.library = libraryShelf(this.office.get('library')!.group);
    this.board = evidenceBoard(this.office.get('board')!.group);
    this.packageAnchor = this.office.get('structure')!.group;
    this.package = packageModel(this.packageAnchor);
    const terminal = manifest.cleanroom.terminal;
    this.terminal = this.surface(terminal.label, at(this.scene, terminal.position), 1.65);
    consoleDesk(this.terminal.group, true);
    this.scans = scanGrid(this.scene, this.terminal.group.position, 2.7, 1.26);
    this.airlock = new Airlock(this.scene, manifest.airlock);
    this.passage = new AnalystPassage(this.scene, manifest.characters.default, this.airlock, this.terminal.group.position);
    this.analystLabel = this.labels.add('', this.passage.root.position, 1.95, 0.36);
    this.analystLabel.visible = false;
    this.passage.root.visible = false;
    this.airlockCard = article('airlock-feedback');
    this.labels.overlay(this.airlockCard, this.airlock.root.position.clone().add(new THREE.Vector3(0, 1.82, 1.20)));
    this.labels.add(manifest.airlock.label, this.airlock.root.position.clone().add(new THREE.Vector3(0, 0.24, 1.59)));
    this.activeCard = this.labels.overlay(article('office-feedback'), new THREE.Vector3());
    this.sqlCard = article('sql-feedback');
    this.labels.overlay(this.sqlCard, this.terminal.group.position.clone().add(new THREE.Vector3(-0.18, 2.32, -0.38)));
    this.beam = line(this.scene, new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 1, 0), '#ff7561', 0.052);
    this.beam.material.opacity = 0.82;

    for (const [id, zone] of Object.entries(manifest.zones)) this.addBay(id, zone);
    new ResizeObserver(() => this.resize()).observe(viewport);
    this.resize();
    this.renderer.setAnimationLoop((time) => this.animate(time));
  }

  private buildFloor() {
    const floor = this.scene;
    box(floor, '#2d5157', [27.2, 0.36, 12.16], [0, -0.36, -0.25]);
    box(floor, '#44696d', [27.5, 0.16, 12.52], [0, -0.62, -0.25]);
    box(floor, '#9da08b', [12.1, 0.18, 11.8], [-7.47, -0.105, -0.25]);
    box(floor, '#7eaaa9', [12.1, 0.18, 11.8], [7.47, -0.105, -0.25]);
    box(floor, '#789591', [2.85, 0.17, 11.8], [0, -0.104, -0.25]);
    box(floor, '#d0d2b6', [12.05, 0.06, 0.10], [-7.47, -0.002, 5.67]);
    box(floor, '#8fddd0', [12.05, 0.06, 0.10], [7.47, -0.002, 5.67]);
    const coordinates: number[] = [];
    for (let x = -13; x <= 13; x++) coordinates.push(x, 0.008, -6.13, x, 0.008, 5.63);
    for (let z = -6; z <= 5; z++) coordinates.push(-13.51, 0.008, z, 13.51, 0.008, z);
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(coordinates, 3));
    floor.add(new THREE.LineSegments(geometry,
      new THREE.LineBasicMaterial({ color: '#334b4d', transparent: true, opacity: 0.16 })));

    for (const [x, color, width] of [[-7.46, '#9faca0', 12.11], [7.46, '#9ac2bf', 12.11]] as const) {
      box(floor, color, [width, 0.75, 0.15], [x, 0.375, -6.16]);
      box(floor, '#416369', [width, 0.07, 0.20], [x, 0.78, -6.16]);
    }
    // Cutaway partition and a blue-glass upper portion separate the two rooms.
    for (const [z, depth] of [[-2.46, 7.28], [4.74, 1.74]]) {
      box(floor, '#567579', [0.21, 0.32, depth], [0, 0.17, z]);
      const glass = box(floor, '#75b1ae', [0.1, 1.18, depth], [0, 0.91, z]);
      glass.material.transparent = true;
      glass.material.opacity = 0.31;
      glass.material.depthWrite = false;
      box(floor, '#658f8f', [0.14, 0.05, depth], [0, 1.52, z]);
      for (const side of [-1, 1]) box(floor, '#476b72', [0.14, 1.24, 0.09], [0, 0.92, z + side * depth / 2]);
    }
    // Short direction marks end at the airlock; the rest of the floor has no conveyor path.
    for (const x of [-2.12, -2.60, -3.08, 1.84, 2.32]) {
      for (const side of [-1, 1]) {
        const mark = box(floor, x < 0 ? '#e3c57f' : '#b0e4d2',
          [0.28, 0.019, 0.055], [x, 0.018, 2.70 + side * 0.095]);
        mark.rotation.y = side * 0.58;
      }
    }
  }

  private surface(label: string, group: THREE.Group, radius: number): Surface {
    const ring = indicator(group, processColor, radius, 0.89);
    ring.visible = false;
    return {
      group, ring, name: label,
      label: this.labels.add(label, group.position.clone().add(new THREE.Vector3(0, 0.09, 1.07))),
    };
  }

  private addBay(id: string, zone: Manifest['zones'][string]) {
    const base = at(this.scene, zone.position);
    const { group, label, ring, name } = this.surface(zone.label, base, 1.65);
    label.anchor.set(zone.position[0] - 0.13, 0.17, zone.position[2] + 1.08);
    box(base, '#527b81', [3.56, 0.15, 2.48], [0.10, 0.08, 0]);
    box(base, '#aec8c4', [3.46, 0.05, 2.37], [0.10, 0.173, 0]);
    box(base, '#e0e9d8', [3.22, 0.025, 0.041], [0.10, 0.215, 1.16]);
    const spec = this.manifest.stations[zone.station] ?? {};
    const fallback = stationPrimitive(spec.fallback ?? 'scanner', spec.color ?? '#7b9896');
    const equipment = new Asset(spec, fallback);
    equipment.object.scale.setScalar(0.86);
    equipment.object.position.set(-0.39, 0.21, -0.15);
    base.add(equipment.object);
    ring.position.set(0, 0.217, 0);
    const place = this.manifest.engineers?.[id];
    const idle = new THREE.Vector3(...(place?.idleSpot ?? [1.32, 0, 0.8])).add(base.position);
    const work = new THREE.Vector3(...(place?.workSpot ?? [0.95, 0, 1.06])).add(base.position);
    idle.y += 0.22;
    work.y += 0.22;
    const engineer = characterAsset({ ...this.manifest.characters.default, scale: 1.02, ...place });
    engineer.object.position.copy(idle);
    engineer.object.rotation.y = -0.70;
    this.scene.add(engineer.object);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.105, 12, 8), new THREE.MeshBasicMaterial({ color: idleColor }));
    beacon.position.set(-1.41, 0.54, 1);
    base.add(beacon);
    box(base, '#426569', [0.07, 0.32, 0.07], [-1.41, 0.37, 1]);
    const console = base.position.clone().add(new THREE.Vector3(0.94, 1.21, -0.21));
    box(base, '#39676c', [0.38, 0.88, 0.3], [0.97, 0.65, -0.20]);
    box(base, '#163e4e', [0.47, 0.12, 0.49], [0.97, 1.12, -0.14]);
    box(base, '#a3d9c8', [0.36, 0.021, 0.30], [0.97, 1.19, -0.14]);
    const beamEnd = console.clone().add(new THREE.Vector3(0, 0.62, 0));
    const scan = line(this.scene, console, beamEnd, '#76f3e3', 0.043);
    const point = engineer.object.position;
    const bubble = this.labels.add('!', point, 1.65, 0.20);
    bubble.color = warningColor;
    bubble.visible = false;
    const panel = article('bay-feedback');
    this.labels.overlay(panel, base.position.clone().add(new THREE.Vector3(0.30, 2.17, 0.0)), {
      above: true, offsetX: id === 'mold' ? -43 : 0,
    });
    this.bays.set(id, { group, label, ring, name, equipment, console, scan, engineer, point,
      idle, work, beacon, bubble, card: panel });
  }

  update(lot: Lot | undefined, evidence: StepEvent[], finding: StepEvent | undefined, engineers: Lot[],
    handoffs: Handoff[], reports: AnalysisReport[], live?: StepEvent) {
    const now = performance.now();
    const changed = lot?.runId !== this.activeRun;
    if (changed || !live) {
      this.activeRun = lot?.runId;
      this.requestedEntry = false;
      this.sql = undefined;
      this.sqlUntil = 0;
      this.seen = new Set(live ? [] : handoffs.filter((item) => item.stage !== 'transfer').map((item) => item.id));
      for (const id of this.transfers.keys()) this.removeTransfer(id);
    }
    this.lot = lot;
    this.finding = finding;
    this.pinned = evidence.find((item) => item.tool_kind === 'rag' && item.status === 'succeeded')
      ?.artifact?.items?.length ?? 0;
    this.evidence = evidence.find((item) => item.step_id === lot?.focus?.step_id) ??
      (lot?.complete ? evidence.find((item) => item.artifact?.kind === 'verdict') : undefined) ??
      lot?.focus;
    const zone = lot?.zone === 'terminal' ? 'terminal' : this.office.has(lot?.zone ?? '') ? lot!.zone : 'board';
    if (zone !== this.selectedZone) {
      this.progress = 0;
      if (live && zone === 'terminal' && lot?.active) {
        this.requestedEntry = ['office', 'exit-approach', 'inner-out', 'outer-out'].includes(this.passage.phase);
      }
    }
    this.selectedZone = zone;
    if (lot?.active && zone === 'terminal') {
      if (this.evidence?.step_type !== 'thinking') this.sql = this.evidence;
      else this.sql ??= evidence.find((item) => item.tool_kind === 'sql');
      this.sqlUntil = now + 1600;
    }
    this.passage.root.visible = this.analystLabel.visible = Boolean(lot);
    const identity = lot && displayRun(lot.runId);
    if (lot && this.analystLabel.text !== identity) {
      this.labels.remove(this.analystLabel);
      this.analystLabel = this.labels.add(identity!, this.passage.root.position, 1.95, 0.36);
      this.analystLabel.color = processColor;
    }
    if (changed || !live) {
      this.passage.place(this.officePoint(), !live && Boolean(lot?.active && zone === 'terminal'));
    }
    this.jobs = new Map(engineers.filter((job) => job.active).map((job) => [job.zone, job]));
    this.reports = new Map([...reports].reverse().map((report) => [report.zone, report]));
    for (const handoff of handoffs) {
      if (this.seen.has(handoff.id) || handoff.stage === 'closed' || !this.bays.has(handoff.zone)) continue;
      this.seen.add(handoff.id);
      this.launch(handoff, now);
    }
  }

  private officePoint() {
    const target = this.office.get(this.selectedZone) ?? this.office.get('board')!;
    return target.group.position.clone().add(new THREE.Vector3(0.42, 0, 1.33));
  }

  private launch(handoff: Handoff, now: number) {
    const root = at(this.scene, [0, 0, 0]);
    const guide = at(this.scene, [0, 0, 0]);
    const bay = this.bays.get(handoff.zone)!;
    const start = this.office.get('board')!.group.position.clone().add(new THREE.Vector3(0.15, 1.02, 1.0));
    const deckCrossing = new THREE.Vector3(-0.08, 2.92, -0.50);
    const arrival = bay.group.position.clone().add(new THREE.Vector3(1.29, 1.05, 0.85));
    const path = new THREE.CurvePath<THREE.Vector3>();
    path.add(new THREE.LineCurve3(start, deckCrossing));
    const drop = arrival.clone().setY(2.90);
    path.add(new THREE.LineCurve3(deckCrossing, drop));
    path.add(new THREE.LineCurve3(drop, arrival));
    for (const offset of [-0.12, 0.12]) {
      const above = new THREE.Vector3(0, 0.31, offset);
      line(guide, start.clone().add(above), deckCrossing.clone().add(above), '#527879', 0.036);
      line(guide, deckCrossing.clone().add(above), drop.clone().add(above), '#527879', 0.036);
    }
    box(root, '#456c75', [0.70, 0.13, 0.47], [0, 0.24, 0]);
    box(root, '#325360', [0.06, 0.18, 0.06], [0, 0.12, 0]);
    box(root, '#f0b766', [0.62, 0.15, 0.45], [0, 0, 0]);
    box(root, '#f8edc1', [0.42, 0.027, 0.28], [0, 0.085, 0]);
    box(root, '#744e3b', [0.31, 0.015, 0.037], [0, 0.10, 0.02]);
    const label = this.labels.add(`${displayRun(handoff.runId)} › ${bay.name}`, root.position, 0.45, 0.18);
    label.color = warningColor;
    this.transfers.set(handoff.id, { path, shuttle: root, guide, tag: label, start: now, duration: 2450, handoff });
  }

  private removeTransfer(id: string) {
    const transfer = this.transfers.get(id);
    if (!transfer) return;
    for (const object of [transfer.shuttle, transfer.guide]) {
      object.removeFromParent();
      object.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          node.geometry.dispose();
          node.material.dispose();
        }
      });
    }
    this.labels.remove(transfer.tag);
    this.transfers.delete(id);
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.viewport;
    if (!width || !height) return;
    const aspect = width / height;
    const mobile = aspect < 1.30;
    this.camera.position.set(mobile ? 14 : 5.4, mobile ? 32 : 28, 31);
    this.camera.lookAt(0, 0.55, -0.35);
    this.camera.updateMatrixWorld();
    const half = Math.max(7.75, (mobile ? 14.45 : 14.85) / aspect);
    this.camera.left = -half * aspect;
    this.camera.right = half * aspect;
    this.camera.top = half;
    this.camera.bottom = -half;
    this.camera.near = 0.1;
    this.camera.far = 100;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.labels.resize(width, height, this.renderer.getPixelRatio(), mobile);
  }

  private animate(time: number) {
    const dt = Math.min(0.15, Math.max(0, (time - this.previous) / 1000));
    this.previous = time;
    const reduced = motion.matches;
    const selected = this.selectedZone;
    const inside = Boolean(this.lot?.active && selected === 'terminal');
    const running = this.lot?.status === 'started' || this.lot?.status === 'running';
    const startingEntry = this.passage.phase === 'office' && this.requestedEntry;
    this.passage.update(this.officePoint(), inside || startingEntry, !inside || !running, time, dt, reduced, running);
    if (startingEntry) this.requestedEntry = false;
    const phase = this.passage.phase;
    if (this.viewport.dataset.passage !== phase) this.viewport.dataset.passage = phase;
    if (phase !== 'office' && phase !== 'data') card(this.airlockCard,
      'Air shower', phaseLabel[phase], phase === 'shower' ? '후드 · 마스크 착용' : undefined,
      phase === 'shower' ? 'shower' : '');
    else this.airlockCard.hidden = true;

    const artifact = this.evidence?.artifact;
    const office = this.office.get(selected);
    const tone = artifactTone(artifact, this.evidence?.status === 'failed');
    const easing = reduced ? 1 : dt * 7;
    this.progress = THREE.MathUtils.lerp(this.progress, 1, easing);
    for (const [id, surface] of this.office) {
      surface.ring.visible = Boolean(this.lot && id === selected);
      if (id === selected) surface.ring.material.color.set(tone === 'warning' ? warningColor : processColor);
    }
    this.shelf(selected === 'catalog', artifact ?? undefined, this.progress);
    this.library(Math.min(3, this.pinned), selected === 'library' ? this.progress : 1);
    this.board(this.finding?.summary || (selected === 'board' && artifact) ? 4 : 1);
    const structure = Boolean(this.lot && selected === 'structure' && artifact && this.evidence?.status !== 'failed');
    this.packageProgress = THREE.MathUtils.lerp(this.packageProgress, Number(structure), easing);
    const target = this.evidence?.target_zone;
    const source = this.package(this.packageProgress, structure ? artifact?.items ?? [] : [], structure ? target : undefined);
    const receiver = target ? this.bays.get(target) : undefined;
    this.beam.visible = Boolean(structure && receiver && this.packageProgress > 0.5);
    if (this.beam.visible && receiver) moveLine(this.beam, source,
      receiver.group.position.clone().add(new THREE.Vector3(-0.22, 1.18, 0)));
    this.showOfficeCard(office, artifact, tone);
    this.showSqlCard(inside, phase, time, reduced);

    const arrivals = new Set<string>();
    for (const [id, transfer] of this.transfers) {
      const report = this.reports.get(transfer.handoff.zone);
      const finished = report?.runId === transfer.handoff.runId;
      if (finished) transfer.duration = Math.min(transfer.duration, 1200);
      const p = reduced ? 1 : Math.min(1, (time - transfer.start) / transfer.duration);
      transfer.path.getPoint(p, transfer.shuttle.position);
      if (p >= 1) {
        if (!finished) arrivals.add(transfer.handoff.zone);
        if (time > transfer.start + transfer.duration + 1200) this.removeTransfer(id);
      }
    }
    for (const [id, bay] of this.bays) this.updateBay(id, bay, arrivals.has(id), dt, reduced, id === target && this.beam.visible);
    this.renderer.render(this.scene, this.camera);
    this.labels.draw(this.camera);
  }

  private showOfficeCard(surface: Surface | undefined, artifact: Artifact | null | undefined, tone: string) {
    const event = this.evidence;
    const cardElement = this.activeCard.element;
    if (!surface || !event || !this.lot) {
      cardElement.hidden = true;
      return;
    }
    const caption = this.selectedZone === 'board' ? (artifact ? artifact.title :
      this.lot.complete ? '보고 완료' : (this.finding?.summary ?? event.label ?? '분석 중')) :
      (artifact?.title ?? event.label ?? surface.name);
    const related = artifact?.items?.filter((item) => /[←→]/.test(item)) ?? [];
    const freshness = artifact?.metrics?.freshness_hours;
    let detail: string | undefined;
    if (this.selectedZone === 'catalog') detail = [
      related.slice(0, 3).join('  '),
      freshness != null ? (freshness > 24 ? `갱신 지연 ${freshness}h` : `최근 갱신 ${freshness}h`) : '',
    ].filter(Boolean).join('\n');
    else if (this.selectedZone === 'library') detail = artifact?.items?.slice(0, 2).join('\n');
    else if (this.selectedZone === 'structure') detail = artifact?.items?.slice(0, 2).join(' · ');
    else if (this.selectedZone === 'board') detail = artifact?.items?.[0];
    else detail = artifact?.items?.slice(0, 2).join(' · ');
    this.activeCard.offsetX = this.selectedZone === 'catalog' ? 154 : 0;
    this.activeCard.anchor.copy(surface.group.position).add(new THREE.Vector3(
      this.selectedZone === 'catalog' ? -0.23 : 0,
      this.selectedZone === 'structure' ? 3.45 : this.selectedZone === 'catalog' ? 2.97 : 2.5,
      this.selectedZone === 'structure' ? 0.06 : -0.13,
    ));
    card(cardElement, surface.name, caption, detail, tone);
  }

  private showSqlCard(inside: boolean, phase: string, time: number, reduced: boolean) {
    const sql = this.sql;
    const visible = Boolean(sql && ((inside && phase === 'data') || time < this.sqlUntil &&
      ['data', 'exit-approach', 'inner-out', 'outer-out'].includes(phase)));
    const failed = sql?.status === 'failed' || Boolean(sql?.artifact?.error);
    this.terminal.ring.visible = phase === 'data';
    this.scans(visible, time, failed, reduced);
    this.sqlCard.hidden = !visible;
    if (!visible || !sql) return;
    const artifact = sql.artifact;
    const metrics = artifact?.metrics;
    const counts = [metrics?.rows, metrics?.rows_scanned, metrics?.ms];
    const suffix = ['행', '스캔', 'ms'];
    card(this.sqlCard, 'ClickHouse / SQL', failed ? '쿼리 오류' : artifact?.title ?? '조회 중',
      artifact?.error ?? (counts.some((count) => count != null)
        ? counts.flatMap((count, index) => count == null ? [] : `${number.format(count)} ${suffix[index]}`).join(' · ')
        : '데이터 스캔 중'),
      failed ? 'error' : '');
  }

  private updateBay(id: string, bay: Bay, arrival: boolean, dt: number, reduced: boolean, linked: boolean) {
    const job = this.jobs.get(id);
    const report = this.reports.get(id);
    const foc = job?.focus;
    const kind = foc?.tool_kind;
    const busy = Boolean(job);
    bay.bubble.visible = arrival;
    bay.ring.visible = busy || linked || arrival || Boolean(report);
    bay.ring.material.color.set(linked ? errorColor : arrival ? warningColor : processColor);
    bay.beacon.material.color.set(linked ? errorColor : arrival ? warningColor : busy || report?.confirmed ? processColor : idleColor);
    const destination = busy || arrival ? bay.work : bay.idle;
    const moving = bay.point.distanceToSquared(destination) > 0.001;
    bay.point.lerp(destination, reduced ? 1 : Math.min(1, dt * 8));
    bay.engineer.setState(reduced ? 'idle' : moving ? 'walk' : busy ? 'work' : 'idle');
    bay.engineer.tick(reduced ? 0 : dt);
    bay.scan.visible = Boolean(busy && (kind === 'sql' || kind === 'rag'));
    bay.scan.material.color.set(kind === 'rag' ? '#e9b063' : '#84e6db');
    const artifact = foc?.artifact;
    if (arrival) card(bay.card, bay.name, '공정 인계 도착');
    else if (busy && foc) card(bay.card, displayRun(job!.runId, job!.parentRunId, bay.name),
      artifact?.title ?? foc.label ?? '공정 조사 중',
      kind === 'sql' ? '공정 SQL' : kind === 'rag' ? (artifact?.items?.[0] ?? '공정 문서 검색') : undefined,
      artifactTone(artifact, foc.status === 'failed'));
    else if (report) card(bay.card, displayRun(report.runId, report.runId, bay.name),
      report.title, report.confirmed ? '이상 확인' : '이상 없음', report.confirmed ? 'confirmed' : '');
    else bay.card.hidden = true;
  }
}
