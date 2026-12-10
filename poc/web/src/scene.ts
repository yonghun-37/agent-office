import * as THREE from 'three';
import { ScenePreview, type PlacementPreview } from './editor/scene-preview';
import { officeSurface, resolveSceneTask } from './editor/scene-activities';
import type { PlaceActivity } from './editor/activities';
import type { PlacedItem } from './editor/model';
import { ambientPlaces, ambientSchedule } from './ambient';
import { Airlock } from './airlock';
import { phaseLabel } from './analyst-passage';
import { FabTours } from './fab-tours';
import { FabInstruments } from './fab-instruments';
import { MapLabels } from './labels';
import { FloorLighting } from './floor-lighting';
import { LightingControl } from './lighting-control';
import type { DisplaySettings } from './display-settings';
import type { MapLabel } from './labels';
import { box, teamCharacter } from './models';
import type { TeamCharacter } from './models';
import { meetingSeats } from './meeting-seats';
import { Seat, Stride, workClip, reactionClip, meetingClip, workstationPose } from './character-motion';
import { at, catalogShelf, configureProp, consoleDesk, evidenceBoard, indicator, libraryShelf, packageModel } from './office-props';
import { Meeting, OfficePaths, Walker } from './office-motion';
import { buildFurnitureProp, buildOfficeInterior } from './office-interior';
import { FloorCamera } from './camera';
import { updateCutaways, type CutawayWall } from './wall-cutaway';
import { DataFab } from './fab';
import { QUERY_RAIL_HEIGHT, railObstacles } from './fab-rails';
import { buildFabFloor } from './fab-floor';
import { ASSIGN_MS, AssignmentQueue, isDelegation, isFinished, memberRouter, requiresCleanroom } from './team';
import type { Assignment } from './team';
import type { TeamCard } from './team-card';
import type { Lot, Manifest, StepEvent, TeamMember } from './types';
import { hasStationSeat, isInstrumentType } from './props/catalog';
import { OfficeFurnitureModels } from './props/furniture-models';
import type { PropSpec } from './props/catalog';
import { stationPosition } from './manifest';
import { LayoutDebug } from './layout-debug';
import { officeFloor, originalFabFloor, type Bounds } from './office-layout';

const motion = matchMedia('(prefers-reduced-motion: reduce)');
const processColor = '#2F9E5F';
const errorColor = '#D2392B';
const number = new Intl.NumberFormat('ko-KR');
// The fab's overhead rail is taller than the office partitions and meeting screen.
function roomBox([west, north, east, south]: Bounds, height: number) {
  return new THREE.Box3(new THREE.Vector3(west, -.64, north), new THREE.Vector3(east, height, south));
}

type Surface = { activityOnly?: boolean; group: THREE.Group; label: MapLabel; name: string; ring: ReturnType<typeof indicator> };
type PropAnimation = (task: Assignment | undefined, dt: number, reduced: boolean) => void;
type Actor = {
  member: TeamMember;
  renderedLook?: TeamMember['avatar'];
  deck: THREE.Vector3;
  asset: TeamCharacter;
  stride: Stride;
  seat: Seat;
  slot: number;
  talkUntil?: number;
  location?: string;
  reaction?: { clip: string; until: number };
  label: MapLabel;
  walker: Walker;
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
  node.textContent = tag === 'small' ? value : value.replace(/\s+·\s+/g, ', ');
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
  private floorBounds: THREE.Box3[] = [];
  private walls: CutawayWall[] = [];
  private plates: THREE.Object3D[] = [];
  private cameraDirection = new THREE.Vector3();
  private people: THREE.Vector3[] = [];
  private architecture = new THREE.Scene();
  private preview: ScenePreview;
  private lighting = new FloorLighting(this.scene);
  private lightControl: LightingControl;
  private nightMix = 0;
  private activities: readonly PlaceActivity[] = [];
  private sourceTasks: Assignment[] = [];
  private liveAssignments: Assignment[] = [];
  private otherRunTasks: Assignment[] = [];
  private otherRunPlaces: Assignment[] = [];
  private readonly replay = new URLSearchParams(location.search).has('replay');
  private ambientStart?: number;
  private places = ambientPlaces([]);
  private staleTables = new Set<string>();
  private camera = new THREE.OrthographicCamera();
  private renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  private furnitureModels = new OfficeFurnitureModels(() => { this.renderer.shadowMap.needsUpdate = true; });
  private labels: MapLabels;
  private office = new Map<string, Surface>();
  readonly view: FloorCamera;
  private fab!: DataFab;
  private airlock!: Airlock;
  private tours: FabTours;
  private instruments!: FabInstruments;
  private delivery?: string;
  private terminal!: Surface;
  private actors = new Map<string, Actor>();
  private queue = new AssignmentQueue();
  private paths!: OfficePaths;
  private verdict?: string;
  private gatheredAt?: number;
  private worked = new Map<string, number>();
  private interior!: ReturnType<typeof buildOfficeInterior>;
  private meeting = new Meeting();
  private selected?: Actor;
  private speech?: { memberId: string; text: string };
  private speechUntil = 0;
  private selectedSpeech?: { memberId: string; text: string; until: number };
  private airlockCard!: HTMLElement;
  private sqlCard!: HTMLElement;

  private props = new Map<string, PropAnimation>();
  private pin!: THREE.Vector3;
  private catchingUp = false;
  private pacedMeeting = false;
  private activeRun?: string;
  private lot?: Lot;
  private pins: string[] = [];
  private flights = new Map<string, FlyingCard>();
  private previous = performance.now();
  private sampleStart = 0;
  private sampleFrames = 0;
  private readonly nativeRatio = Math.min(devicePixelRatio, 1.6);
  private compact = false;
  private mapVisible = true;
  private debug?: LayoutDebug;

  constructor(private viewport: HTMLElement, private manifest: Manifest,
    private team: ReturnType<typeof memberRouter>, private teamCard: TeamCard, private items: readonly PlacedItem[] = []) {
    this.preview = new ScenePreview(async type => {
      const { previewModel } = await import('./editor/thumbnails');
      return previewModel(type, this.manifest);
    });
    this.renderer.setPixelRatio(this.nativeRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    viewport.append(this.renderer.domElement);
    this.labels = new MapLabels(viewport);
    this.view = new FloorCamera(this.camera, viewport);
    this.lightControl = new LightingControl(viewport);
    const sun = this.lighting.sun;
    this.scene.add(this.preview.root);
    // The architecture is fixed. Render its shadows once and keep live people and carriers independent.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    sun.castShadow = true;
    this.assignMeetingSeats(manifest,team);
    viewport.addEventListener('camerachange', (event) => {
      if (!(event as CustomEvent).detail.follow) this.selected = undefined;
    });
    for (const member of this.team.members) {
      if (this.team.isRegular(member)) this.addActor(member);
    }
    this.buildLayout();
    this.tours = new FabTours(manifest, this.paths, this.airlock);
    if (new URLSearchParams(location.search).get('debug') === 'layout') {
      this.debug = new LayoutDebug(viewport, manifest);
    }

    new ResizeObserver(() => this.resize()).observe(viewport);
    this.resize();
    this.renderer.setAnimationLoop((time) => this.animate(time));
  }

  private buildLayout() {
    const manifest = this.manifest;
    const rooms = document.getElementById('map-rooms');
    if (rooms) rooms.textContent = '방 이름 · '+Object.values(manifest.office.layout.rooms).map(room=>room.label).join(', ');
    this.places = ambientPlaces(this.items.filter(item => Object.hasOwn(this.paths.nodes, item.spot)));
    const sun = this.lighting.sun;
    this.scene.add(this.architecture);
    this.floorBounds = [roomBox(manifest.office.bounds ?? officeFloor, 3.58), roomBox(manifest.cleanroom.bounds ?? originalFabFloor, QUERY_RAIL_HEIGHT + .7)];
    const extent = this.floorBounds[0].clone().union(this.floorBounds[1]);
    extent.getCenter(sun.target.position);
    const lightDistance = extent.getSize(new THREE.Vector3()).length() + 4;
    sun.position.set(-22, 37, 19).setLength(lightDistance).add(sun.target.position);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
    sun.shadow.updateMatrices(sun);
    const shadowBounds = new THREE.Box3();
    for (const room of this.floorBounds) shadowBounds.union(room.clone().applyMatrix4(sun.shadow.camera.matrixWorldInverse));
    const { min, max } = shadowBounds.expandByScalar(1);
    Object.assign(sun.shadow.camera, { left: min.x, right: max.x, top: max.y, bottom: min.y,
      near: Math.max(.1, -max.z), far: -min.z });
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.normalBias = 0.03;
    sun.shadow.bias = -0.0004;
    sun.shadow.camera.updateProjectionMatrix();

    const fabFloor = buildFabFloor(this.architecture, manifest);
    this.interior = buildOfficeInterior(this.architecture, manifest, this.furnitureModels, this.team.members.filter(this.team.isRegular).map(m=>m.id));
    this.walls = [...fabFloor.walls, ...this.interior.walls];
    this.plates = [...fabFloor.plates, ...this.interior.plates];
    this.refreshDeskNames();
    for (const [id, spec] of Object.entries(manifest.office.zones)) {
      if (!spec.prop) continue;
      const surface = this.surface(spec.label, at(this.architecture, spec.position), 1.35);
      surface.label.editKey = 'item:resource-'+id;
      this.office.set(id, surface);
      this.addProp(id, surface, spec.prop, spec.yaw ?? 0);
    }
    const evidence = this.office.get('board')?.group ?? this.actors.get(this.team.leader.id)!.asset.object;
    this.pin = evidence.position.clone().add(new THREE.Vector3(0, 1.70, 0.26));
    const standaloneInstruments = [];
    for (const station of manifest.stations) {
      if (station.prop.type === 'queryTool' || station.requires_cleanroom &&
          manifest.cleanroom.instruments?.some(item => item.spot === station.spot)) continue;
      if (station.requires_cleanroom && isInstrumentType(station.prop.type)) {
        standaloneInstruments.push({ ...station, position: stationPosition(manifest, station) });
        continue;
      }
      const surface = this.surface(station.label, at(this.architecture, stationPosition(manifest, station)),
        station.prop.type === 'structureTable' ? 1.59 : 1.35);
      const placed = this.items.find(item=>item.spot === station.spot);
      surface.label.editKey = placed ? 'item:'+placed.id : 'station:'+station.id;
      this.office.set(station.id, surface);
      this.addProp(station.id, surface, station.prop, station.yaw ?? 0);
    }
    for (const item of this.items) {
      if (item.zone !== 'office') continue;
      const key = officeSurface(manifest, item);
      if (this.office.has(key)) continue;
      const surface = this.surface(item.label, at(this.architecture, [item.x, 0, item.z]), 1.35);
      surface.activityOnly = true;
      this.office.set(key, surface);
    }
    const terminal = manifest.stations.find(station => station.prop.type === 'queryTool')!;
    this.fab = new DataFab(this.architecture, manifest.cleanroom, this.labels, terminal, railObstacles(manifest));
    this.terminal = this.surface(terminal.label, at(this.architecture, stationPosition(manifest, terminal)), 2.15);
    this.terminal.label.visible = false;
    this.airlock = new Airlock(this.architecture, manifest.airlock);
    this.instruments = new FabInstruments(this.architecture,
      [...(manifest.cleanroom.instruments ?? []), ...standaloneInstruments], this.labels, manifest.cleanroom.equipment);
    void this.instruments.ready.then(() => { this.renderer.shadowMap.needsUpdate = true; })
      .catch(error => console.warn('팹 설비 GLB 로드 실패', error));
    this.airlockCard = article('airlock-feedback');
    this.labels.overlay(this.airlockCard, this.airlock.root.position.clone().add(new THREE.Vector3(0, 3.6, -.6)), { above: true, offsetX: 90 });
    this.labels.add(manifest.airlock.label, this.airlock.root.position.clone().add(new THREE.Vector3(0, 0.24, 1.69)));
    this.sqlCard = article('sql-feedback');
    this.labels.overlay(this.sqlCard, this.terminal.group.position.clone().add(new THREE.Vector3(0, 3.10, 0)));
    this.architecture.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !(node.material instanceof THREE.MeshStandardMaterial)) return;
      let parent: THREE.Object3D | null = node;
      while (parent && !parent.userData.mobilePart) parent = parent.parent;
      if (!parent) {
        node.castShadow = !node.material.transparent;
        node.receiveShadow = true;
      }
    });
    this.lighting.bind(this.architecture, this.floorBounds);
    this.renderer.shadowMap.needsUpdate = true;
  }

  private assignMeetingSeats(manifest:Manifest, team:ReturnType<typeof memberRouter>) {
    const ids = team.members.filter(team.isRegular).map(member=>member.id);
    const navigation = meetingSeats(manifest,ids);
    this.manifest = {...manifest,office:{...manifest.office,navigation}};
    this.paths = new OfficePaths(navigation);
  }

  setDisplay(settings?: DisplaySettings) {
    this.lightControl.configure(settings);
  }

  get currentManifest() { return this.manifest; }

  applyLayout(manifest: Manifest, items: readonly PlacedItem[], team = this.team, tasks = this.sourceTasks) {
    this.sourceTasks = tasks;
    this.tours.cancelAmbient();
    const actors = [...this.actors.values()];
    this.instruments.retire();
    this.labels.retain(new Set(actors.map(actor => actor.label)), new Set(actors.map(actor => actor.overlay)));
    this.architecture.removeFromParent();
    this.disposeLayout();
    this.architecture = new THREE.Scene();
    this.furnitureModels = new OfficeFurnitureModels(() => { this.renderer.shadowMap.needsUpdate = true; });
    this.office.clear();
    this.props.clear();
    this.manifest = manifest;
    this.items = items;
    this.assignMeetingSeats(manifest,team);
    const membershipChanged = team.members.some(member =>
      team.isRegular(member) && !this.actors.has(member.id)) ||
      actors.some(actor => this.team.isRegular(actor.member) && !team.isRegular(actor.member)) ||
      [...team.cards].some(([id, agent]) => agent.name !== this.team.cards.get(id)?.name);
    if (membershipChanged) this.replaceTeam(team,true);
    else this.team = team;
    for (const actor of this.actors.values()) {
      actor.member = team.memberById(actor.member.id) ?? actor.member;
      actor.walker.rebind(this.paths, actor.member.home ?? 'home-' + actor.member.id);
      if (!this.tours.visits.has(actor.member.id)) actor.asset.object.position.set(...actor.walker.position);
      actor.deck.set(...actor.member.desk);
    }
    const transport = this.fab.transport();
    this.buildLayout();
    this.fab.restore(transport);
    this.fab.hold(this.staleTables);
    this.interior.setVerdict(this.verdict ?? (this.meeting.members.size ? '근거 검토 중' : ''));
    this.tours.configure(manifest, this.paths, this.airlock);
    this.refreshAssignments(true);
    this.debug?.setManifest(manifest);
    this.resize();
  }

  private disposeLayout() {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    this.architecture.traverse(node => {
      if (!(node instanceof THREE.Mesh || node instanceof THREE.LineSegments)) return;
      geometries.add(node.geometry);
      for (const material of [node.material].flat()) {
        materials.add(material);
        if ('map' in material && material.map instanceof THREE.CanvasTexture) textures.add(material.map);
        if (material instanceof THREE.MeshStandardMaterial && material.emissiveMap instanceof THREE.CanvasTexture)
          textures.add(material.emissiveMap);
      }
      if (node instanceof THREE.InstancedMesh) node.dispose();
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    for (const texture of textures) texture.dispose();
  }

  setActivities(activities: readonly PlaceActivity[]) {
    this.activities = activities;
    this.refreshAssignments();
  }

  reserveOtherRuns(tasks: Assignment[]) {
    this.otherRunTasks = tasks;
    this.otherRunPlaces = this.boundTasks(tasks);
  }

  private boundTasks(tasks = this.sourceTasks) {
    return tasks.map(task => resolveSceneTask(task, this.manifest, this.items, this.activities,
      this.team.activityFor(task.event)?.id));
  }

  private refreshAssignments(geometryChanged = false) {
    this.otherRunPlaces = this.boundTasks(this.otherRunTasks);
    const tasks = this.boundTasks();
    this.liveAssignments = tasks.filter(task => !isFinished(task));
    this.queue.sync(tasks, performance.now(), false);
    this.tours.rebind(tasks, this.actors, geometryChanged);
  }

  setEditing(editing: boolean) {
    this.view.editing = editing;
    if (editing) this.view.setFollow(false);
    else this.preview.show(null);
  }

  previewItem(value: PlacementPreview | null) { this.preview.show(value); }

  worldPoint(clientX: number, clientY: number) {
    return this.preview.worldPoint(this.camera, this.renderer.domElement.getBoundingClientRect(), clientX, clientY);
  }

  labelScreenPoint(key: string) {
    return this.labels.editableCenter(key);
  }

  labelKeyAt(clientX: number, clientY: number) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    const key = this.labels.editableAt(x, y);
    if (key?.startsWith('instrument:')) {
      const item = this.items.find(i => i.instrumentId === key.slice(11));
      return item ? 'item:'+item.id : undefined;
    }
    if (key) return key;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(2*x/rect.width-1,1-2*y/rect.height),this.camera);
    const plates = this.plates.filter(plate=>plate.userData.editKey);
    const hit = ray.intersectObjects(plates,true)[0];
    return hit?.object.parent?.userData.editKey as string | undefined;
  }

  surfacePoint(clientX: number, clientY: number) {
    return this.preview.surfacePoint(this.camera, this.renderer.domElement.getBoundingClientRect(), clientX, clientY, this.architecture);
  }

  screenPoint(x: number, z: number, height = 0) {
    return this.preview.screenPoint(this.camera, this.renderer.domElement.getBoundingClientRect(), x, z, height);
  }

  /** Recompute ceiling rails after editing placements and their navigation footprints. */
  rebuildOhtNetwork(manifest = this.manifest) {
    const terminal = manifest.stations.find(station => station.prop.type === 'queryTool')!;
    this.fab.rebuildOhtNetwork(manifest.cleanroom, terminal, railObstacles(manifest));
    this.renderer.shadowMap.needsUpdate = true;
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
        buildFurnitureProp(model, spec, surface.name, this.furnitureModels);
        return;
    }
    configureProp(model, spec.params);
  }

  private refreshDeskNames() {
    const names = new Map<string, string>();
    for (const member of this.team.members) {
      if (member.deskId) names.set(member.deskId, member.displayName ?? this.team.cards.get(member.id)?.name ?? member.badge);
    }
    this.interior.setDeskNames(names);
  }

  updateAvatars(team: ReturnType<typeof memberRouter>) {
    // Dropping a custom look may restore an independently authored legacy suit.
    const changes = [...this.actors.values()].flatMap(actor => {
      const member = team.memberById(actor.member.id);
      return member && JSON.stringify(member.avatar) !== JSON.stringify(actor.member.avatar) ? [{actor, member}] : [];
    });
    if (changes.some(({actor, member}) => !member.avatar && !actor.asset.usesPresetByDefault)) return false;
    this.team = team;
    for (const {actor, member} of changes) {
      actor.member = member;
      const update = member.avatar ? actor.asset.setAvatar(member.avatar) : actor.asset.resetAvatar(member);
      void update.catch(error => console.warn('캐릭터 파츠 로드 실패', member.id, error));
    }
    return true;
  }

  replaceTeam(team: ReturnType<typeof memberRouter>, rebuilding = false) {
    const memberIds = (t:typeof team)=>t.members.filter(t.isRegular).map(m=>m.id).join(',');
    if (!rebuilding && memberIds(team)!==memberIds(this.team)) {
      this.applyLayout(this.manifest,this.items,team);
      return;
    }
    this.team = team;
    this.refreshDeskNames();
    this.selected = undefined;
    this.tours.reset();
    for (const actor of this.actors.values()) {
      this.scene.remove(actor.asset.object);
      actor.asset.dispose();
      this.labels.remove(actor.label);
      this.labels.removeOverlay(actor.overlay);
      actor.ring.geometry.dispose();
      actor.ring.material.dispose();
    }
    this.actors.clear();
    for (const member of team.members) {
      if (team.isRegular(member)) this.addActor(member);
    }
  }

  private addActor(member: TeamMember) {
    if (this.team.hasStudioRoster && !this.team.isRegular(member)) return;
    const id = this.team.isRegular(member) ? member.home ?? 'home-' + member.id : 'entry-junction';
    const walker = new Walker(this.paths, id);
    const home = new THREE.Vector3(...walker.position);
    const asset = teamCharacter(this.manifest.characters, member);
    asset.object.userData.mobilePart = true;
    asset.object.position.copy(home);
    asset.object.rotation.y = this.manifest.office.navigation.facing[id] ?? Math.PI;
    this.scene.add(asset.object);
    const ring = indicator(asset.object, member.color, 0.53, 0.50);
    const label = this.labels.add(member.label, home.clone(), 0, .58);
    const button = this.teamCard.memberButton(member);
    if (button) this.labels.attachButton(label, button);
    label.feet = asset.object.position;
    label.color = member.color;
    const feedback = article('member-feedback');
    feedback.style.setProperty('--member', member.color);
    feedback.dataset.member = member.id;
    feedback.dataset.role = member.character ?? member.id;
    const overlay = this.labels.overlay(feedback, home.clone());
    this.actors.set(member.id, { member, deck: new THREE.Vector3(...member.desk), asset, label,
      walker, stride: new Stride(), seat: new Seat(), slot: this.actors.size, ring, overlay });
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
    this.sourceTasks = tasks;
    this.staleTables = staleTables;
    tasks = this.boundTasks();
    this.liveAssignments = tasks.filter(task => !isFinished(task));
    const changed = lot?.runId !== this.activeRun;
    this.activeRun = lot?.runId;
    this.lot = lot;

    const newTask = changed && live?.run_id === lot?.runId && live?.status === 'started'
      ? tasks.find((task) => task.event.step_id === live.step_id || task.id === live.step_id) : undefined;
    const settled = Boolean(lot && !lot.active);
    const delegated = tasks.some(task => isDelegation(task.event));
    for (const task of tasks) {
      if (!this.actors.has(task.member.id)) this.addActor(task.member);
      if (task.delegator && !this.actors.has(task.delegator.id)) this.addActor(task.delegator);
    }

    if (changed || !live) {
      this.meeting.reset();
      this.gatheredAt = undefined;
      this.worked.clear();
      for (const id of this.tours.visits.keys()) {
        const actor = this.actors.get(id)!;
        actor.asset.object.position.set(...actor.walker.position);
        actor.asset.setSuit(false);
        actor.asset.setProp(null);
      }
      this.tours.reset();
      this.delivery = undefined;
      this.fab.reset();
      for (const actor of this.actors.values()) {
        actor.talkUntil = undefined;
        actor.reaction = undefined;
      }
    }
    const currentEvent = live?.run_id === lot?.runId ? live : undefined;
    if (!delegated) this.meeting.observe(this.team.leader.id, tasks.filter(task => Object.hasOwn(this.paths.nodes, 'meeting-' + task.member.id)), currentEvent ??
      ((changed || !live) && lot?.active ? leaderStep : undefined));
    const meeting = this.meeting.members.size > 0;
    this.pacedMeeting = meeting && !!live && (this.catchingUp || (!changed && this.pacedMeeting));
    this.queue.sync(tasks, now, changed || !live || (settled && !meeting && !delegated), newTask?.id);
    if (meeting) this.queue.keepCurrent();
    this.verdict = verdict?.artifact?.title;
    if (currentEvent?.step_type === 'speech' && currentEvent.speech && currentEvent.speech.kind !== 'thinking') {
      const speaker = this.team.resolve(currentEvent);
      if (!this.actors.has(speaker.id)) this.addActor(speaker);
      const actor = this.actors.get(speaker.id);
      if (actor) actor.talkUntil = now + 2400;
    }
    if (currentEvent) {
      const task = tasks.find(task => task.id === currentEvent.step_id);
      const clip = (currentEvent.status === 'failed' ? task?.motions?.error : undefined) ?? reactionClip(currentEvent, task?.title);
      if (clip) {
        const actor = this.actors.get(task?.member.id ?? this.team.leader.id);
        if (actor) actor.reaction = { clip, until: now + (clip === 'error_shock' ? 1650 : 2850) };
      }
    }
    this.interior.setVerdict(this.verdict ?? (this.meeting.members.size ? '근거 검토 중' : ''));
    const finished = tasks.filter(isFinished);
    this.pins = [...finished].sort((a, b) => Date.parse(a.result.occurred_at) - Date.parse(b.result.occurred_at))
      .slice(-4).map((task) => task.status === 'failed' ? '#ed8c7d' : task.member.color);
    this.fab.hold(staleTables);
    this.viewport.dataset.holds = [...staleTables].join(',');
    this.tours.sync(tasks, changed || !live, settled && lot?.status === 'cancelled', settled || meeting);
  }

  get presentMembers() { return Array.from(this.actors.values(), actor => actor.member); }

  setCatchingUp(active: boolean) {
    this.catchingUp = active;
  }

  focusMember(memberId: string, text?: string) {
    const actor = this.actors.get(memberId);
    if (!actor) return;
    this.selected = actor;
    this.selectedSpeech = text ? { memberId, text, until: performance.now() + 7000 } : undefined;
    this.view.setFollow(true);
  }

  setChatSpeech(latest?: { memberId: string; text: string }) {
    if (latest?.memberId !== this.speech?.memberId || latest?.text !== this.speech?.text) {
      this.speechUntil = performance.now() + 6000;
    }
    this.speech = latest;
  }

  private advance(actor: Actor, destination: string, dt: number, now: number, reduced: boolean,
    pose: string, seated: boolean, backlog: boolean, printouts: boolean, occupied: ReadonlySet<string>) {
    const atStart = actor.walker.at(destination);
    if (!atStart && actor.reaction) {
      actor.stride.reset();
      actor.asset.setState((actor.seat.seated ? 'seated:' : '') + actor.reaction.clip);
      actor.asset.setProp(null);
      actor.asset.tick(dt);
      return actor.reaction.clip;
    }
    const transition = actor.seat.pose(seated && (atStart || reduced), now / 1000, reduced);
    let clip = transition ?? pose;
    let playback = 1;
    if (!atStart && !transition) {
      const paced = this.catchingUp || this.pacedMeeting;
      const walking = backlog || paced ? 'walk_fast' : 'walk';
      playback = paced ? 4.8 : backlog ? 2.6 : destination.startsWith('lounge-') ? 1.35 : 2.2;
      const meters = actor.stride.step(walking, dt, playback, actor.asset.object.scale.x);
      actor.walker.advance(destination, meters, reduced, occupied);
      const next = new THREE.Vector3(...actor.walker.position);
      this.face(actor, next);
      actor.asset.object.position.copy(next);
      clip = walking;
    }
    if (actor.walker.at(destination)) {
      if (!atStart) clip = actor.seat.pose(seated, now / 1000, reduced) ?? pose;
      actor.location = destination;
      actor.asset.object.rotation.y = this.manifest.office.navigation.facing[destination] ?? Math.PI;
      actor.stride.reset();
      playback = 1;
    } else actor.location = undefined;
    actor.asset.setState(clip, playback);
    const prop = clip === 'coffee_drink' ? 'coffee-cup' : clip === 'seated:phone_call' ? 'phone' :
      clip === 'carry_box' && printouts ? 'printouts' :
      clip === 'seated:take_notes' || clip === 'take_notes' ? 'clipboard' :
      clip === 'standing:read_screen' ? 'tablet' :
      clip === 'read_screen' && destination !== (actor.member.home ?? 'home-' + actor.member.id) ? 'laptop' :
      (clip === 'think' || clip === 'present') ? 'tablet' : null;
    actor.asset.setProp(prop);
    actor.asset.tick(dt);
    return clip;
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

  private movePassage(time: number, dt: number, reduced: boolean) {
    this.tours.tick(this.actors, time, dt, reduced, this.catchingUp || this.pacedMeeting);
    const visits = [...this.tours.visits.values()];
    const working = visits.filter(v => v.passage.phase === 'data' && !v.leaving);
    for (const visit of working) {
      if (visit.worked && !this.worked.has(visit.job.task.id)) this.worked.set(visit.job.task.id, time);
    }
    const active = new Set(working.map(v => v.stop.id));
    const lit = this.instruments.update(dt, active, reduced, this.nightMix);
    // One physical hoist serves every operator in order, including concurrent
    // requests for the same table. Keep a delivered carrier docked until reuse.
    const eligible = visits.filter(v => !v.leaving && !phaseLabel[v.passage.phase]);
    const current = eligible.find(v => v.job.task.id === this.delivery);
    const delivery = current && !current.delivered ? current : eligible.find(v => !v.delivered) ?? current;
    if (this.delivery !== delivery?.job.task.id) this.fab.reset();
    this.delivery = delivery?.job.task.id;
    const sql = working.find(v => v.stop === v.main && v.stop.prop.type === 'queryTool');
    const consoleId = this.manifest.cleanroom.instruments?.find(item => item.prop.type === 'queryTool')?.id;
    const consoleActive = !!sql || !!consoleId && lit.has(consoleId);
    const transport = this.fab.update(!!delivery, delivery?.job.table, sql?.job.task.event,
      dt, reduced, consoleActive);
    if (delivery && !transport.moving) delivery.delivered = true;
    const door = visits.find(v => phaseLabel[v.passage.phase]);
    const focus = door ?? working[0] ?? visits[0];
    const ds = this.viewport.dataset;
    ds.operator = focus?.job.task.member.id ?? '';
    ds.instruments = working.map(v => v.job.task.member.id + ':' + v.stop.id).join(',');
    ds.tours = visits.map(v => [v.job.task.member.id, v.passage.phase, v.stop.id].join(':')).join(',');
    ds.carrier = transport.table;
    ds.oht = transport.moving ? 'carrying' : delivery ? 'docked' : 'idle';
    ds.ohtLocation = transport.inAisle ? 'aisle' : '';
    ds.signal = transport.state === '알람' ? 'alarm' : transport.state === '가동' ? 'run' : 'wait';
    this.terminal.ring.visible = consoleActive;
    this.showSqlCard(sql?.job.task.event, sql?.job.table ?? transport.table, transport.moving && sql === delivery);
    return focus;
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.viewport;
    this.mapVisible = width > 0 && height > 0;
    if (!this.mapVisible) return;
    this.view.resize(width, height, this.floorBounds);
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
    const night = this.lightControl.update(dt, reduced);
    if (night !== this.nightMix) {
      this.nightMix = night;
      this.lighting.setNightMix(night);
    }
    // Incoming replay events keep advancing while the viewer reads a selected speaker.
    const selectedSpeech = this.selected && this.selectedSpeech;
    const speech = selectedSpeech && time < selectedSpeech.until ? selectedSpeech :
      time < this.speechUntil ? this.speech : undefined;
    this.furnitureModels.update(dt, reduced, this.nightMix);
    for (const actor of this.actors.values()) {
      if (actor.reaction && time > actor.reaction.until) actor.reaction = undefined;
    }
    const frames = this.queue.frames(time, reduced, task => {
      if (task.status === 'cancelled') return true;
      if (requiresCleanroom(task)) return this.worked.has(task.id) || !this.tours.pending(task.id);
      const since = this.worked.get(task.id);
      const isStructure = (task.station?.chat_kind ?? task.event.tool_kind) === 'structure';
      return since !== undefined && time - since >= (isStructure ? 4000 : 2300);
    }, task => this.actors.get(task.member.id)?.location?.startsWith('report-') === true);
    const leader = this.actors.get(this.team.leader.id)!;
    const command = leader.deck.clone().addScaledVector(up, 1.53);
    const work = frames.filter((frame) => frame.phase === 'work');
    const dispatch = frames.filter((frame) => frame.phase === 'dispatch');
    const reporting = frames.filter((frame) => frame.phase === 'report');
    for (const flight of this.flights.values()) flight.root.visible = false;
    // Reserve accepted and queued real tasks before considering any ambient destinations.
    const busy = new Set(this.meeting.members);
    const occupied = new Set<string>();
    if (this.lot?.active) busy.add(leader.member.id);
    for (const task of [...this.liveAssignments, ...this.otherRunPlaces, ...frames.map(f => f.task)]) {
      busy.add(task.member.id);
      if (task.delegator) busy.add(task.delegator.id);
      if (task.caller) busy.add(task.caller.id);
      const spot = task.workSpot ?? task.station?.spot ?? 'zone-' + task.zone;
      if (typeof spot === 'string') occupied.add(spot);
    }
    for (const id of this.tours.visits.keys()) busy.add(id);
    if (this.tours.admission) busy.add(this.tours.admission);
    const members = [];
    for (const {member, talkUntil, reaction} of this.actors.values()) {
      const home = member.home ?? 'home-' + member.id;
      if (reaction || time < (talkUntil ?? 0)) busy.add(member.id);
      if (busy.has(member.id)) occupied.add(home);
      if ((!member.home || member.deskId) && this.tours.ambient?.member !== member.id) members.push({id: member.id, home});
    }
    this.ambientStart ??= time;
    const seconds = (this.replay ? time - this.ambientStart : Date.now()) / 1000;
    const ambient = ambientSchedule(seconds, members, this.places, busy, occupied, reduced);
    const tour = [...ambient].find(([, action]) => action.kind === 'fab');
    this.tours.tickAmbient(this.actors, tour && { member: tour[0], spot: tour[1].spot, ticket: tour[1].ticket! },
      busy, occupied, time, dt, reduced);
    this.interior.setOccupiedScreens(occupied);
    const fabFocus = this.movePassage(time, dt, reduced);
    const phase = fabFocus?.passage.phase ?? 'office';
    if (this.viewport.dataset.passage !== phase) this.viewport.dataset.passage = phase;
    this.airlockCard.hidden = !phaseLabel[phase];
    if (phaseLabel[phase]) card(this.airlockCard, this.manifest.airlock.label, phaseLabel[phase], undefined,
      phase === 'shower' || phase === 'gown' ? 'shower' : '');

    const loungers: string[] = [];
    let workingMembers = 0;
    let gathered = this.meeting.members.size > 0;
    for (const actor of this.actors.values()) {
      const id = actor.member.id;
      const frame = frames.find((item) => item.task.member.id === id);
      const invited = this.meeting.members.has(id) && Object.hasOwn(this.paths.nodes, 'meeting-' + id);
      // Preserve the last physical station visit even if a quick tool finishes en route.
      const finishingVisit = frame && frame.phase !== 'report' && frame.task.status === 'done' &&
        !requiresCleanroom(frame.task) && !reduced;
      const goingInside = this.tours.admission === id;
      const visit = this.tours.visits.get(id);
      const atFab = !!visit;
      const reviewing = invited && !finishingVisit && !goingInside && !atFab;
      const ambientVisit = this.tours.ambient?.member === id ? this.tours.ambient : undefined;
      const action = ambient.get(id);
      const homeNode = actor.member.home ?? 'home-' + id;
      const workNode = frame?.phase === 'work' ? frame.task.workSpot ?? frame.task.station?.spot ?? 'zone-' + frame.task.zone : '';
      const atOfficeStation = !frame?.task.station?.requires_cleanroom && typeof workNode === 'string' && Object.hasOwn(this.paths.nodes, workNode);
      const needsApproach = action?.kind === 'talk' || action?.kind === 'yield' && !action.seated;
      const ambientSpot = needsApproach ? this.paths.reportingSpot(action.spot) :
        action?.kind === 'fab' ? this.tours.ambientApproach(id, action.ticket!) ? 'airlock-entry' : homeNode : action?.spot;
      const recipient = frame?.phase === 'report' && !frame.task.caller ? frame.task.delegator : undefined;
      const reporters = recipient && reporting.filter(other => other.task.delegator?.id === recipient.id);
      const reportSpot = recipient && this.paths.reportingSpot(recipient.home ?? 'home-' + recipient.id,
        Math.max(0, reporters!.findIndex(other => other === frame)));
      const destination = reviewing ? 'meeting-' + id : goingInside ? 'airlock-entry' :
        reportSpot ?? (atOfficeStation ? workNode : ambientSpot ?? homeNode);
      const home = destination === homeNode;
      const kind = frame?.task.station?.chat_kind ?? frame?.task.event.tool_kind;
      const atDesk = reviewing || (home && (!actor.member.home || !!actor.member.deskId)) || action?.seated && !home ||
        !!atOfficeStation && !reviewing && !goingInside &&
        !frame?.task.workSpot && hasStationSeat(frame?.task.station?.prop.type);
      let pose: string;
      if (time < (actor.talkUntil ?? 0) && !actor.reaction) pose = (atDesk ? 'seated:' : '') + 'talk';
      else if (reviewing) {
        pose = 'seated:' + (this.gatheredAt === undefined ? 'talk_listen' :
          meetingClip(actor === leader, (time - this.gatheredAt) / 1000, this.verdict, reduced, actor.slot));
      } else if (actor.reaction) pose = (atDesk ? 'seated:' : '') + actor.reaction.clip;
      else if (recipient) pose = 'talk';
      else if (frame?.phase === 'report' && frame.task.motions) {
        const outcome = frame.task.status === 'failed' ? frame.task.motions.error : frame.task.motions.success;
        pose = (atDesk ? 'seated:' : '') + outcome;
      }
      else if (dispatch.some(item => (item.task.caller?.id ?? item.task.delegator?.id ?? leader.member.id) === id &&
          item.task.member.id !== id)) {
        pose = (atDesk ? 'seated:' : '') + 'talk';
      } else if (reporting.some(item => item.task.delegator?.id === id)) {
        pose = (atDesk ? 'seated:' : '') + 'nod_yes';
      }
      else if (frame?.phase === 'dispatch') pose = (atDesk ? 'seated:' : '') + (frame.elapsed > 550 ? 'nod_yes' : 'talk_listen');
      else if (atOfficeStation) {
        const start = this.worked.get(frame!.task.id) ?? time;
        const task = frame!.task;
        const configured = task.status === 'waiting' ? undefined : task.motions?.working;
        const work = configured ?? workClip(kind, task.status, (time - start) / 1000, reduced);
        pose = configured && task.station?.id.startsWith('place/') ? configured : workstationPose(work, atDesk);
      } else if (action?.kind === 'listen' && !this.actors.get(action.partner!)?.walker.at(this.paths.reportingSpot(action.spot))) {
        pose = 'typing';
      } else if (action && action.kind !== 'fab') pose = action.clip;
      else pose = atDesk ? 'typing' : 'idle';
      const played = !ambientVisit && !atFab && this.advance(actor, destination, dt, time, reduced, pose, atDesk,
        Boolean(frame?.queued || frame?.compressed || invited && !reviewing), action?.kind === 'copier', occupied);
      const arrived = !ambientVisit && !atFab && actor.walker.at(destination);
      if (arrived && !reviewing) {
        const partnerId = (action?.kind === 'talk' || action?.kind === 'listen' && pose === action.clip ? action.partner : undefined) ?? recipient?.id ??
          (dispatch.find(item => item.task.delegator?.id === id) ?? reporting.find(item => item.task.delegator?.id === id))?.task.member.id;
        const partner = partnerId && this.actors.get(partnerId);
        if (partner) this.face(actor, partner.asset.object.position);
      }
      if (id === 'generic' && frame && actor.label.color !== frame.task.member.color) {
        actor.asset.setTint(frame.task.member.color);
        actor.label.color = frame.task.member.color;
        actor.ring.material.color.set(actor.label.color);
        actor.overlay.element.style.setProperty('--member', actor.label.color);
      }
      actor.overlay.element.dataset.ambient = ambientVisit ? 'fab' : action?.kind ?? '';
      actor.overlay.element.dataset.destination = ambientVisit?.spot ?? (visit && typeof visit.stop.spot === 'string' ? visit.stop.spot : destination);
      actor.overlay.element.dataset.phase = frame?.phase ?? 'idle';
      if (arrived && atOfficeStation && !reviewing && !actor.reaction && played === pose && frame && !this.worked.has(frame.task.id)) {
        this.worked.set(frame.task.id, time);
      }
      actor.asset.headPosition(actor.label.anchor);
      actor.overlay.element.dataset.clip = actor.asset.object.userData.clip ?? '';
      actor.overlay.element.dataset.suit = String(actor.asset.object.userData.suit ?? false);
      const look = actor.asset.appearance;
      if (look && look !== actor.renderedLook) {
        actor.overlay.element.dataset.avatarHair = look.hair;
        actor.overlay.element.dataset.avatarTopColor = look.colors.top;
        actor.renderedLook = look;
      }
      if (invited && (!reviewing || !arrived)) gathered = false;
      if (action?.kind === 'break' && arrived) loungers.push(id);
      if (atFab ? visit.passage.phase === 'data' : atOfficeStation && arrived) workingMembers++;
      actor.ring.visible = this.selected === actor || !!frame && !reviewing;
      const speaking = speech?.memberId === id;
      const taskStatus = (atFab ? visit.job.task : frame?.task)?.status;
      // A followed speaker must be identifiable even at the whole-floor zoom.
      actor.label.shortText = this.selected === actor ? undefined : actor.member.displayName ?? actor.member.badge;
      actor.label.status = taskStatus === 'failed' || actor.reaction ? 'error' :
        taskStatus === 'waiting' ? 'waiting' : taskStatus === 'progress' ? 'working' : undefined;
      actor.label.visible = !speaking && (this.selected === actor || !reviewing && this.view.zoom > 1.25 ||
        ((!this.compact || !!frame) && !reviewing && action?.kind !== 'break' && (actor === leader || !!frame)));
      actor.overlay.element.hidden = !speaking;
      if (speaking) {
        actor.overlay.offsetX = reviewing && !this.compact ? 145 : 0;
        actor.overlay.anchor.copy(actor.label.anchor);
        card(actor.overlay.element, actor.member.label, brief(speech.text, this.compact ? 29 : 46));
      }
    }
    this.viewport.dataset.working = String(workingMembers);
    this.viewport.dataset.meeting = gathered ? 'gathered' : this.meeting.members.size ? 'gathering' : '';
    this.viewport.dataset.lounge = loungers.join(',');
    if (gathered) this.gatheredAt ??= time;
    else this.gatheredAt = undefined;
    this.meeting.tick(time, gathered);
    if (!this.meeting.members.size) this.pacedMeeting = false;

    for (const frame of dispatch) {
      const { task, elapsed, compressed } = frame;
      if (task.member.id === (task.caller?.id ?? task.delegator?.id ?? leader.member.id) || reduced) continue;
      const target = this.actors.get(task.member.id);
      const sender = task.delegator && this.actors.get(task.delegator.id);
      const from = sender ? sender.asset.object.position.clone().addScaledVector(up, 1.53) : command;
      if (target) this.fly(task.member.id, from, target.asset.object.position.clone().addScaledVector(up, 1.4),
        elapsed / (compressed ? 240 : ASSIGN_MS), task.member.color);
    }
    for (const frame of reporting) {
      const { task, elapsed, compressed } = frame;
      const actor = this.actors.get(task.member.id);
      const duration = compressed ? 400 : 960;
      if (!actor || reduced || elapsed > duration || this.meeting.members.size) continue;
      const origin = task.station?.requires_cleanroom ? new THREE.Vector3(...stationPosition(this.manifest, task.station)) :
        actor.asset.object.position;
      const receiver = task.delegator && this.actors.get(task.delegator.id);
      const target = receiver ? receiver.asset.object.position.clone().addScaledVector(up, 1.53) : this.pin;
      this.fly(task.member.id, origin.clone().addScaledVector(up, 1.53), target,
        elapsed / duration, task.status === 'failed' ? '#f39183' : task.member.color);
    }

    const byZone = new Map(work.map(({ task }) => [task.zone, task]));
    const recentReport = new Map(reporting.map(({ task }) => [task.zone, task]));
    for (const [id, surface] of this.office) {
      const task = byZone.get(id) ?? recentReport.get(id);
      const fallback = id === this.manifest.default_station;
      const deskWork = fallback && task?.event.agent_id === 'opencode' && !!task.workSpot;
      surface.label.visible = (!!task && !deskWork) || (!surface.activityOnly && !fallback && !this.meeting.members.size && this.view.zoom > 1.35);
      surface.ring.visible = Boolean(task);
      surface.ring.material.color.set(task?.status === 'failed' ? errorColor : task?.member.color ?? processColor);
    }
    for (const [id, update] of this.props) update(byZone.get(id) ?? recentReport.get(id), dt, reduced);
    const tracked = this.selected;
    const focus = tracked?.asset.object.position ?? this.actors.get(fabFocus?.job.task.member.id ?? '')?.asset.object.position ??
      this.actors.get((dispatch.at(-1) ?? work.at(-1) ?? reporting.at(-1))?.task.member.id ?? '')?.asset.object.position;
    this.view.update(dt, focus ?? (this.lot?.active ? leader.asset.object.position : undefined));
    if (!this.mapVisible) return;
    for (const plate of this.plates) plate.quaternion.copy(this.camera.quaternion);
    this.camera.getWorldDirection(this.cameraDirection).negate();
    this.people.length = 0;
    for (const { asset } of this.actors.values()) if (asset.object.visible) this.people.push(asset.object.position);
    if (updateCutaways(this.walls, this.people, this.cameraDirection)) this.renderer.shadowMap.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
    this.labels.draw(this.camera, this.nightMix >= .5);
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
    const errorTitle = sql.tool_kind === 'sql' ? 'SQL 오류' : '분석 오류';
    card(this.sqlCard, failed ? errorTitle : moving ? '캐리어 이송 중' : this.terminal.name, table,
      detail || undefined, failed ? 'error' : '');
  }
}
