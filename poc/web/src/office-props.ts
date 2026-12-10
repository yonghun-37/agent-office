import * as THREE from 'three';
import { box, material } from './models.ts';
import type { Artifact, Position } from './types';
import { propScale } from './props/catalog.ts';
import type { PropParams } from './props/catalog';

const shelfColors = ['#355c6c', '#53766f', '#bbaa87', '#548c83', '#507489', '#9caea4'];
const ink = '#263d49';
const metal = '#657b80';
const deck = '#d8e6dc';

export function at(parent: THREE.Object3D, position: Position) {
  const group = new THREE.Group();
  group.position.set(...position);
  parent.add(group);
  return group;
}

// A real equipment screen/placard remains attached to the machine at every zoom level.
export function sign(parent: THREE.Object3D, width: number, height: number,
  x: number, y: number, z: number, background: string, foreground: string, initial: string, tilt = -.40) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = Math.max(56, Math.round(canvas.width * height / width));
  const ctx = canvas.getContext('2d')!;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height),
    new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }));
  mesh.position.set(x, y, z);
  mesh.rotation.x = tilt;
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

export function propPalette(params?: PropParams) {
  return new Map(Object.entries(params?.colors ?? {}).map(([from, to]) => [from.toLowerCase(), to]));
}

export function configureProp(group: THREE.Object3D, params?: PropParams) {
  if (params?.scale !== undefined) group.scale.set(...propScale(params.scale));
  if (!params?.colors && !params?.accent) return;
  const palette = propPalette(params);
  const color = new THREE.Color();
  const recolor = (source: THREE.Color) => palette.get('#' + source.getHexString());
  group.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    if (object instanceof THREE.InstancedMesh && object.instanceColor) {
      for (let i = 0; i < object.count; i++) {
        object.getColorAt(i, color);
        const replacement = recolor(color);
        if (replacement) object.setColorAt(i, color.set(replacement));
      }
      object.instanceColor.needsUpdate = true;
    }
    const replace = (material: THREE.Material) => {
      if (!(material instanceof THREE.MeshStandardMaterial || material instanceof THREE.MeshBasicMaterial)) return material;
      const replacement = material.name === 'Accent' && params.accent ? params.accent : recolor(material.color);
      if (!replacement) return material;
      const updated = material.clone();
      updated.color.set(replacement);
      return updated;
    };
    object.material = Array.isArray(object.material) ? object.material.map(replace) : replace(object.material);
  });
}

export function line(parent: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, color: string, radius = 0.025) {
  const segment = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 1, 8),
    new THREE.MeshBasicMaterial({ color, transparent: true }));
  moveLine(segment, from, to);
  parent.add(segment);
  return segment;
}

export function moveLine(segment: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3) {
  const diff = to.clone().sub(from);
  segment.position.copy(from).lerp(to, 0.5);
  segment.scale.y = diff.length();
  segment.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), diff.normalize());
}

export function indicator(parent: THREE.Object3D, color: string, width: number, depth: number) {
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.79, 1, 48), new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.88, side: THREE.DoubleSide, depthWrite: false,
  }));
  ring.rotation.x = -Math.PI / 2;
  ring.scale.set(width, depth, 1);
  ring.position.y = 0.055;
  parent.add(ring);
  return ring;
}

export function desk(parent: THREE.Group, width = 2.4, accent = metal) {
  box(parent, accent, [width, 0.14, 1.24], [0, 0.92, 0]);
  box(parent, deck, [width - 0.1, 0.055, 1.18], [0, 1, 0]);
  for (const x of [-(width - 0.24) / 2, (width - 0.24) / 2]) {
    box(parent, accent, [0.12, 0.88, 1], [x, 0.46, 0]);
    box(parent, ink, [0.18, 0.09, 1.12], [x, 0.07, 0]);
  }
}

export function consoleDesk(parent: THREE.Group, params?: PropParams) {
  box(parent, '#53665e', [1.16, 0.10, 0.86], [0, 0.07, 0]);
  box(parent, '#937b61', [0.76, 0.72, 0.58], [0, 0.46, -0.06]);
  box(parent, '#507c70', [0.80, 0.55, 0.08], [0, 0.48, 0.26]);
  box(parent, '#d6bd92', [1.54, 0.10, 0.88], [0, .805, 0]);
  box(parent, ink, [.40, .035, .23], [0, .873, .38]);
  box(parent, ink, [.11, .045, .15], [.31, .878, .40]);
  const panel = at(parent, [0, 1.24, -0.12]);
  panel.rotation.x = -0.18;
  box(panel, ink, [1.35, 0.79, 0.11], [0, 0, 0]);
  box(panel, '#254b52', [1.24, 0.69, 0.023], [0, 0, 0.066]);
  box(panel, params?.accent ?? '#87baa6', [0.89, 0.05, 0.012], [-0.06, 0.20, 0.087]);
  for (let i = 0; i < 3; i++) {
    box(panel, '#d3c89d', [0.12, 0.11, 0.014], [-0.45, 0.037-i*0.13, 0.088]);
    box(panel, '#75a6a2', [0.52-i*.07, 0.034, 0.014], [-0.03, 0.037-i*.13, 0.088]);
  }
}

// Shelves consist of fixed, opaque, identically lit boxes. Batch only those
// parts; the pulled binder and the document papers keep their own transforms.
function batchShelf(group: THREE.Group) {
  group.updateWorldMatrix(true, true);
  const local = group.matrixWorld.clone().invert();
  const boxes: THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>[] = [];
  group.traverse(child => {
    if (child instanceof THREE.Mesh) boxes.push(child);
  });
  const batch = new THREE.InstancedMesh(new THREE.BoxGeometry(), material('#ffffff'), boxes.length);
  boxes.forEach((part, i) => {
    const { width, height, depth } = part.geometry.parameters;
    const matrix = local.clone().multiply(part.matrixWorld).scale(new THREE.Vector3(width, height, depth));
    batch.setMatrixAt(i, matrix);
    batch.setColorAt(i, part.material.color);
    part.geometry.dispose();
    part.material.dispose();
  });
  group.clear().add(batch);
}

function cabinet(parent: THREE.Group) {
  box(parent, '#6c6655', [2.24, 2.2, 0.65], [0, 1.15, -0.02]);
  box(parent, '#a88764', [2.45, 0.13, 0.82], [0, 2.31, 0.03]);
  for (const y of [0.16, 0.82, 1.49, 2.21]) box(parent, '#789495', [2.4, 0.085, 0.78], [0, y, 0.03]);
  for (const x of [-1.16, 1.16]) box(parent, '#426466', [0.07, 2.24, 0.78], [x, 1.13, 0.03]);
}

export function catalogShelf(parent: THREE.Group) {
  const fixed = at(parent, [0, 0, 0]);
  cabinet(fixed);
  const selected = new THREE.Group();
  parent.add(selected);
  for (let shelf = 0; shelf < 3; shelf++) {
    for (let index = 0; index < 7; index++) {
      const pull = shelf === 2 && index === 3;
      const binder = pull ? selected : new THREE.Group();
      if (!pull) fixed.add(binder);
      binder.position.set(-0.9 + index * 0.295, 0.425 + 0.67 * shelf, 0.061);
      const height = 0.44 + (index % 3) * 0.043;
      box(binder, shelfColors[(index + shelf * 2) % shelfColors.length], [0.231, height, 0.56], [0, 0, 0]);
      box(binder, '#dbe6dc', [0.12, 0.135, 0.018], [0, 0.04, 0.29]);
      box(binder, '#a9c7b5', [0.06, 0.017, 0.021], [0, -0.10, 0.29]);
    }
  }
  batchShelf(fixed);
  const lineage = at(parent, [0, 2.59, 0.19]);
  const middle = new THREE.Vector3(0, 0.11, 0);
  for (const side of [-1, 1]) {
    line(lineage, middle, new THREE.Vector3(side * 0.52, 0.11, 0), '#76d8c8');
    line(lineage, new THREE.Vector3(side * 0.52, 0.11, 0), new THREE.Vector3(side * 0.77, 0.26, 0), '#76d8c8');
    box(lineage, '#599a8d', [0.43, 0.19, 0.25], [side * 0.94, 0.26, 0]);
  }
  const node = box(lineage, '#91ece1', [0.43, 0.23, 0.3], [0, 0.11, 0]);
  node.material.emissive.set('#30ac95');
  return (active: boolean, artifact: Artifact | undefined, progress: number) => {
    const isTable = Boolean(artifact?.items?.some((item) => /←|→/.test(item)));
    const stale = (artifact?.metrics?.freshness_hours ?? 0) > 24;
    lineage.visible = active && isTable;
    node.material.color.set(stale ? '#f2b85e' : '#91ece1');
    node.material.emissive.set(stale ? '#ce7a26' : '#30ac95');
    selected.position.z = 0.061 + (active ? 0.34 * progress : 0);
  };
}

export function libraryShelf(parent: THREE.Group) {
  const fixed = at(parent, [0, 0, 0]);
  cabinet(fixed);
  for (const y of [0.39, 1.07, 1.76]) {
    for (let index = 0; index < 3; index++) {
      const x = -0.71 + index * 0.71;
      box(fixed, shelfColors[index + 2], [0.60, 0.34, 0.61], [x, y, 0.07]);
      box(fixed, '#d9d2ad', [0.32, 0.065, 0.02], [x, y + 0.021, 0.39]);
    }
  }
  batchShelf(fixed);
  const pins = at(parent, [0, 1.50, 0.48]);
  const papers = Array.from({ length: 3 }, (_, index) => {
    const paper = at(pins, [(index - 1) * 0.67, (index % 2) * 0.25, index * -0.01]);
    paper.rotation.z = (index - 1) * -0.13;
    box(paper, '#f6ebcb', [0.58, 0.79, 0.04], [0, 0, 0]);
    box(paper, '#b28a50', [0.09, 0.074, 0.065], [0, 0.35, 0.029]);
    for (let row = 0; row < 4; row++) {
      box(paper, '#9a957c', [0.38 - row * 0.036, 0.021, 0.027], [-row * 0.02, 0.19 - row * 0.12, 0.03]);
    }
    return paper;
  });
  return (count: number, progress: number) => papers.forEach((paper, index) => {
    paper.visible = index < count;
    paper.position.z = 0.47 * progress;
    paper.scale.setScalar(0.65 + 0.35 * progress);
  });
}

export function evidenceBoard(parent: THREE.Group) {
  for (const x of [-0.90, 0.90]) box(parent, '#53665f', [0.18, 0.92, 0.32], [x, 1.45, -0.13]);
  box(parent, '#5b7772', [2.46, 1.43, 0.13], [0, 1.49, 0]);
  box(parent, '#f5fae9', [2.32, 1.29, 0.025], [0, 1.49, 0.078]);
  box(parent, '#79a79a', [1.77, 0.07, 0.023], [0, 1.93, 0.10]);
  const notes = Array.from({ length: 4 }, (_, index) => {
    const note = box(parent, '#adc0a2', [0.34, 0.34, 0.022],
      [-0.72 + 0.47 * index, 1.50 - (index % 2) * 0.27, 0.113]);
    note.rotation.z = (1 - index) * 0.08;
    return note;
  });
  return (colors: string[]) => notes.forEach((note, index) => {
    note.visible = index < colors.length;
    if (note.visible) note.material.color.set(colors[index]);
  });
}

const matches: Record<string, RegExp> = {
  solder_ball: /solder.?ball|솔더 볼|솔더볼/i,
  substrate: /substrate|기판/i,
  daf: /\bdaf\b|접착 필름/i,
  die: /\bdie\b|다이|chip/i,
  wire: /\bwire\b|와이어/i,
  emc: /\bemc\b|몰드 수지/i,
  test_socket: /test.?socket|테스트 소켓/i,
};

export function packageModel(parent: THREE.Group) {
  desk(parent, 2.9, '#697f81');
  const stack = at(parent, [0, 1.12, 0]);
  stack.rotation.y = -0.26;
  const layers: { id: string; group: THREE.Group; span: number }[] = [];
  function layer(id: string, span: number) {
    const group = at(stack, [0, 0, 0]);
    layers.push({ id, group, span });
    return group;
  }
  const balls = layer('solder_ball', 0.04);
  const ballGeometry = new THREE.SphereGeometry(0.084, 9, 7);
  const ballMaterial = material('#a5aeb2');
  const grid = new THREE.InstancedMesh(ballGeometry, ballMaterial, 35);
  let instance = 0;
  for (let x = -3; x <= 3; x++) for (let z = -2; z <= 2; z++) {
    grid.setMatrixAt(instance++, new THREE.Matrix4().makeTranslation(x * 0.30, 0, z * 0.25));
  }
  balls.add(grid);
  box(layer('substrate', 0.30), '#386a58', [2.05, 0.13, 1.41], [0, 0, 0]);
  box(layer('daf', 0.28), '#d5a966', [1.19, 0.045, 0.9], [0, 0, 0]);
  box(layer('die', 0.29), '#587894', [1.14, 0.106, 0.85], [0, 0, 0]);
  const wire = layer('wire', 0.38);
  for (let index = 0; index < 7; index++) for (const side of [-1, 1]) {
    const z = (index - 3) * 0.133;
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0.48 * side, 0, z),
      new THREE.Vector3(0.85 * side, 0.25, z * 1.18),
      new THREE.Vector3(0.96 * side, -0.075, z * 1.30),
    );
    wire.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.018, 5, false), material('#e4b16a')));
  }
  const top = layer('emc', 0.72);
  box(top, '#414c59', [2.05, 0.28, 1.4], [0, 0, 0]);
  box(top, '#778487', [0.54, 0.022, 0.27], [0.38, 0.149, 0.17]);

  const socket = at(parent, [1.55, 0.21, 0.66]);
  const dock = box(socket, '#5d5265', [0.89, 0.27, 0.66], [0, 0, 0]);
  box(socket, '#9b8d9a', [0.71, 0.09, 0.50], [0, 0.17, 0]);
  for (let index = 0; index < 6; index++) for (const side of [-1, 1]) {
    box(socket, '#c7b480', [0.055, 0.04, 0.095], [0.10 * (index - 2.5), 0.24, side * 0.16]);
  }
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.88, 0.98, 4),
    new THREE.MeshBasicMaterial({ color: '#fa5845', side: THREE.DoubleSide, depthWrite: false }));
  halo.rotation.set(-Math.PI / 2, 0, Math.PI / 4);
  halo.scale.set(1.63, 1.17, 1);
  stack.add(halo);
  return (progress: number, items: string[]) => {
    const primary = items.find((item) => Object.values(matches).some((pattern) => pattern.test(item)));
    const suspect = primary && Object.keys(matches).find((id) => matches[id].test(primary));
    socket.visible = suspect === 'test_socket' && progress > 0.1;
    dock.material.emissive.set(socket.visible ? '#f23b30' : '#000000');
    let offset = 0;
    let hit: THREE.Group | undefined;
    layers.forEach(({ id, group, span }, index) => {
      offset += span;
      group.position.y = 0.12 + index * 0.074 + offset * progress;
      group.position.z = (2.2 - index) * 0.145 * progress;
      if (suspect === id) hit = group;
      group.traverse((node) => {
        if (!(node instanceof THREE.Mesh) || !(node.material instanceof THREE.MeshStandardMaterial)) return;
        const active = suspect === id && progress > 0.1;
        node.material.emissive.set(active ? '#f23b30' : '#000000');
        node.material.emissiveIntensity = active ? 0.85 : 0;
      });
    });
    halo.visible = Boolean(hit && progress > 0.45);
    if (hit) {
      halo.position.copy(hit.position);
      halo.position.y += 0.05;
    }
  };
}
