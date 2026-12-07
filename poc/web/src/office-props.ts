import * as THREE from 'three';
import { box, dark, material } from './models';
import type { Artifact, Position } from './types';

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

export function consoleDesk(parent: THREE.Group, wide = false) {
  desk(parent, wide ? 2.8 : 1.64, wide ? '#548a8b' : '#547b75');
  const screenSize = wide ? 1.03 : 0.91;
  for (const x of wide ? [-0.58, 0.58] : [0]) {
    box(parent, ink, [0.12, 0.31, 0.16], [x, 1.19, -0.29]);
    box(parent, ink, [screenSize + 0.13, 0.74, 0.12], [x, 1.68, -0.30]);
    box(parent, '#234451', [screenSize, 0.64, 0.013], [x, 1.68, -0.23]);
    for (let row = 0; row < 4; row++) {
      const length = [0.51, 0.63, 0.45, 0.55][row];
      box(parent, row === 0 ? '#58d9b7' : '#70a99a',
        [length, 0.029, 0.012], [x - 0.33 + length / 2, 1.84 - row * 0.108, -0.22]);
    }
    box(parent, '#5e7782', [0.61, 0.035, 0.24], [x, 1.035, 0.27]);
  }
}

export function teamDesk(parent: THREE.Group, accent: string, command = false) {
  if (command) {
    desk(parent, 3.65, '#46566c');
    for (const x of [-1.54, 1.54]) {
      box(parent, '#354650', [0.45, 0.80, 1.21], [x, 0.50, 0]);
    }
    box(parent, accent, [3.46, 0.09, 0.08], [0, 0.93, 0.64]);
  } else desk(parent, 1.86, '#536878');
  const width = command ? 1.27 : 0.82;
  const screens = command ? [-0.87, 0.87] : [0];
  for (const x of screens) {
    box(parent, '#273e50', [0.12, 0.35, 0.18], [x, 1.20, -0.12]);
    box(parent, '#263747', [width, 0.54, 0.11], [x, 1.49, -0.12]);
    box(parent, '#264656', [width - 0.10, 0.44, 0.02], [x, 1.49, -0.052]);
    box(parent, accent, [width * 0.56, 0.046, 0.025], [x - 0.08, 1.56, -0.033]);
    box(parent, '#759b9c', [width * 0.43, 0.027, 0.025], [x - 0.12, 1.44, -0.033]);
    box(parent, '#526878', [0.51, 0.035, 0.20], [x, 1.05, 0.36]);
  }
  const chair = at(parent, [-0.08, 0, 1.16]);
  box(chair, '#43525c', [0.49, 0.11, 0.47], [0, 0.48, 0]);
  box(chair, '#526477', [0.49, 0.46, 0.10], [0, 0.70, 0.23]);
  box(chair, '#394a56', [0.11, 0.46, 0.11], [0, 0.24, 0]);
  box(chair, '#526477', [0.48, 0.06, 0.43], [0, 0.06, 0]);
}

export function taskBoard(parent: THREE.Group) {
  box(parent, '#485c68', [3.00, 1.46, 0.16], [0, 1.58, 0]);
  box(parent, '#e2e9dc', [2.87, 1.33, 0.03], [0, 1.58, 0.09]);
  for (const x of [-1.21, 1.21]) {
    box(parent, '#485c68', [0.12, 1.22, 0.18], [x, 0.61, 0]);
  }
  const notes = ['#768b91', '#bd8348', '#679888'].map((color, index) => {
    const x = index * 0.93 - 0.93;
    box(parent, color, [0.74, 0.10, 0.035], [x, 2.12, 0.115]);
    return [0, 1, 2].map((row) =>
      box(parent, color, [0.47, 0.20, 0.023], [x - 0.06, 1.85 - row * 0.26, 0.12]));
  });
  return (counts: number[]) => notes.forEach((column, index) =>
    column.forEach((note, row) => { note.visible = row < counts[index]; }));
}

function cabinet(parent: THREE.Group) {
  box(parent, ink, [2.24, 2.2, 0.65], [0, 1.15, -0.02]);
  for (const y of [0.16, 0.82, 1.49, 2.21]) box(parent, '#789495', [2.4, 0.085, 0.78], [0, y, 0.03]);
  for (const x of [-1.16, 1.16]) box(parent, '#426466', [0.07, 2.24, 0.78], [x, 1.13, 0.03]);
}

export function catalogShelf(parent: THREE.Group) {
  cabinet(parent);
  const binders: THREE.Group[] = [];
  for (let shelf = 0; shelf < 3; shelf++) {
    for (let index = 0; index < 7; index++) {
      const binder = at(parent, [-0.9 + index * 0.295, 0.425 + 0.67 * shelf, 0.061]);
      const height = 0.44 + (index % 3) * 0.043;
      box(binder, shelfColors[(index + shelf * 2) % shelfColors.length], [0.231, height, 0.56], [0, 0, 0]);
      box(binder, '#dbe6dc', [0.12, 0.135, 0.018], [0, 0.04, 0.29]);
      box(binder, '#a9c7b5', [0.06, 0.017, 0.021], [0, -0.10, 0.29]);
      binders.push(binder);
    }
  }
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
    binders[17].position.z = 0.061 + (active ? 0.34 * progress : 0);
  };
}

export function libraryShelf(parent: THREE.Group) {
  cabinet(parent);
  for (const y of [0.39, 1.07, 1.76]) {
    for (let index = 0; index < 3; index++) {
      const x = -0.71 + index * 0.71;
      box(parent, shelfColors[index + 2], [0.60, 0.34, 0.61], [x, y, 0.07]);
      box(parent, '#d9d2ad', [0.32, 0.065, 0.02], [x, y + 0.021, 0.39]);
    }
  }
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
  for (const x of [-1.105, 1.105]) box(parent, '#5c716d', [0.095, 2.08, 0.13], [x, 1.04, 0]);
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
  for (let x = -3; x <= 3; x++) for (let z = -2; z <= 2; z++) {
    const ball = new THREE.Mesh(ballGeometry, ballMaterial);
    ball.position.set(x * 0.30, 0, z * 0.25);
    balls.add(ball);
  }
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
  const point = new THREE.Vector3();
  return (progress: number, items: string[], owner?: string | null) => {
    const primary = items.find((item) => Object.values(matches).some((pattern) => pattern.test(item)));
    const fallback: Record<string, string> = { wire_bond: 'wire', mold: 'emc', die_attach: 'daf' };
    const suspect = primary ? Object.keys(matches).find((id) => matches[id].test(primary)) : owner && fallback[owner];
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
    if (socket.visible) return socket.getWorldPosition(point);
    stack.updateWorldMatrix(true, true);
    return hit?.getWorldPosition(point) ?? stack.getWorldPosition(point);
  };
}
