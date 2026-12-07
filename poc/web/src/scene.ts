import * as THREE from 'three';
import { Airlock, AnalystPassage, phaseLabel } from './airlock';
import { MapLabels } from './labels';
import type { MapLabel } from './labels';
import { Asset, box, teamCharacter } from './models';
import { at, catalogShelf, configureProp, consoleDesk, evidenceBoard, indicator, libraryShelf, packageModel } from './office-props';
import { Meeting, OfficePaths, Walker } from './office-motion';
import { buildFurnitureProp, buildOfficeInterior } from './office-interior';
import { FloorCamera } from './camera';
import { DataFab, sign } from './fab';
import { tableFor } from './data-tables';
import { ASSIGN_MS, AssignmentQueue, isFinished, memberRouter, requiresCleanroom } from './team';
import type { Assignment } from './team';
import type { Lot, Manifest, StepEvent, TeamMember } from './types';
import type { PropSpec } from './props/catalog';
import { stationPosition } from './manifest';
import { LayoutDebug } from './layout-debug';

const motion = matchMedia('(prefers-reduced-motion: reduce)');
const processColor = '#2F9E5F';
const errorColor = '#D2392B';
const number = new Intl.NumberFormat('ko-KR');
// The fab's overhead rail is taller than the office partitions and meeting screen.
const floorBounds = [
  new THREE.Box3(new THREE.Vector3(-22.4, -0.64, -9.4), new THREE.Vector3(0, 3.08, 10.23)),
  new THREE.Box3(new THREE.Vector3(-2.7, -0.64, -9.4), new THREE.Vector3(14.3, 4.85, 10.23)),
];

type Surface = { group: THREE.Group; label: MapLabel; name: string; ring: ReturnType<typeof indicator> };
type PropAnimation = (task: Assignment | undefined, dt: number, reduced: boolean) => void;
type Actor = {
  member: TeamMember;
  deck: THREE.Vector3;
  asset: Asset;
  label: MapLabel;
  walker: Walker;
  lastBusy: number;
  loungeDelay: number;
  overlay: ReturnType<MapLabels['overlay']>;
  ring: ReturnType<typeof indicator>;
};
type FlyingCard = { root: THREE.Group; material: THREE.MeshStandardMaterial };
const up = new THREE.Vector3(0, 1, 0);

function brief(text: string, limit = 68) {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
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
  private paths: OfficePaths;
  private entrance: THREE.Vector3;
  private interior: ReturnType<typeof buildOfficeInterior>;
  private meeting = new Meeting();
  private selected?: Actor;
  private speech?: { memberId: string; text: string };
  private speechUntil = 0;
  private seenCleanroomTasks = new Set<string>();
  private cleanroomJobs: { task: Assignment; table?: string; dwell: number }[] = [];
  private leavingCleanroom = false;
  private passageLabel?: MapLabel;
  private passageActor?: Actor;
  private passageZone?: string;

  private airlockCard: HTMLElement;
  private sqlCard: HTMLElement;

  private props = new Map<string, PropAnimation>();
  private pin: THREE.Vector3;
  private activeRun?: string;
  private lot?: Lot;
  private pins: string[] = [];
  private flights = new Map<string, FlyingCard>();
  private previous = performance.now();
  private sampleStart = 0;
  private sampleFrames = 0;
  private readonly nativeRatio = Math.min(devicePixelRatio, 1.6);
  private compact = false;
  private debug?: LayoutDebug;

  constructor(private viewport: HTMLElement, private manifest: Manifest) {
    this.renderer.setPixelRatio(this.nativeRatio);
    // Only the airlock glazing samples the refracted background.
    this.renderer.transmissionResolutionScale = 0.25;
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

    this.paths = new OfficePaths(manifest.office.navigation);
    this.entrance = new THREE.Vector3(...this.paths.nodes['airlock-entry']);
    this.buildFloor();
    this.interior = buildOfficeInterior(this.scene, manifest);
    viewport.addEventListener('camerachange', (event) => {
      if (!(event as CustomEvent).detail.follow) this.selected = undefined;
    });
    this.team = memberRouter(manifest);
    for (const member of this.team.members) this.addActor(member);
    for (const [id, spec] of Object.entries(manifest.office.zones)) {
      if (!spec.prop) continue;
      const surface = this.surface(spec.label, at(this.scene, spec.position), 1.35);
      this.office.set(id, surface);
      this.addProp(id, surface, spec.prop, 0);
    }
    const evidence = this.office.get('board')?.group ?? this.actors.get(this.team.leader.id)!.asset.object;
    this.pin = evidence.position.clone().add(new THREE.Vector3(0, 1.70, 0.26));
    for (const station of manifest.stations) {
      if (station.prop.type === 'queryTool') continue;
      const surface = this.surface(station.label, at(this.scene, stationPosition(manifest, station)),
        station.prop.type === 'structureTable' ? 1.59 : 1.35);
      this.office.set(station.id, surface);
      this.addProp(station.id, surface, station.prop, station.yaw ?? 0);
    }
    const terminal = manifest.stations.find(station => station.prop.type === 'queryTool')!;
    this.fab = new DataFab(this.scene, manifest.cleanroom, this.labels, terminal);
    this.terminal = this.surface(terminal.label, at(this.scene, stationPosition(manifest, terminal)), 2.15);
    this.terminal.label.visible = false;
    this.airlock = new Airlock(this.scene, manifest.airlock);
    this.passage = new AnalystPassage(this.scene, manifest.characters.default, this.airlock, manifest.cleanroom.operator_path);
    this.passage.root.visible = false;
    this.airlockCard = article('airlock-feedback');
    this.labels.overlay(this.airlockCard, this.airlock.root.position.clone().add(new THREE.Vector3(0, 2.35, 1.05)));
    this.labels.add(manifest.airlock.label, this.airlock.root.position.clone().add(new THREE.Vector3(0, 0.24, 1.69)));
    this.sqlCard = article('sql-feedback');
    this.labels.overlay(this.sqlCard, this.terminal.group.position.clone().add(new THREE.Vector3(0, 3.10, 0)));
    if (import.meta.env.DEV && new URLSearchParams(location.search).get('debug') === 'layout') {
      this.debug = new LayoutDebug(viewport, manifest);
    }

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

  private addProp(id: string, surface: Surface, spec: PropSpec, yaw: number) {
    const model = at(surface.group, [0, 0, 0]);
    model.rotation.y = yaw;
    switch (spec.type) {
      case 'kiosk':
        consoleDesk(model, spec.params);
        break;
      case 'catalogShelf': {
        const update = catalogShelf(model);
        this.props.set(id, task => update(!!task, task?.event.artifact ?? undefined, 1));
        break;
      }
      case 'libraryShelf': {
        const update = libraryShelf(model);
        this.props.set(id, task => update(task ? Math.min(3, task.event.artifact?.items?.length ?? 1) : 0, 1));
        break;
      }
      case 'evidenceBoard': {
        const update = evidenceBoard(model);
        this.props.set(id, () => update(this.pins));
        break;
      }
      case 'structureTable': {
        const update = packageModel(model);
        let progress = 0;
        this.props.set(id, (task, dt, reduced) => {
          progress = THREE.MathUtils.lerp(progress, Number(!!task), reduced ? 1 : Math.min(1, dt * 5));
          update(progress, task?.event.artifact?.items ?? []);
        });
        break;
      }
      default:
        buildFurnitureProp(model, spec, surface.name);
        return;
    }
    configureProp(model, spec.params);
  }

  private buildFloor() {
    const floor = this.scene;
    box(floor, '#b3bfc1', [36.55, 0.44, 19.5], [-4.0, -0.40, 0.4]);
    box(floor, '#d9e6e9', [14.16, 0.20, 19.28], [7.08, -0.105, 0.4]);
    const edges: number[] = [];
    for (let x = 0; x <= 14; x += 2) edges.push(x, 0.004, -9.14, x, 0.004, 10);
    for (let z = -9; z <= 10; z += 2) edges.push(0, 0.004, z, 14.12, 0.004, z);
    floor.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position',
      new THREE.Float32BufferAttribute(edges, 3)), new THREE.LineBasicMaterial({ color: '#657278', transparent: true, opacity: 0.18 })));
    box(floor, '#c5d1d4', [14.05, 0.72, 0.20], [7.02, 0.35, -9.16]);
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
    section(this.manifest.cleanroom.label, 5.8, 8.30, 5.3);
  }

  private addActor(member: TeamMember) {
    const id = 'home-' + member.id;
    const walker = new Walker(this.paths, id);
    const home = new THREE.Vector3(...walker.position);
    const character = this.manifest.characters[member.character ?? 'default'] ?? this.manifest.characters.default;
    const asset = teamCharacter(character, member.color);
    asset.object.userData.mobilePart = true;
    asset.object.position.copy(home);
    asset.object.rotation.y = this.manifest.office.navigation.facing[id] ?? Math.PI;
    this.scene.add(asset.object);
    const ring = indicator(asset.object, member.color, 0.53, 0.50);
    const label = this.labels.add(member.label, asset.object.position, 1.98, 0.48);
    label.color = member.color;
    const feedback = article('member-feedback');
    feedback.style.setProperty('--member', member.color);
    feedback.dataset.member = member.id;
    const overlay = this.labels.overlay(feedback, home.clone());
    this.actors.set(member.id, { member, deck: new THREE.Vector3(...member.desk), asset, label,
      walker, lastBusy: performance.now(), loungeDelay: this.actors.size * 950, ring, overlay });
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
    live: StepEvent | undefined, staleTables: Set<string>, verdict?: StepEvent) {
    const now = performance.now();
    const changed = lot?.runId !== this.activeRun;
    this.activeRun = lot?.runId;
    this.lot = lot;

    const newTask = changed && live?.run_id === lot?.runId && live?.status === 'started'
      ? tasks.find((task) => task.event.step_id === live.step_id || task.id === live.step_id) : undefined;
    const settled = Boolean(lot && !lot.active);
    this.queue.sync(tasks, now, changed || !live || settled, newTask?.id);
    if (changed || !live) {
      this.meeting.reset();
      this.seenCleanroomTasks.clear();
      this.cleanroomJobs.length = 0;
      this.leavingCleanroom = !!this.passageActor;
      this.fab.reset();
      for (const actor of this.actors.values()) actor.lastBusy = now;
    }
    const currentEvent = live?.run_id === lot?.runId ? live : undefined;
    this.meeting.observe(this.team.leader.id, tasks.filter(task => Object.hasOwn(this.paths.nodes, 'meeting-' + task.member.id)), currentEvent ??
      ((changed || !live) && lot?.active ? leaderStep : undefined));
    this.interior.setVerdict(verdict?.artifact?.title ?? (this.meeting.members.size ? '근거 검토 중' : ''));
    const finished = tasks.filter(isFinished);
    this.pins = [...finished].sort((a, b) => Date.parse(a.result.occurred_at) - Date.parse(b.result.occurred_at))
      .slice(-4).map((task) => task.status === 'failed' ? '#ed8c7d' : task.member.color);
    if (settled || this.meeting.members.size) {
      this.cleanroomJobs.length = 0;
      this.leavingCleanroom = !!this.passageActor;
      this.fab.reset();
    }
    this.fab.hold(staleTables);
    this.viewport.dataset.holds = [...staleTables].join(',');
    for (const task of settled || this.meeting.members.size ? [] : tasks.filter(requiresCleanroom)) {
      let job = this.cleanroomJobs.find((entry) => entry.task.id === task.id);
      if (task.status === 'cancelled') {
        this.seenCleanroomTasks.add(task.id);
        if (job) {
          const index = this.cleanroomJobs.indexOf(job);
          this.cleanroomJobs.splice(index, 1);
          if (index === 0 && this.passageActor) {
            this.leavingCleanroom = true;
            this.fab.reset();
          }
        }
        continue;
      }
      if (!job && !this.seenCleanroomTasks.has(task.id)) {
        this.seenCleanroomTasks.add(task.id);
        if ((changed || !live) && isFinished(task)) continue;
        job = { task, dwell: 0 };
        this.cleanroomJobs.push(job);
      }
      if (job) {
        job.task = task;
        job.table = tableFor(task.event.artifact ?? task.result.artifact, this.fab.tableNames) ?? job.table;
      }
    }
  }

  focusMember(memberId: string) {
    const actor = this.actors.get(memberId);
    if (!actor) return;
    this.selected = actor;
    this.speechUntil = performance.now() + 7000;
    this.view.setFollow(true);
  }

  setChatSpeech(messages: ReadonlyArray<{ memberId: string; text: string }>) {
    const latest = messages.at(-1);
    if (latest?.memberId !== this.speech?.memberId || latest?.text !== this.speech?.text || this.selected) {
      this.speechUntil = performance.now() + 6000;
    }
    this.speech = latest;
  }

  private advance(actor: Actor, destination: string, dt: number, reduced: boolean, pose: string) {
    const before = actor.asset.object.position;
    const relaxing = destination.startsWith('lounge-');
    actor.walker.advance(destination, dt * (relaxing ? 2.8 : 6.2), reduced);
    const next = new THREE.Vector3(...actor.walker.position);
    const arrived = actor.walker.at(destination);
    if (!arrived) this.face(actor, next);
    before.copy(next);
    if (arrived) actor.asset.object.rotation.y = this.manifest.office.navigation.facing[destination] ?? Math.PI;
    actor.asset.setState(arrived ? pose : 'walk');
    actor.asset.tick(reduced ? 0 : dt);
    actor.label.lift = arrived && pose === 'seated' ? 1.63 : 1.98;
  }

  private face(actor: Actor, next: THREE.Vector3) {
    const from = actor.asset.object.position;
    if (from.distanceToSquared(next) > 1e-8) {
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
    this.passageZone = undefined;
  }

  private movePassage(time: number, dt: number, reduced: boolean) {
    const job = this.cleanroomJobs[0];
    if (!this.passageActor && job) {
      const current = this.actors.get(job.task.member.id);
      if (current?.walker.at('airlock-entry')) {
        this.passageActor = current;
        this.passageZone = job.task.zone;
        this.passage.root.visible = true;
        current.asset.object.visible = current.label.visible = false;
        const station = job.task.station;
        const spot = Array.isArray(station?.spot) ? station.spot : undefined;
        const facing = station?.prop.type === 'queryTool' ? station.yaw : station?.yaw ?? 0;
        this.passage.place(current.asset.object.position, reduced, current.member.color, spot, facing);
        this.passageLabel = this.labels.add(current.member.label, this.passage.root.position, 1.99, 0.48);
        this.passageLabel.color = current.member.color;
      }
    }
    const actor = this.passageActor;
    if (actor && job && (actor.member.id !== job.task.member.id || this.passageZone !== job.task.zone)) this.leavingCleanroom = true;
    const active = Boolean(job && actor && !this.leavingCleanroom);
    if (actor) {
      const focus = this.lot;
      const keepInside = active || (!job && !this.leavingCleanroom && focus?.active === true &&
        this.manifest.stations.some(station => station.id === focus.zone && station.requires_cleanroom));
      this.passage.update(this.entrance, keepInside, !!job && isFinished(job.task), time, dt, reduced, active);
      if (!keepInside && this.passage.phase === 'office') {
        actor.asset.object.position.copy(this.passage.root.position);
        this.releasePassage();
        this.leavingCleanroom = false;
      }
    } else this.airlock.update('office', 0, time, reduced);
    const inside = active && this.passage.phase === 'data';
    const querying = inside && job.task.station?.prop.type === 'queryTool';
    const pace = this.cleanroomJobs.length > 1 && job && isFinished(job.task) ? 2.2 : 1;
    const transport = this.fab.update(querying, job?.table, job?.task.event, dt * pace, reduced);
    if (inside && !transport.moving && job && isFinished(job.task)) {
      job.dwell += dt * pace;
      if (job.dwell >= (reduced ? 0.18 : 0.85)) {
        this.cleanroomJobs.shift();
        this.fab.reset();
        const next = this.cleanroomJobs[0];
        this.leavingCleanroom = Boolean(next && (next.task.member.id !== actor?.member.id || next.task.zone !== job.task.zone));
      }
    }
    const ds = this.viewport.dataset;
    ds.operator = actor?.member.id ?? '';
    ds.carrier = transport.table;
    ds.oht = transport.moving ? 'carrying' : querying ? 'docked' : 'idle';
    ds.ohtLocation = transport.inAisle ? 'aisle' : '';
    ds.signal = transport.state === '알람' ? 'alarm' : transport.state === '가동' ? 'run' : 'wait';
    this.terminal.ring.visible = querying;
    this.showSqlCard(querying ? job.task.event : undefined, transport.table, transport.moving);
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.viewport;
    if (!width || !height) return;
    this.view.resize(width, height, floorBounds);
    this.renderer.setSize(width, height, false);
    this.compact = width < 620;
    this.labels.resize(width, height, this.nativeRatio, this.compact);
    this.debug?.resize(width, height, this.nativeRatio);
  }

  // Keep UI text at display resolution. Lower only the WebGL drawing buffer
  // during sustained slow rendering, with hysteresis to avoid quality flicker.
  private tuneResolution(time: number) {
    if (!this.sampleFrames) this.sampleStart = time;
    if (++this.sampleFrames < 30) return;
    const mean = (time - this.sampleStart) / (this.sampleFrames - 1);
    this.sampleFrames = 0;
    const current = this.renderer.getPixelRatio();
    const next = mean > 42 ? Math.max(0.76, current - 0.2) :
      mean < 19 ? Math.min(this.nativeRatio, current + 0.1) : current;
    if (Math.abs(next - current) > 0.005) this.renderer.setPixelRatio(next);
  }

  private animate(time: number) {
    const dt = Math.min(0.5, Math.max(0, (time - this.previous) / 1000));
    this.previous = time;
    this.tuneResolution(time);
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

    const loungers: string[] = [];
    let workingMembers = 0;
    let gathered = this.meeting.members.size > 0;
    for (const actor of this.actors.values()) {
      const id = actor.member.id;
      const frame = frames.find((item) => item.task.member.id === id);
      const reviewing = this.meeting.members.has(id) && Object.hasOwn(this.paths.nodes, 'meeting-' + id);
      const goingInside = this.cleanroomJobs[0]?.task.member.id === id;
      const atFab = actor === this.passageActor;
      const busy = !!frame || goingInside || atFab || reviewing || (actor === leader && this.lot?.active);
      if (busy) actor.lastBusy = time;
      const workNode = frame?.phase === 'work' ? frame.task.station?.spot ?? 'zone-' + frame.task.zone : '';
      const atOfficeStation = typeof workNode === 'string' && Object.hasOwn(this.paths.nodes, workNode);
      const relax = !busy && !reduced && Object.hasOwn(this.paths.nodes, 'lounge-' + id) &&
        time - actor.lastBusy > (this.lot ? 17000 : 3000) + actor.loungeDelay;
      const destination = reviewing ? 'meeting-' + id : goingInside ? 'airlock-entry' :
        atOfficeStation ? workNode : relax ? 'lounge-' + id : 'home-' + id;
      const pose = reviewing ? 'seated' : relax ? 'idle' : atOfficeStation && !destination.startsWith('home-') ? 'work' : 'seated';
      if (!atFab) this.advance(actor, destination, dt, reduced, pose);
      const arrived = !atFab && actor.walker.at(destination);
      if (reviewing && !arrived) gathered = false;
      if (relax && arrived) loungers.push(id);
      if (atFab ? phase === 'data' : atOfficeStation && arrived) workingMembers++;
      actor.ring.visible = this.selected === actor || !!frame && !reviewing;
      const speaking = this.speech?.memberId === id && time < this.speechUntil;
      actor.label.visible = !atFab && !speaking && (this.selected === actor || !reviewing && this.view.zoom > 1.25 ||
        ((!this.compact || !!frame) && !reviewing && !relax && (actor === leader || !!frame)));
      actor.overlay.element.hidden = !speaking;
      if (speaking) {
        actor.overlay.offsetX = reviewing && !this.compact ? 145 : 0;
        actor.overlay.anchor.copy(atFab ? this.passage.root.position : actor.asset.object.position).addScaledVector(up, 2.1);
        card(actor.overlay.element, actor.member.label, brief(this.speech!.text, this.compact ? 29 : 46));
      }
    }
    this.viewport.dataset.working = String(workingMembers);
    this.viewport.dataset.meeting = gathered ? 'gathered' : this.meeting.members.size ? 'gathering' : '';
    this.viewport.dataset.lounge = loungers.join(',');
    this.meeting.tick(time, gathered);

    for (const frame of dispatch) {
      const { task, elapsed, compressed } = frame;
      if (task.member.id === leader.member.id || reduced) continue;
      const desk = this.actors.get(task.member.id)?.deck;
      if (desk) this.fly(task.member.id, command, desk.clone().addScaledVector(up, 1.4),
        elapsed / (compressed ? 240 : ASSIGN_MS), task.member.color);
    }
    for (const frame of reporting) {
      const { task, elapsed, compressed } = frame;
      const actor = this.actors.get(task.member.id);
      const duration = compressed ? 400 : 960;
      if (!actor || reduced || elapsed > duration || this.meeting.members.size) continue;
      const origin = task.station?.requires_cleanroom ? new THREE.Vector3(...stationPosition(this.manifest, task.station)) :
        actor.asset.object.position;
      this.fly(task.member.id, origin.clone().addScaledVector(up, 1.53), this.pin,
        elapsed / duration, task.status === 'failed' ? '#f39183' : task.member.color);
    }

    const byZone = new Map(work.map(({ task }) => [task.zone, task]));
    const recentReport = new Map(reporting.map(({ task }) => [task.zone, task]));
    for (const [id, surface] of this.office) {
      const task = byZone.get(id) ?? recentReport.get(id);
      surface.label.visible = !!task || (id !== this.manifest.default_station && !this.meeting.members.size && this.view.zoom > 1.35);
      surface.ring.visible = Boolean(task);
      surface.ring.material.color.set(task?.status === 'failed' ? errorColor : task?.member.color ?? processColor);
    }
    for (const [id, update] of this.props) update(byZone.get(id) ?? recentReport.get(id), dt, reduced);
    const tracked = this.selected;
    const focus = tracked ? (tracked === this.passageActor ? this.passage.root.position : tracked.asset.object.position)
      : this.passageActor ? this.passage.root.position :
      this.actors.get((dispatch.at(-1) ?? work.at(-1) ?? reporting.at(-1))?.task.member.id ?? '')?.asset.object.position;
    this.view.update(dt, focus ?? (this.lot?.active ? leader.asset.object.position : undefined));
    this.renderer.render(this.scene, this.camera);
    this.labels.draw(this.camera);
    this.debug?.draw(this.camera);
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
