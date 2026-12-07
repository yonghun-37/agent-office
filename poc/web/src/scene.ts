import * as THREE from 'three';
import { Airlock, AnalystPassage, phaseLabel } from './airlock';
import { MapLabels } from './labels';
import type { MapLabel } from './labels';
import { Asset, box, teamCharacter } from './models';
import { at, catalogShelf, consoleDesk, evidenceBoard, indicator, libraryShelf, line, moveLine, packageModel, teamDesk } from './office-props';
import { FloorCamera } from './camera';
import { DataFab, sign } from './fab';
import { tableFor } from './data-tables';
import { ASSIGN_MS, AssignmentQueue, isFinished, memberRouter } from './team';
import type { Assignment, AssignmentFrame } from './team';
import type { Artifact, Lot, Manifest, StepEvent, TeamMember } from './types';

const motion = matchMedia('(prefers-reduced-motion: reduce)');
const processColor = '#2F9E5F';
const errorColor = '#D2392B';
const number = new Intl.NumberFormat('ko-KR');

type Surface = { group: THREE.Group; label: MapLabel; name: string; ring: ReturnType<typeof indicator> };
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
  node.textContent = value.replace(/\s+·\s+/g, ', ');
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

export class Cleanroom {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera();
  private renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  private labels: MapLabels;
  private office = new Map<string, Surface>();
  readonly view: FloorCamera;
  private fab: DataFab;
  private airlock: Airlock;
  private passage: AnalystPassage;
  private terminal: Surface;
  private team: ReturnType<typeof memberRouter>;
  private actors = new Map<string, Actor>();
  private queue = new AssignmentQueue();
  private tasks: Assignment[] = [];
  private sqlSeen = new Set<string>();
  private sqlJobs: { task: Assignment; table?: string; dwell: number }[] = [];
  private sqlExit = false;
  private leaderCard: ReturnType<MapLabels['overlay']>;
  private passageLabel?: MapLabel;
  private passageActor?: Actor;

  private airlockCard: HTMLElement;
  private sqlCard: HTMLElement;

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
  private flights = new Map<string, FlyingCard>();
  private previous = performance.now();
  private compact = false;

  constructor(private viewport: HTMLElement, private manifest: Manifest) {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    viewport.append(this.renderer.domElement);
    this.labels = new MapLabels(viewport);
    this.view = new FloorCamera(this.camera, viewport);
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#889294', 1.85));
    const sun = new THREE.DirectionalLight('#fff3e5', 2.0);
    sun.position.set(-14, 23, 12);
    this.scene.add(sun);
    // The architecture is fixed. Render its shadows once and keep live people and carriers independent.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    sun.castShadow = true;
    Object.assign(sun.shadow.camera, { left: -25, right: 25, top: 23, bottom: -23, near: 1, far: 85 });
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.normalBias = 0.03;
    sun.shadow.bias = -0.0004;
    sun.shadow.camera.updateProjectionMatrix();

    this.buildFloor();
    this.team = memberRouter(manifest);
    for (const member of this.team.members) this.addActor(member);
    const leader = this.actors.get(this.team.leader.id)!;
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
    const terminal = manifest.cleanroom.query_tool;
    this.fab = new DataFab(this.scene, manifest.cleanroom, this.labels);
    this.terminal = this.surface(terminal.label, at(this.scene, terminal.position), 2.15);
    this.terminal.label.visible = false;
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

    this.scene.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !(node.material instanceof THREE.MeshStandardMaterial)) return;
      let parent: THREE.Object3D | null = node;
      while (parent && !parent.userData.mobilePart) parent = parent.parent;
      if (!parent) {
        node.castShadow = !node.material.transparent;
        node.receiveShadow = true;
      }
    });
    this.renderer.shadowMap.needsUpdate = true;
    new ResizeObserver(() => this.resize()).observe(viewport);
    this.resize();
    this.renderer.setAnimationLoop((time) => this.animate(time));
  }

  private buildFloor() {
    const floor = this.scene;
    box(floor, '#b3bfc1', [36.55, 0.44, 19.5], [-4.0, -0.40, 0.4]);
    box(floor, '#e2d6c5', [22.16, 0.20, 19.28], [-11.08, -0.105, 0.4]);
    box(floor, '#d9e6e9', [14.16, 0.20, 19.28], [7.08, -0.105, 0.4]);
    const edges: number[] = [];
    for (let x = -22; x <= 14; x += 2) edges.push(x, 0.004, -9.14, x, 0.004, 10);
    for (let z = -9; z <= 10; z += 2) edges.push(-22.08, 0.004, z, 14.12, 0.004, z);
    floor.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position',
      new THREE.Float32BufferAttribute(edges, 3)), new THREE.LineBasicMaterial({ color: '#657278', transparent: true, opacity: 0.18 })));
    box(floor, '#c6b7a2', [21.75, 0.035, 4.13], [-11.07, 0.014, 7.08]);
    box(floor, '#f7f4e9', [21.55, 0.032, 3.92], [-11.07, 0.042, 7.08]);
    box(floor, '#c5d1d4', [14.05, 0.72, 0.20], [7.02, 0.35, -9.16]);
    box(floor, '#c8bca9', [22.18, 0.72, 0.20], [-11.07, 0.35, -9.16]);
    const airZ = this.manifest.airlock.position[2];
    for (const [start, end] of [[-9.17, airZ - 1.35], [airZ + 1.35, 10.04]]) {
      const depth = end - start;
      const z = (start + end) / 2;
      box(floor, '#8b999e', [0.24, 0.25, depth], [0, 0.13, z]);
      const glass = box(floor, '#91afb8', [0.09, 1.56, depth], [0, 1.03, z]);
      glass.material.transparent = true;
      glass.material.opacity = 0.28;
      glass.material.depthWrite = false;
      box(floor, '#98aaaf', [0.14, 0.06, depth], [0, 1.82, z]);
      for (let x = start; x <= end; x += 3.0) box(floor, '#86989c', [0.13, 1.65, 0.10], [0, 0.96, x]);
    }
    box(floor, '#f4c542', [3.65, 0.047, 2.88], [0, 0.039, airZ]);
    for (const x of [-2.63, -2.21, 2.15, 2.57]) {
      for (const side of [-1, 1]) {
        const mark = box(floor, '#af8934', [0.33, 0.02, 0.065], [x, 0.024, airZ + side * 0.09]);
        mark.rotation.y = side * 0.58;
      }
    }
    // Section lettering is part of the floor plan. It stays with its room when panning.
    const section = (title: string, x: number, z: number, width: number) => {
      const group = at(floor, [x, 0.09, z]);
      group.rotation.x = -Math.PI / 2 + 0.40;
      sign(group, width, 0.80, 0, 0, 0, '', '#47575a', title);
    };
    section(this.manifest.office.label, -17.2, 4.65, 5.4);
    section(this.manifest.office.engineering.label, this.manifest.office.engineering.position[0], 9.5, 5.8);
    section(this.manifest.cleanroom.label, 5.8, 8.30, 5.3);
  }

  private addActor(member: TeamMember) {
    const command = member.id === this.team.leader.id;
    const base = at(this.scene, member.desk);
    teamDesk(base, member.color, command);
    const asset = teamCharacter(this.manifest.characters.default, member.color);
    asset.object.userData.mobilePart = true;
    const home = base.position.clone().add(new THREE.Vector3(-0.08, 0, 1.09));
    asset.object.position.copy(home);
    asset.object.rotation.y = Math.PI * 0.86;
    this.scene.add(asset.object);
    const ring = indicator(asset.object, member.color, 0.53, 0.50);
    const deskLabel = this.labels.add(member.target_zone ? member.label : command ? '관제 데스크' : `${member.badge} 데스크`,
      base.position.clone().add(new THREE.Vector3(-0.10, 0.10, member.target_zone ? 2.04 : 0.76)));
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

  update(lot: Lot | undefined, tasks: Assignment[], leaderStep: StepEvent | undefined,
    finding: StepEvent | undefined, engineers: Lot[], live?: StepEvent,
    engineerQueries: Assignment[] = [], staleTables: Set<string> = new Set()) {
    const now = performance.now();
    const changed = lot?.runId !== this.activeRun;
    this.activeRun = lot?.runId;
    this.lot = lot;
    this.leaderStep = leaderStep;
    this.finding = finding;
    this.tasks = tasks;
    const newTask = changed && live?.run_id === lot?.runId && live?.status === 'started'
      ? tasks.find((task) => task.event.step_id === live.step_id || task.id === live.step_id) : undefined;
    const settled = Boolean(lot && !lot.active);
    this.queue.sync(tasks, now, changed || !live || settled, newTask?.id);
    if (changed || !live) {
      this.releasePassage();
      this.sqlSeen.clear();
      this.sqlJobs.length = 0;
      this.sqlExit = false;
      this.fab.reset();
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
    if (settled) {
      this.sqlJobs.length = 0;
      this.sqlExit = false;
      this.fab.reset();
      this.releasePassage();
      for (const actor of this.actors.values()) {
        actor.walk = undefined;
        actor.asset.object.position.copy(actor.home);
      }
    }
    this.fab.hold(staleTables);
    this.viewport.dataset.holds = [...staleTables].join(',');
    for (const task of settled ? [] : [...tasks.filter((task) => task.zone === 'terminal'), ...engineerQueries]) {
      let job = this.sqlJobs.find((entry) => entry.task.id === task.id);
      if (task.status === 'cancelled') {
        this.sqlSeen.add(task.id);
        if (job) {
          const index = this.sqlJobs.indexOf(job);
          this.sqlJobs.splice(index, 1);
          if (index === 0 && this.passageActor) {
            this.sqlExit = true;
            this.fab.reset();
          }
        }
        continue;
      }
      if (!job && !this.sqlSeen.has(task.id)) {
        this.sqlSeen.add(task.id);
        if ((changed || !live) && isFinished(task)) continue;
        job = { task, dwell: 0 };
        this.sqlJobs.push(job);
      }
      if (job) {
        job.task = task;
        job.table = tableFor(task.event.artifact ?? task.result.artifact, this.fab.tableNames) ?? job.table;
      }
    }
    this.jobs = new Map(engineers.filter((job) => job.active && job.parentRunId === lot?.runId)
      .map((job) => [job.focus?.target_zone ?? job.zone, job]));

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
  }

  private movePassage(time: number, dt: number, reduced: boolean) {
    const job = this.sqlJobs[0];
    if (!this.passageActor && job) {
      const current = this.actors.get(job.task.member.id);
      if (current) {
        this.passageActor = current;
        this.passage.root.visible = true;
        current.asset.object.visible = current.label.visible = false;
        this.passage.place(current.asset.object.position, reduced, current.member.color);
        this.passageLabel = this.labels.add(current.member.label, this.passage.root.position, 1.99, 0.48);
        this.passageLabel.color = current.member.color;
      }
    }
    const actor = this.passageActor;
    const active = Boolean(job && actor === this.actors.get(job.task.member.id) && !this.sqlExit);
    if (actor) {
      const focus = actor.member.target_zone ? this.jobs.get(actor.member.target_zone) : this.lot;
      const keepInside = active || (!job && !this.sqlExit && focus?.active === true && focus.zone === 'terminal');
      this.passage.update(actor.home, keepInside, !!job && isFinished(job.task), time, dt, reduced, active);
      if (!keepInside && this.passage.phase === 'office') {
        actor.asset.object.position.copy(this.passage.root.position);
        this.releasePassage();
        this.sqlExit = false;
      }
    } else this.airlock.update('office', 0, time, reduced);
    const inside = active && this.passage.phase === 'data';
    const pace = this.sqlJobs.length > 1 && job && isFinished(job.task) ? 2.2 : 1;
    const transport = this.fab.update(inside, job?.table, job?.task.event, dt * pace, reduced);
    if (inside && !transport.moving && job && isFinished(job.task)) {
      job.dwell += dt * pace;
      if (job.dwell >= (reduced ? 0.18 : 0.85)) {
        this.sqlJobs.shift();
        this.fab.reset();
        const next = this.sqlJobs[0];
        this.sqlExit = Boolean(next && next.task.member.id !== actor?.member.id);
      }
    }
    const ds = this.viewport.dataset;
    ds.operator = actor?.member.id ?? '';
    ds.carrier = transport.table;
    ds.oht = transport.moving ? 'carrying' : inside ? 'docked' : 'idle';
    ds.ohtLocation = transport.inAisle ? 'aisle' : '';
    ds.signal = transport.state === '알람' ? 'alarm' : transport.state === '가동' ? 'run' : 'wait';
    this.terminal.ring.visible = inside;
    this.showSqlCard(inside ? job?.task.event : undefined, transport.table, transport.moving);
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.viewport;
    if (!width || !height) return;
    const bounds = new THREE.Box3(new THREE.Vector3(-22.4, -0.64, -9.4), new THREE.Vector3(14.3, 4.85, 10.23));
    this.view.resize(width, height, bounds);
    this.renderer.setSize(width, height, false);
    this.compact = width < 620;
    this.labels.resize(width, height, this.renderer.getPixelRatio(), this.compact);
  }

  private animate(time: number) {
    const dt = Math.min(0.5, Math.max(0, (time - this.previous) / 1000));
    this.previous = time;
    const reduced = motion.matches;
    const frames = this.queue.frames(time, reduced);
    const leader = this.actors.get(this.team.leader.id)!;
    const command = leader.deck.clone().addScaledVector(up, 1.53);
    const work = frames.filter((frame) => frame.phase === 'work');
    const dispatch = frames.filter((frame) => frame.phase === 'dispatch');
    const reporting = frames.filter((frame) => frame.phase === 'report');
    for (const flight of this.flights.values()) flight.root.visible = false;
    this.movePassage(time, dt, reduced);
    const phase = this.passageActor ? this.passage.phase : 'office';
    if (this.viewport.dataset.passage !== phase) this.viewport.dataset.passage = phase;
    this.airlockCard.hidden = phase === 'office' || phase === 'data';
    if (!this.airlockCard.hidden) card(this.airlockCard, '에어샤워', phaseLabel[phase],
      phase === 'shower' ? '방진복 착용' : undefined, phase === 'shower' ? 'shower' : '');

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
      const away = !isHere || actor.asset.object.position.distanceToSquared(actor.home) > 1;
      actor.deskLabel.visible = actor.member.target_zone ? true : away;
      const detailed = !this.compact || this.view.zoom > 1.35;
      actor.deskLabel.visible &&= detailed || !!frame;
      actor.label.visible = isHere && (!actor.member.target_zone || away) && (detailed || isLeader || !!frame);
      actor.overlay.element.hidden = true;
      if (frame?.phase === 'report' && reporting.length > 1 && !isLeader) {
        const result = frame.task.result;
        const detail = reportDetail(result);
        const origin = actor === this.passageActor ? this.passage.root.position : actor.asset.object.position;
        actor.overlay.anchor.copy(origin).addScaledVector(up, 2.87);
        card(actor.overlay.element, `${actor.member.label} 보고`,
          brief(result.artifact?.title ?? result.label ?? '작업 보고', 37),
          detail ? brief(detail, 42) : undefined,
          frame.task.status === 'failed' ? 'error' : '');
      }
      if (actor.member.target_zone && frame?.phase === 'work') {
        actor.overlay.anchor.copy(actor.home).addScaledVector(up, 2.38);
        const job = this.jobs.get(actor.member.target_zone);
        if (actor !== this.passageActor)
          card(actor.overlay.element, actor.member.label, job?.focus?.label ?? '인계 접수');
        continue;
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
      const desk = this.actors.get(task.member.id)?.deck;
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
        this.actors.get(task.member.id)?.deck ?? command;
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
      surface.label.visible = !this.compact || !!task || this.view.zoom > 1.35;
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
    const receiver = target ? [...this.actors.values()].find((actor) => actor.member.target_zone === target) : undefined;
    this.beam.visible = Boolean(receiver && this.packageProgress > 0.5);
    if (this.beam.visible && receiver) moveLine(this.beam, source,
      receiver.deck.clone().add(new THREE.Vector3(-0.22, 1.18, 0)));
    this.viewport.dataset.handoff = frames.filter(({ task, phase }) =>
      task.member.target_zone && phase !== 'report').map(({ task }) => task.member.target_zone).join(',');
    const focus = this.passageActor ? this.passage.root.position :
      this.actors.get((dispatch.at(-1) ?? work.at(-1) ?? reporting.at(-1))?.task.member.id ?? '')?.asset.object.position;
    this.view.update(dt, focus ?? (this.lot?.active ? leader.home : undefined));
    this.renderer.render(this.scene, this.camera);
    this.labels.draw(this.camera);
  }

  private walksToReport(frame: AssignmentFrame, leader: Actor) {
    const target = this.workPoint(frame.task.zone);
    return !frame.compressed && !frame.queued && Boolean(target && target.distanceTo(leader.home) < 8.5);
  }

  private showLeader(leader: Actor, dispatch: AssignmentFrame[], reporting: AssignmentFrame[], delivered: boolean) {
    const pending = this.tasks.filter((task) => !isFinished(task)).length;
    const label = pending ? `리더 보고 대기 ${pending}` : '리더';
    const task = dispatch.at(-1)?.task;
    const report = reporting.length === 1 ? reporting[0].task : undefined;
    const step = this.leaderStep;
    if (task && task.member.id !== leader.member.id) {
      const desk = this.actors.get(task.member.id)?.deck;
      if (desk) this.face(leader, desk);
    }
    const bubble = this.leaderCard.element;
    if (delivered || this.lot?.complete) {
      card(bubble, '답변 전달', this.finding?.artifact?.title ?? step?.artifact?.title ?? '최종 보고 완료',
        this.finding?.summary ? brief(this.finding.summary) : undefined, artifactTone(this.finding?.artifact));
    } else if (dispatch.length > 1) {
      card(bubble, label, '병렬 배정', dispatch.slice(-3).map(({ task }) =>
        `${task.member.label} 담당, ${brief(task.title, 23)}`).join('\n'));
    } else if (task) {
      card(bubble, label, task.member.id === leader.member.id ? brief(task.title) :
        `${task.member.label}, ${brief(task.title, 32)} 부탁해`);
    } else if (report) {
      const result = report.result.artifact;
      const summary = reportDetail(report.result);
      card(bubble, `${report.member.label} 보고`,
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
      card(bubble, '리더 판단 중', brief(this.finding?.summary ?? step.summary ?? step.label ?? '근거 검토 중'));
    } else if (this.lot?.active) {
      card(bubble, '리더', this.pins.length ? '근거 검토 중' : '계획 중');
    } else if (this.lot) {
      card(bubble, '리더', '조사 종료', undefined, 'error');
    } else bubble.hidden = true;
  }

  private showSqlCard(sql: StepEvent | undefined, table: string, moving: boolean) {
    this.sqlCard.hidden = !sql;
    if (!sql) return;
    const artifact = sql.artifact;
    const failed = sql.status === 'failed' || Boolean(artifact?.error);
    const metrics = artifact?.metrics;
    const detail = artifact?.error ?? [metrics?.rows == null ? '' : `${number.format(metrics.rows)}행`,
      metrics?.ms == null ? '' : `${number.format(metrics.ms)} ms`].filter(Boolean).join(' / ');
    card(this.sqlCard, failed ? 'SQL 오류' : moving ? '캐리어 이송 중' : '조회 장비', table,
      detail || undefined, failed ? 'error' : '');
  }
}
