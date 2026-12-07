import * as THREE from 'three';
import { Airlock, AnalystPassage, phaseLabel } from './airlock';
import { MapLabels } from './labels';
import type { MapLabel } from './labels';
import { Asset, box, characterAsset, stationPrimitive, teamCharacter } from './models';
import { at, catalogShelf, consoleDesk, evidenceBoard, indicator, libraryShelf, line, moveLine, packageModel, taskBoard, teamDesk } from './office-props';
import { displayRun } from './state';
import { ASSIGN_MS, AssignmentQueue, isFinished, memberRouter } from './team';
import type { Assignment, AssignmentFrame } from './team';
import type { AnalysisReport, Artifact, Lot, Manifest, StepEvent, TeamMember } from './types';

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
type Actor = {
  member: TeamMember;
  home: THREE.Vector3;
  deck: THREE.Vector3;
  asset: Asset;
  label: MapLabel;
  deskLabel: MapLabel;
  overlay: ReturnType<MapLabels['overlay']>;
  ring: ReturnType<typeof indicator>;
  walk?: { points: THREE.CurvePath<THREE.Vector3>; end: THREE.Vector3; progress: number };
};
type FlyingCard = { root: THREE.Group; material: THREE.MeshStandardMaterial };
const up = new THREE.Vector3(0, 1, 0);

function brief(text: string, limit = 68) {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function reportDetail(event: StepEvent) {
  const artifact = event.artifact;
  const rows = artifact?.metrics?.rows;
  return event.summary ?? artifact?.error ?? artifact?.items?.[0] ??
    (rows == null ? undefined : `조회 결과 ${number.format(rows)}행`);
}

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
  private team: ReturnType<typeof memberRouter>;
  private actors = new Map<string, Actor>();
  private queue = new AssignmentQueue();
  private tasks: Assignment[] = [];
  private noteBoard: ReturnType<typeof taskBoard>;
  private leaderCard: ReturnType<MapLabels['overlay']>;
  private passageLabel?: MapLabel;
  private passageActor?: Actor;
  private passageUntil = 0;
  private airlockCard: HTMLElement;
  private sqlCard: HTMLElement;
  private scans: ReturnType<typeof scanGrid>;
  private shelf: ReturnType<typeof catalogShelf>;
  private library: ReturnType<typeof libraryShelf>;
  private board: ReturnType<typeof evidenceBoard>;
  private pin: THREE.Vector3;
  private package: ReturnType<typeof packageModel>;
  private beam: ReturnType<typeof line>;
  private packageProgress = 0;
  private activeRun?: string;
  private lot?: Lot;
  private leaderStep?: StepEvent;
  private finding?: StepEvent;
  private delivery = 0;
  private pins: string[] = [];
  private jobs = new Map<string, Lot>();
  private reports = new Map<string, AnalysisReport>();
  private flights = new Map<string, FlyingCard>();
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
    this.team = memberRouter(manifest);
    for (const member of this.team.members) this.addActor(member);
    const leader = this.actors.get(this.team.leader.id)!;
    const board = at(this.scene, [leader.deck.x + 2.0, 0, leader.deck.z - 2.03]);
    this.noteBoard = taskBoard(board);
    this.labels.add('작업 보드', board.position.clone().add(new THREE.Vector3(0, 2.60, 0)));
    this.leaderCard = this.labels.overlay(article('leader-feedback'), leader.home.clone().addScaledVector(up, 2.3));
    this.leaderCard.element.id = 'leader-speech';
    for (const [id, spec] of Object.entries(manifest.office.zones)) {
      this.office.set(id, this.surface(spec.label, at(this.scene, spec.position), id === 'structure' ? 1.59 : 1.35));
    }
    consoleDesk(this.office.get('glossary')!.group);
    this.shelf = catalogShelf(this.office.get('catalog')!.group);
    this.library = libraryShelf(this.office.get('library')!.group);
    const evidence = this.office.get('board')!.group;
    this.board = evidenceBoard(evidence);
    this.pin = evidence.position.clone().add(new THREE.Vector3(0, 1.70, 0.26));
    this.package = packageModel(this.office.get('structure')!.group);
    const terminal = manifest.cleanroom.terminal;
    this.terminal = this.surface(terminal.label, at(this.scene, terminal.position), 1.65);
    const desk = at(this.terminal.group, [0, 0, 0]);
    desk.scale.setScalar(1.11);
    consoleDesk(desk, true);
    this.scans = scanGrid(this.scene, this.terminal.group.position, 2.7, 1.26);
    this.airlock = new Airlock(this.scene, manifest.airlock);
    this.passage = new AnalystPassage(this.scene, manifest.characters.default, this.airlock, this.terminal.group.position);
    this.passage.root.visible = false;
    this.airlockCard = article('airlock-feedback');
    this.labels.overlay(this.airlockCard, this.airlock.root.position.clone().add(new THREE.Vector3(0, 2.35, 1.05)));
    this.labels.add(manifest.airlock.label, this.airlock.root.position.clone().add(new THREE.Vector3(0, 0.24, 1.69)));
    this.sqlCard = article('sql-feedback');
    this.labels.overlay(this.sqlCard, this.terminal.group.position.clone().add(new THREE.Vector3(0, 3.10, 0)));
    this.beam = line(this.scene, new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 1, 0), '#ff7561', 0.052);
    this.beam.material.opacity = 0.82;

    for (const [id, zone] of Object.entries(manifest.zones)) this.addBay(id, zone);
    new ResizeObserver(() => this.resize()).observe(viewport);
    this.resize();
    this.renderer.setAnimationLoop((time) => this.animate(time));
  }

  private buildFloor() {
    const floor = this.scene;
    box(floor, '#314c59', [32.30, 0.40, 15.40], [-2.21, -0.35, -0.3]);
    box(floor, '#56777c', [32.60, 0.16, 15.65], [-2.21, -0.63, -0.3]);
    box(floor, '#acaa93', [18.28, 0.18, 15.10], [-9.21, -0.105, -0.3]);
    box(floor, '#81a9ab', [13.93, 0.18, 15.10], [6.96, -0.105, -0.3]);
    box(floor, '#b9c7b8', [17.80, 0.025, 1.40], [-9.24, 0, 2.19]);
    box(floor, '#93bdb8', [12.78, 0.025, 1.40], [6.96, 0, 1.94]);
    box(floor, '#f3d6a0', [18.05, 0.045, 0.08], [-9.16, 0.0, 7.17]);
    box(floor, '#b3ede0', [13.73, 0.045, 0.08], [6.91, 0.0, 7.17]);
    const coordinates: number[] = [];
    for (let x = -18; x <= 13; x += 2) coordinates.push(x, 0.018, -7.82, x, 0.018, 7.20);
    for (let z = -7; z <= 7; z += 2) coordinates.push(-18.31, 0.018, z, 13.88, 0.018, z);
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(coordinates, 3));
    floor.add(new THREE.LineSegments(geometry,
      new THREE.LineBasicMaterial({ color: '#425656', transparent: true, opacity: 0.17 })));

    for (const [x, color, width] of [[-9.16, '#a6ae9c', 18.27], [6.97, '#9ac2bf', 13.93]] as const) {
      box(floor, color, [width, 0.86, 0.17], [x, 0.42, -7.85]);
      box(floor, '#496a73', [width, 0.075, 0.22], [x, 0.86, -7.85]);
    }
    const airZ = this.manifest.airlock.position[2];
    const opening = 1.43;
    for (const [start, end] of [[-7.83, airZ - opening], [airZ + opening, 7.23]]) {
      const depth = end - start;
      const z = (start + end) / 2;
      box(floor, '#617d82', [0.24, 0.33, depth], [0, 0.17, z]);
      const glass = box(floor, '#80c6bf', [0.11, 1.25, depth], [0, 0.95, z]);
      glass.material.transparent = true;
      glass.material.opacity = 0.30;
      glass.material.depthWrite = false;
      box(floor, '#648b8c', [0.16, 0.075, depth], [0, 1.57, z]);
      for (const side of [-1, 1]) box(floor, '#476b72', [0.16, 1.25, 0.10], [0, 0.94, z + side * depth / 2]);
    }
    for (const x of [-3.33, -2.74, -2.14, 1.88, 2.47]) {
      for (const side of [-1, 1]) {
        const mark = box(floor, x < 0 ? '#e9c986' : '#caeedb',
          [0.34, 0.019, 0.061], [x, 0.023, airZ + side * 0.108]);
        mark.rotation.y = side * 0.58;
      }
    }
  }

  private addActor(member: TeamMember) {
    const command = member.id === this.team.leader.id;
    const base = at(this.scene, member.desk);
    teamDesk(base, member.color, command);
    const asset = teamCharacter(this.manifest.characters.default, member.color);
    const home = base.position.clone().add(new THREE.Vector3(-0.08, 0, 1.09));
    asset.object.position.copy(home);
    asset.object.rotation.y = Math.PI * 0.86;
    this.scene.add(asset.object);
    const ring = indicator(asset.object, member.color, 0.53, 0.50);
    const deskLabel = this.labels.add(command ? '관제 데스크' : `${member.badge} 데스크`,
      base.position.clone().add(new THREE.Vector3(-0.10, 0.10, 0.76)));
    const label = this.labels.add(member.label, asset.object.position, 1.98, 0.48);
    label.color = member.color;
    const feedback = article('member-feedback');
    feedback.style.setProperty('--member', member.color);
    feedback.dataset.member = member.id;
    const overlay = this.labels.overlay(feedback, home.clone());
    this.actors.set(member.id, { member, home, deck: base.position, asset, label, deskLabel, ring, overlay });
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
    const { group, label, ring, name } = this.surface(zone.label, base, 1.95);
    label.anchor.set(zone.position[0] - 0.13, 0.17, zone.position[2] + 1.08);
    box(base, '#527b81', [4.15, 0.15, 2.75], [0.10, 0.08, 0]);
    box(base, '#aec8c4', [4.05, 0.05, 2.64], [0.10, 0.173, 0]);
    box(base, '#e0e9d8', [3.76, 0.025, 0.041], [0.10, 0.215, 1.28]);
    const spec = this.manifest.stations[zone.station] ?? {};
    const fallback = stationPrimitive(spec.fallback ?? 'scanner', spec.color ?? '#7b9896');
    const equipment = new Asset(spec, fallback);
    equipment.object.scale.setScalar(1.00);
    equipment.object.position.set(-0.39, 0.21, -0.15);
    base.add(equipment.object);
    ring.position.set(0, 0.217, 0);
    const place = this.manifest.engineers?.[id];
    const idle = new THREE.Vector3(...(place?.idleSpot ?? [1.32, 0, 0.8])).add(base.position);
    const work = new THREE.Vector3(...(place?.workSpot ?? [0.95, 0, 1.06])).add(base.position);
    idle.y += 0.22;
    work.y += 0.22;
    const engineer = characterAsset({ ...this.manifest.characters.default, scale: 1.21, ...place });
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

  update(lot: Lot | undefined, tasks: Assignment[], leaderStep: StepEvent | undefined,
    finding: StepEvent | undefined, engineers: Lot[], reports: AnalysisReport[], live?: StepEvent) {
    const now = performance.now();
    const changed = lot?.runId !== this.activeRun;
    this.activeRun = lot?.runId;
    this.lot = lot;
    this.leaderStep = leaderStep;
    this.finding = finding;
    this.tasks = tasks;
    const newTask = changed && live?.run_id === lot?.runId && live?.status === 'started'
      ? tasks.find((task) => task.event.step_id === live.step_id || task.id === live.step_id) : undefined;
    this.queue.sync(tasks, now, changed || !live, newTask?.id);
    if (changed || !live) {
      this.releasePassage();
      this.delivery = 0;
      for (const actor of this.actors.values()) {
        actor.walk = undefined;
        actor.asset.object.position.copy(actor.home);
      }
    }
    if (live?.run_id === lot?.runId && live?.status === 'succeeded' &&
        (live.step_type === 'answer' || live.step_type === 'turn')) this.delivery = now;
    const finished = tasks.filter(isFinished);
    this.pins = [...finished].sort((a, b) => Date.parse(a.result.occurred_at) - Date.parse(b.result.occurred_at))
      .slice(-4).map((task) => task.status === 'failed' ? '#ed8c7d' : task.member.color);
    this.noteBoard([
      tasks.filter((task) => task.status === 'waiting').length,
      tasks.filter((task) => task.status === 'progress').length,
      finished.length,
    ]);
    this.jobs = new Map(engineers.filter((job) => job.active && job.parentRunId === lot?.runId).map((job) => [job.zone, job]));
    this.reports = new Map([...reports].reverse().map((report) => [report.zone, report]));
  }

  private workPoint(zone: string) {
    const surface = this.office.get(zone);
    return surface?.group.position.clone().add(new THREE.Vector3(0.35, 0, 1.42));
  }

  private advance(actor: Actor, end: THREE.Vector3, dt: number, reduced: boolean,
    pose: 'stand' | 'seated' | 'work' | 'idle') {
    const { asset } = actor;
    const point = asset.object.position;
    if (actor.walk && actor.walk.end.distanceToSquared(end) > 0.01) actor.walk = undefined;
    if (reduced) {
      point.copy(end);
      actor.walk = undefined;
    } else if (!actor.walk && point.distanceToSquared(end) > 0.018) {
      const path = new THREE.CurvePath<THREE.Vector3>();
      const start = point.clone();
      const waypoints = [start];
      const across = Math.abs(start.x - end.x) > 2.3;
      const opposite = (start.z < 1.5 && end.z > 2.8) || (end.z < 1.5 && start.z > 2.8);
      if (across && start.x > -2.2 && end.z > 4.5) {
        const aisle = this.manifest.airlock.position[2] + 2.65;
        waypoints.push(new THREE.Vector3(start.x, 0, aisle), new THREE.Vector3(end.x, 0, aisle));
      } else if (across && opposite) {
        waypoints.push(new THREE.Vector3(start.x, 0, 2.18), new THREE.Vector3(end.x, 0, 2.18));
      }
      waypoints.push(end);
      for (let i = 1; i < waypoints.length; i++) {
        path.add(new THREE.LineCurve3(waypoints[i - 1], waypoints[i]));
      }
      actor.walk = { points: path, end, progress: 0 };
    }
    const walk = actor.walk;
    if (walk) {
      const distance = walk.points.getLength();
      walk.progress = Math.min(1, walk.progress + dt * Math.max(4.9, distance / 1.28) / distance);
      const next = walk.points.getPoint(walk.progress);
      this.face(actor, next);
      point.copy(next);
      if (walk.progress >= 1) actor.walk = undefined;
    } else if (pose === 'work' || pose === 'seated') asset.object.rotation.y = Math.PI * 0.94;
    asset.setState(walk ? 'walk' : reduced && pose === 'stand' ? 'idle' : pose);
    asset.tick(reduced ? 0 : dt);
    actor.label.lift = !walk && pose === 'seated' ? 1.66 : 1.98;
  }

  private face(actor: Actor, next: THREE.Vector3) {
    const from = actor.asset.object.position;
    if (from.distanceToSquared(next) > 0.018) {
      actor.asset.object.rotation.y = Math.atan2(next.x - from.x, next.z - from.z);
    }
  }

  private fly(id: string, from: THREE.Vector3, to: THREE.Vector3, fraction: number, color: string) {
    let card = this.flights.get(id);
    if (!card) {
      const root = at(this.scene, [0, 0, 0]);
      const sheet = box(root, '#fffbec', [1.36, 0.84, 0.055], [0, 0, 0]);
      const tab = box(root, color, [1.20, 0.18, 0.035], [0, 0.23, 0.04]);
      for (const y of [0.04, -0.13]) box(root, '#627d85', [0.91, 0.034, 0.03], [-0.04, y, 0.041]);
      sheet.material.emissive.set('#e4daa7');
      sheet.material.emissiveIntensity = 0.28;
      card = { root, material: tab.material };
      this.flights.set(id, card);
    }
    card.root.visible = true;
    const t = Math.max(0, Math.min(fraction, 1));
    card.root.position.copy(from).lerp(to, t);
    card.root.position.y += Math.sin(Math.PI * t) * Math.min(2.8, from.distanceTo(to) / 4);
    card.root.rotation.set(-0.35, -0.23, (1 - t) * 0.36 - 0.12);
    card.material.color.set(color);
  }

  private releasePassage() {
    if (!this.passageActor) return;
    this.passageActor.asset.object.visible = this.passageActor.label.visible = true;
    this.passage.root.visible = false;
    if (this.passageLabel) this.labels.remove(this.passageLabel);
    this.passageLabel = undefined;
    this.passageActor = undefined;
    this.passageUntil = 0;
  }

  private movePassage(frame: AssignmentFrame | undefined, time: number, dt: number, reduced: boolean) {
    const current = frame && this.actors.get(frame.task.member.id);
    if (!this.passageActor && current && frame.phase !== 'dispatch') {
      this.passageActor = current;
      this.passage.root.visible = true;
      current.asset.object.visible = current.label.visible = false;
      this.passage.place(current.asset.object.position, reduced || frame.compressed);
      this.passageLabel = this.labels.add(current.member.label, this.passage.root.position, 1.99, 0.48);
      this.passageLabel.color = current.member.color;
    }
    const actor = this.passageActor;
    if (!actor) {
      this.airlock.update('office', 0, time, reduced);
      return;
    }
    const work = Boolean(frame && actor === current && frame.phase === 'work');
    if (work) this.passageUntil = time + 2600;
    const openNext = this.tasks.some((task) => task.zone === 'terminal' && task.member.id === actor.member.id && !isFinished(task));
    const inside = work || openNext || (this.lot?.active && this.lot.zone === 'terminal' && time < this.passageUntil);
    const fast = Boolean(frame?.compressed || (frame && isFinished(frame.task)));
    // The airlock reserves one passage at a time. Other work continues in the office.
    if (reduced) this.passage.place(actor.home, Boolean(inside));
    this.passage.update(actor.home, Boolean(inside), fast, time, dt, reduced, work);
    this.viewport.dataset.passage = this.passage.phase;
    if (this.passage.phase === 'office' && !inside) {
      actor.asset.object.position.copy(this.passage.root.position);
      this.releasePassage();
    }
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.viewport;
    if (!width || !height) return;
    const aspect = width / height;
    const narrow = width < 850;
    this.camera.position.set(3.85, 35, 37);
    this.camera.lookAt(-2.45, 0.29, -0.35);
    this.camera.updateMatrixWorld();
    const half = Math.max(7.8, 17.65 / aspect);
    this.camera.left = -half * aspect;
    this.camera.right = half * aspect;
    this.camera.top = half;
    this.camera.bottom = -half;
    this.camera.near = 0.1;
    this.camera.far = 100;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.labels.resize(width, height, this.renderer.getPixelRatio(), narrow);
  }

  private animate(time: number) {
    const dt = Math.min(0.24, Math.max(0, (time - this.previous) / 1000));
    this.previous = time;
    const reduced = motion.matches;
    const frames = this.queue.frames(time, reduced);
    const leader = this.actors.get(this.team.leader.id)!;
    const command = leader.deck.clone().addScaledVector(up, 1.53);
    const sql = frames.find((frame) => frame.task.zone === 'terminal' &&
      (!this.passageActor || frame.task.member.id === this.passageActor.member.id));
    const work = frames.filter((frame) => frame.phase === 'work');
    const dispatch = frames.filter((frame) => frame.phase === 'dispatch');
    const reporting = frames.filter((frame) => frame.phase === 'report');
    for (const flight of this.flights.values()) flight.root.visible = false;
    this.movePassage(sql, time, dt, reduced);
    const phase = this.passageActor ? this.passage.phase : 'office';
    if (this.viewport.dataset.passage !== phase) this.viewport.dataset.passage = phase;
    this.airlockCard.hidden = phase === 'office' || phase === 'data';
    if (!this.airlockCard.hidden) card(this.airlockCard, '에어샤워', phaseLabel[phase],
      phase === 'shower' ? '후드 · 마스크 착용' : undefined, phase === 'shower' ? 'shower' : '');

    let workingMembers = 0;
    for (const actor of this.actors.values()) {
      const frame = frames.find((item) => item.task.member.id === actor.member.id);
      const isLeader = actor === leader;
      const assigning = frame?.phase === 'dispatch';
      const isSql = frame?.task.zone === 'terminal';
      const target = frame && !isSql ? this.workPoint(frame.task.zone) : undefined;
      const company = leader.home.clone().add(new THREE.Vector3(1.33, 0, 0.80));
      const returning = frame?.phase === 'report' && !reduced && this.walksToReport(frame, leader);
      const onTask = frame?.phase === 'work' && !isSql;
      const end = (onTask && target) || (returning && company) || actor.home;
      const isHere = actor !== this.passageActor;
      if (isHere) {
        this.advance(actor, end, dt, reduced || Boolean(frame?.compressed),
          assigning && !isLeader ? 'stand' : onTask ? 'work' : returning ? 'idle' : 'seated');
        if (assigning && !isLeader) this.face(actor, leader.home);
      }
      actor.ring.visible = Boolean(frame) || isLeader;
      actor.deskLabel.visible = isLeader || !isHere || actor.asset.object.position.distanceToSquared(actor.home) > 1;
      actor.overlay.element.hidden = true;
      if (frame?.phase === 'report' && reporting.length > 1 && !isLeader) {
        const result = frame.task.result;
        const detail = reportDetail(result);
        const origin = actor === this.passageActor ? this.passage.root.position : actor.asset.object.position;
        actor.overlay.anchor.copy(origin).addScaledVector(up, 2.87);
        card(actor.overlay.element, `${actor.member.label} → 리더`,
          brief(result.artifact?.title ?? result.label ?? '작업 보고', 37),
          detail ? brief(detail, 42) : undefined,
          frame.task.status === 'failed' ? 'error' : '');
      }
      if (frame?.phase !== 'work') continue;
      if (isSql) {
        if (actor === this.passageActor && phase === 'data') workingMembers++;
        else if (actor !== this.passageActor) {
          actor.overlay.anchor.copy(actor.home).addScaledVector(up, 2.4);
          card(actor.overlay.element, actor.member.label, '에어샤워 입실 대기');
        }
        continue;
      }
      const atZone = actor.asset.object.position.distanceToSquared(end) < 0.06;
      if (atZone) workingMembers++;
      if (isLeader) continue;
      const artifact = frame.task.event.artifact;
      actor.overlay.anchor.copy(actor.asset.object.position).addScaledVector(up, 2.83);
      const short = artifact?.items?.[0];
      card(actor.overlay.element, atZone ? '작업 중' : '이동 중',
        artifact?.title ?? frame.task.title, atZone && short ? brief(short, 41) : undefined,
        artifactTone(artifact, frame.task.event.status === 'failed'));
    }
    this.viewport.dataset.working = String(workingMembers);

    for (const frame of dispatch) {
      const { task, elapsed, compressed } = frame;
      if (task.member.id === leader.member.id || reduced) continue;
      const desk = this.actors.get(task.member.id)?.deck ?? this.bays.get(task.zone)?.work;
      if (desk) this.fly(task.member.id, command, desk.clone().addScaledVector(up, 1.4),
        elapsed / (compressed ? 240 : ASSIGN_MS), task.member.color);
    }
    for (const frame of reporting) {
      const { task, elapsed, compressed } = frame;
      const returns = this.walksToReport(frame, leader);
      const duration = compressed ? 400 : returns ? 700 : 960;
      const travel = elapsed - (returns ? 850 : 0);
      if (reduced || travel < 0 || travel > duration) continue;
      const origin = returns ? command :
        (task.zone === 'terminal' ? this.terminal.group.position : this.workPoint(task.zone)) ??
        this.bays.get(task.zone)?.work ?? command;
      this.fly(task.member.id, origin.clone().addScaledVector(up, returns ? 0.09 : 1.53), this.pin,
        travel / duration, task.status === 'failed' ? '#f39183' : task.member.color);
    }
    const delivered = this.delivery > 0 && time - this.delivery < 1350;
    if (delivered && !reduced) this.fly('answer', command, command.clone().add(new THREE.Vector3(0.7, 1.2, 4.8)),
      (time - this.delivery) / 1350, '#83ddbc');
    this.showLeader(leader, dispatch, reporting, delivered);

    const byZone = new Map(work.map(({ task }) => [task.zone, task]));
    const recentReport = new Map(reporting.map(({ task }) => [task.zone, task]));
    for (const [id, surface] of this.office) {
      const task = byZone.get(id) ?? recentReport.get(id);
      surface.ring.visible = Boolean(task);
      surface.ring.material.color.set(task?.status === 'failed' ? errorColor : task?.member.color ?? processColor);
    }
    const catalog = byZone.get('catalog') ?? recentReport.get('catalog');
    this.shelf(Boolean(catalog), catalog?.event.artifact ?? undefined, 1);
    const doc = byZone.get('library') ?? recentReport.get('library');
    this.library(doc ? Math.min(3, doc.event.artifact?.items?.length ?? 1) : 0, 1);
    this.board(this.pins);
    const structure = byZone.get('structure') ?? recentReport.get('structure');
    this.packageProgress = THREE.MathUtils.lerp(this.packageProgress, Number(Boolean(structure)),
      reduced ? 1 : Math.min(1, dt * 5));
    const target = structure?.event.target_zone;
    const source = this.package(this.packageProgress, structure?.event.artifact?.items ?? [], target);
    const receiver = target ? this.bays.get(target) : undefined;
    this.beam.visible = Boolean(receiver && this.packageProgress > 0.5);
    if (this.beam.visible && receiver) moveLine(this.beam, source,
      receiver.group.position.clone().add(new THREE.Vector3(-0.22, 1.18, 0)));
    this.showSqlCard(sql?.task.event, phase, time, reduced);

    const arrivals = new Set(frames.filter(({ task, phase }) => task.member.id.startsWith('bay:') && phase === 'dispatch')
      .map(({ task }) => task.zone));
    for (const [id, bay] of this.bays) this.updateBay(id, bay, arrivals.has(id), dt, reduced, id === target && this.beam.visible);
    this.renderer.render(this.scene, this.camera);
    this.labels.draw(this.camera);
  }

  private walksToReport(frame: AssignmentFrame, leader: Actor) {
    const target = this.workPoint(frame.task.zone);
    return !frame.compressed && !frame.queued && Boolean(target && target.distanceTo(leader.home) < 8.5);
  }

  private showLeader(leader: Actor, dispatch: AssignmentFrame[], reporting: AssignmentFrame[], delivered: boolean) {
    const pending = this.tasks.filter((task) => !isFinished(task)).length;
    const label = pending ? `리더 · 보고 대기 ${pending}` : '리더';
    const task = dispatch.at(-1)?.task;
    const report = reporting.length === 1 ? reporting[0].task : undefined;
    const step = this.leaderStep;
    if (task && task.member.id !== leader.member.id) {
      const desk = this.actors.get(task.member.id)?.deck ?? this.bays.get(task.zone)?.work;
      if (desk) this.face(leader, desk);
    }
    const bubble = this.leaderCard.element;
    if (delivered || this.lot?.complete) {
      card(bubble, '리더 · 답변 전달', this.finding?.artifact?.title ?? step?.artifact?.title ?? '최종 보고 완료',
        this.finding?.summary ? brief(this.finding.summary) : undefined, artifactTone(this.finding?.artifact));
    } else if (dispatch.length > 1) {
      card(bubble, label, '병렬 배정', dispatch.slice(-3).map(({ task }) =>
        `${task.member.label} · ${brief(task.title, 23)}`).join('\n'));
    } else if (task) {
      card(bubble, label, task.member.id === leader.member.id ? brief(task.title) :
        `${task.member.label}, ${brief(task.title, 32)} 부탁해`);
    } else if (report) {
      const result = report.result.artifact;
      const summary = reportDetail(report.result);
      card(bubble, `${report.member.label} → 리더`,
        report.status === 'cancelled' ? '작업 종료' : result?.title ??
          (report.status === 'failed' ? '작업 실패' : report.result.label ?? '작업 완료'),
        summary ? brief(summary) : undefined, report.status === 'failed' ? 'error' : artifactTone(result));
    } else if (reporting.length) {
      card(bubble, label, `보고 접수 ${reporting.length}건`);
    } else if (pending) {
      card(bubble, '관제 데스크', `보고 대기 ${pending}`);
    } else if (step?.step_type === 'answer' && this.lot?.active) {
      card(bubble, '리더', '최종 보고 작성 중');
    } else if (step?.step_type === 'thinking' && this.lot?.active) {
      card(bubble, '리더 · 판단 중', brief(this.finding?.summary ?? step.summary ?? step.label ?? '근거 검토 중'));
    } else if (this.lot?.active) {
      card(bubble, '리더', this.pins.length ? '근거 검토 중' : '계획 중');
    } else if (this.lot) {
      card(bubble, '리더', '조사 종료', undefined, 'error');
    } else bubble.hidden = true;
  }

  private showSqlCard(sql: StepEvent | undefined, phase: string, time: number, reduced: boolean) {
    const visible = Boolean(sql && phase === 'data');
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
        : '데이터 스캔 중'), failed ? 'error' : '');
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
      report.title, undefined, report.confirmed ? 'confirmed' : '');
    else bay.card.hidden = true;
  }
}
