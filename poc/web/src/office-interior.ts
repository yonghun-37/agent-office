import * as THREE from 'three';
import { cutawayWall } from './wall-cutaway.ts';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Asset, box } from './models.ts';
import { at, configureProp, desk, propPalette, sign } from './office-props.ts';
import { deskAccessories, hasStationSeat, isFurnitureModel, propScale } from './props/catalog.ts';
import type { OfficeFurnitureModels } from './props/furniture-models';
import { itemSpotId } from './editor/catalog.ts';
import { buildWaferPrint } from './props/wafer-print.ts';
import type { PropParams, PropSpec } from './props/catalog';
import { officeFloor, type Bounds, type OfficeLayout } from './office-layout.ts';
import type { Manifest, Position, TeamMember } from './types';

const ink = '#263e49';
const brass = '#927948';
const timber = '#bc9065';
const teal = '#396861';
const trim = '#6c8686';
const cream = '#e8e3cd';
const geometries = {
  box: new THREE.BoxGeometry(),
  round: new RoundedBoxGeometry(1, 1, 1, 1, 0.10),
  drum: new THREE.CylinderGeometry(.5, .5, 1, 16),
  pot: new THREE.CylinderGeometry(.5, .40, 1, 12),
  leaf: new THREE.IcosahedronGeometry(.5, 0),
};

type Shape = keyof typeof geometries | 'monitor' | 'lamp';
type Instance = { matrix: THREE.Matrix4; color: THREE.Color };

/** The pieces of all fixed furniture share one draw per primitive shape. */
class FurnitureBatch {
  private shapes = new Map<Shape, Instance[]>();
  private local = new THREE.Object3D();
  private origin = new THREE.Object3D();
  private palette = propPalette();

  place(position: Position, yaw = 0, params?: PropParams) {
    this.origin.position.set(...position);
    this.origin.rotation.set(0, yaw, 0);
    this.origin.scale.set(...propScale(params?.scale));
    this.origin.updateMatrix();
    this.palette = propPalette(params);
  }

  piece(shape: Shape, color: string, size: Position, center: Position, rotation: Position = [0, 0, 0]) {
    this.local.position.set(...center);
    this.local.scale.set(...size);
    this.local.rotation.set(...rotation);
    this.local.updateMatrix();
    const instances = this.shapes.get(shape) ?? [];
    instances.push({
      color: new THREE.Color(this.palette.get(color.toLowerCase()) ?? color),
      matrix: this.origin.matrix.clone().multiply(this.local.matrix),
    });
    this.shapes.set(shape, instances);
  }

  finish(scene: THREE.Object3D) {
    for (const [shape, instances] of this.shapes) {
      const material = new THREE.MeshStandardMaterial({ roughness: .76 });
      if (shape === 'monitor' || shape === 'lamp') {
        material.name = shape === 'monitor' ? 'monitor face' : 'desk lamp';
        material.emissive.set(shape === 'monitor' ? '#498c9c' : '#ffdc99');
        material.emissiveIntensity = 0;
      }
      const geometry = shape === 'monitor' ? geometries.box : shape === 'lamp' ? geometries.drum : geometries[shape];
      const mesh = new THREE.InstancedMesh(geometry, material, instances.length);
      instances.forEach(({ matrix, color }, i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, color);
      });
      mesh.name = 'office furniture ' + shape;
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
    }
  }
}

function floorTexture(finish: string) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  if (finish === 'wood') {
    const planks = ['#ba926a', '#c6a17a', '#c29b74', '#b9906a', '#c8a682', '#c39c78', '#bc9672', '#c9a27c'];
    planks.forEach((c, i) => {
      const y = i * 32;
      ctx.fillStyle = c;
      ctx.fillRect(0, y, 256, 32);
      ctx.fillStyle = 'rgba(87,58,36,.23)';
      ctx.fillRect(0, y, 256, 1.3);
      ctx.fillRect((i * 87) % 256, y, 1.4, 32);
      ctx.fillStyle = 'rgba(111,72,40,.10)';
      for (let k = 1; k < 9; k++) ctx.fillRect((k * 71 + i * 47) % 236, y + k * 3, 26 + (i * k) % 65, .9);
    });
  } else {
    const carpet = finish === 'carpet';
    const tints = carpet ? ['#91a8a0', '#97aba4', '#95aaa2', '#90a59d'] : ['#d9d9cd', '#deded1', '#dbdbd0', '#ddded2'];
    for (let i = 0; i < 4; i++) {
      const x = (i % 2) * 128, y = Math.floor(i / 2) * 128;
      ctx.fillStyle = tints[i];
      ctx.fillRect(x, y, 128, 128);
      ctx.fillStyle = carpet ? 'rgba(61,83,74,.08)' : 'rgba(123,128,118,.24)';
      ctx.fillRect(x, y, 128, 1.7);
      ctx.fillRect(x, y, 1.7, 128);
      if (carpet) {
        for (let j = 2; j < 128; j += 5) {
          if (i === 0 || i === 3) ctx.fillRect(x, y + j, 128, 1);
          else ctx.fillRect(x + j, y, 1, 128);
        }
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

function floor(scene: THREE.Scene, layout: OfficeLayout, bounds: Bounds) {
  const [left, top, right, bottom] = bounds;
  const base = box(scene, '#abb6af', [right - left, .19, bottom - top], [(left + right) / 2, -.10, (top + bottom) / 2]);
  base.receiveShadow = true;
  for (const [id, room] of Object.entries(layout.rooms)) {
    const [x, z, right, bottom] = room.bounds;
    const w = right - x, d = bottom - z;
    const texture = floorTexture(room.finish);
    texture.repeat.set(w / (room.finish === 'wood' ? 4.8 : 2.2), d / (room.finish === 'wood' ? 3.2 : 2.2));
    const tile = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({
      map: texture, color: id === 'meeting' ? '#a1b6ba' : '#ffffff', roughness: .91,
    }));
    tile.rotation.x = -Math.PI / 2;
    tile.position.set(x + w / 2, .012, z + d / 2);
    tile.receiveShadow = true;
    scene.add(tile);
  }
}

function loungeRug(scene: THREE.Scene, sofaPosition: Position, yaw: number) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#b4896c';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < canvas.height; i += 4) {
    ctx.fillStyle = i % 8 ? '#bc9679' : '#ac8369';
    ctx.fillRect(0, i, canvas.width, 1);
  }
  ctx.strokeStyle = '#dac7a1';
  ctx.lineWidth = 4;
  ctx.strokeRect(9, 9, 238, 366);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(16, 16, 224, 352);
  for (let y = 26; y < canvas.height - 20; y += 22) {
    for (let x = 27; x < canvas.width - 20; x += 22) {
      ctx.fillStyle = '#cba98a';
      ctx.fillRect(x, y, 3, 1.5);
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const root = at(scene, sofaPosition);
  root.rotation.y = yaw;
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(8.30, 5.50),
    new THREE.MeshStandardMaterial({ map, roughness: 1 }));
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(0, .035, 2.17);
  rug.receiveShadow = true;
  root.add(rug);
}

// The exterior view is emitted only at night. Repeating the panorama keeps
// buildings proportional when a saved layout changes the length of a window.
function nightWindow(span: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const sky = ctx.createLinearGradient(0, 0, 0, 64);
  sky.addColorStop(0, '#132039');
  sky.addColorStop(1, '#4d6881');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 256, 64);
  for (let i = 0; i < 16; i++) {
    const x = i * 16, y = 24 + (i * 19) % 29;
    ctx.fillStyle = i % 2 ? '#203349' : '#1c2b40';
    ctx.fillRect(x, y, 16, 64 - y);
    for (let row = y + 4; row < 62; row += 6) {
      ctx.fillStyle = (i + row) % 3 === 0 ? '#b5c5cb' : '#d5ac74';
      ctx.fillRect(x + 3 + (i + row) % 7, row, 3, 2);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.repeat.x = span / (height * 4);
  return texture;
}

function glazing(scene: THREE.Object3D, b: FurnitureBatch, bounds: Bounds, kind: string) {
  const [x, z, right, bottom] = bounds;
  const alongX = right - x > bottom - z;
  const span = Math.max(right - x, bottom - z);
  const origin: Position = [(x + right) / 2, 0, (z + bottom) / 2];
  const yaw = alongX ? 0 : Math.PI / 2;
  b.place(origin, yaw);
  const window = kind === 'window';
  const low = kind === 'low';
  const front = kind === 'glass' && alongX;
  const sill = window ? .65 : low ? .60 : .20;
  const height = window ? 2.29 : front ? 1.00 : 1.77;
  b.piece('box', window ? '#9eafa9' : '#829795', [span, sill, .18], [0, sill / 2, 0]);
  b.piece('box', window || low ? timber : trim, [span + .04, .07, .22], [0, sill, 0]);
  if (low) return;
  const panels = Math.ceil(span / (window ? 2.82 : 2.15));
  const paneH = height - sill;
  const glass = new THREE.Mesh(new THREE.BoxGeometry(span, .99 * paneH, .045),
    new THREE.MeshStandardMaterial({
      name: window ? 'outside window' : 'interior glazing',
      color: window ? '#80b9c3' : '#86c9bf',
      emissive: window ? '#ffffff' : '#000000', emissiveIntensity: 0,
      emissiveMap: window ? nightWindow(span, paneH) : null,
      roughness: .3, transparent: true, opacity: window ? .43 : .21, depthWrite: false,
    }));
  glass.position.set(origin[0], sill + paneH / 2, origin[2]);
  glass.rotation.y = yaw;
  scene.add(glass);
  for (let i = 0; i <= panels; i++) {
    const xx = -span / 2 + i * span / panels;
    b.piece('box', window ? '#536c71' : trim, [.065, paneH, .072], [xx, sill + paneH / 2, 0]);
  }
  b.piece('box', window ? '#526c70' : trim, [span, .05, .10], [0, height, 0]);
  if (window) {
    b.piece('box', '#798e90', [span, .045, .07], [0, height - .39, 0]);
  } else {
    b.piece('box', '#b9d9cb', [span, .07, .05], [0, sill + paneH * .51, .019]);
  }
}

function plant(b: FurnitureBatch, x = 0, y = 0, z = 0, s = 1) {
  b.piece('pot', '#c4b39b', [.67 * s, .57 * s, .67 * s], [x, y + .285 * s, z]);
  b.piece('drum', '#674d39', [.56 * s, .03 * s, .56 * s], [x, y + .57 * s, z]);
  const colors = ['#376254', '#467c5a', '#63906a', '#50825e', '#2e655a'];
  for (let i = 0; i < 11; i++) {
    const a = i * 2.4;
    const r = (i % 3 === 0 ? .26 : .20) * s;
    const h = (.54 + (i % 4) * .12) * s;
    const dx = Math.sin(a), dz = Math.cos(a);
    b.piece('drum', '#4a7254', [.037 * s, h, .037 * s],
      [x + dx * r / 2, y + .56 * s + h * .45, z + dz * r / 2], [dz * .29, 0, -dx * .29]);
    b.piece('leaf', colors[i % colors.length], [.29 * s, .63 * s, .21 * s],
      [x + Math.sin(a) * r, y + .53 * s + h, z + Math.cos(a) * r], [Math.cos(a) * .58, a, -Math.sin(a) * .58]);
  }
}

function lightPool(scene: THREE.Scene, texture: THREE.CanvasTexture, x: number, z: number, w: number, d: number, lamp = false) {
  const light = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({
    name: lamp ? 'floor lamp pool' : 'room light pool', map: texture, transparent: true, depthWrite: false, opacity: lamp ? 0 : .30,
  }));
  light.rotation.x = -Math.PI / 2;
  light.position.set(x, lamp ? .047 : .026, z);
  scene.add(light);
}

function officeLights(scene: THREE.Scene, layout: OfficeLayout) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,246,203,.9)');
  gradient.addColorStop(.56, 'rgba(255,246,203,.47)');
  gradient.addColorStop(1, 'rgba(255,246,203,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  for (const { prop, position } of layout.furniture) {
    if (prop.type !== 'floorLamp') continue;
    const scale = propScale(prop.params?.scale);
    lightPool(scene, tex, position[0], position[2], 3.5 * scale[0], 3.5 * scale[2], true);
  }
  for (const room of Object.values(layout.rooms)) {
    const [l, t, r, b] = room.bounds;
    lightPool(scene, tex, (l + r) / 2, (t + b) / 2, (r - l) * .93, (b - t) * .81);
  }
}

function screenStand(b: FurnitureBatch, x: number, y: number, z: number, w: number, accent: string) {
  b.piece('round', ink, [.50, .045, .27], [x, y + .023, z]);
  b.piece('box', ink, [.075, .27, .095], [x, y + .14, z]);
  b.piece('round', '#263a43', [w, .59, .085], [x, y + .53, z]);
  b.piece('monitor', '#284953', [w - .08, .50, .012], [x, y + .53, z + .049]);
  b.piece('box', accent, [w * .62, .033, .015], [x - w * .11, y + .70, z + .058]);
  for (let i = 0; i < 4; i++) {
    b.piece('box', i % 2 ? '#72a498' : '#a5b8a4', [w * (.18 + .11 * (i % 3)), .025, .016],
      [x - w * .22, y + .59 - i * .068, z + .058]);
  }
}

function workstation(b: FurnitureBatch, member: TeamMember, leader: boolean) {
  const w = leader ? 2.80 : 2.50;
  const d = leader ? 1.18 : 1.13;
  for (const xx of [-w / 2 + .16, w / 2 - .16]) {
    b.piece('round', trim, [.11, .71, .75], [xx, .37, 0]);
    b.piece('round', ink, [.19, .065, .84], [xx, .052, 0]);
  }
  b.piece('round', '#644e41', [w, .11, d], [0, .73, 0]);
  b.piece('round', leader ? '#ae8157' : '#c49e74', [w, .08, d], [0, .815, 0]);
  b.piece('round', member.color, [.68, .20, .05], [-w * .29, .85, d / 2 - .025]);
  b.piece('box', member.color, [w * .82, .28, .055], [0, .84, -d / 2 + .01]);
  screenStand(b, leader ? -.17 : -.16, .86, -.19, leader ? 1.33 : .99, member.color);
  b.piece('round', '#52666b', [.55, .035, .21], [0, .873, .38]);
  b.piece('round', '#35464b', [.10, .05, .15], [.41, .88, .38]);
  const { left, right } = deskAccessories(member.id);
  const x = -w / 2 + .28;
  switch (left) {
    case 'succulent':
      b.piece('pot', '#be8064', [.28, .20, .28], [x, .955, .12]);
      b.piece('drum', '#62564a', [.235, .02, .235], [x, 1.057, .12]);
      for (let i = 0; i < 7; i++) {
        const a = Math.PI * 2 * i / 7;
        b.piece('leaf', i % 2 ? '#7a9a73' : '#558779', [.11, .26, .12],
          [x + .075 * Math.sin(a), 1.15, .12 + .075 * Math.cos(a)], [0, a - Math.PI / 2, -.70]);
      }
      break;
    case 'wafer':
      b.piece('round', ink, [.32, .055, .20], [x, .884, .12]);
      b.piece('drum', '#82a6a8', [.30, .035, .30], [x, 1.035, .13], [1.34, 0, 0]);
      for (const offset of [-.065, 0, .065]) {
        b.piece('box', '#b6c7ad', [.012, .20, .014], [x + offset, 1.044, .146], [-.23, 0, 0]);
      }
      break;
    case 'pens':
      b.piece('pot', member.color, [.21, .19, .21], [x, .95, .10]);
      for (const [i, color] of [ink, brass, '#a57361'].entries()) {
        b.piece('drum', color, [.031, .24, .031], [x + (i - 1) * .045, 1.08, .10], [0, 0, (i - 1) * -.16]);
      }
      break;
    case 'mug':
      b.piece('drum', cream, [.20, .20, .20], [x, .955, .20]);
      b.piece('drum', '#644c39', [.16, .012, .16], [x, 1.056, .20]);
      b.piece('round', cream, [.105, .12, .062], [x + .11, .97, .20]);
      break;
    case 'notebook':
      b.piece('round', '#507c76', [.37, .048, .46], [x, .882, .13], [0, -.09, 0]);
      b.piece('box', '#ebddbc', [.33, .032, .42], [x, .92, .13], [0, -.09, 0]);
      b.piece('box', brass, [.025, .024, .33], [x + .055, .947, .14], [0, -.28, 0]);
      break;
  }
  const rx = w / 2 - .25;
  if (right === 'monitor') {
    screenStand(b, rx - .13, .86, -.16, .61, member.color);
  } else if (right === 'trays') {
    for (const y of [.875, .985]) {
      b.piece('round', '#62777c', [.44, .04, .42], [rx, y, -.05]);
      b.piece('box', cream, [.35, .045, .36], [rx, y + .04, -.03]);
      for (const side of [-1, 1]) b.piece('box', trim, [.025, .08, .42], [rx + side * .20, y + .05, -.05]);
    }
  } else {
    b.piece('drum', brass, [.27, .045, .27], [rx, .86, -.2]);
    b.piece('drum', ink, [.036, .37, .036], [rx, 1.055, -.2]);
    b.piece('box', brass, [.31, .037, .04], [rx - .13, 1.24, -.2], [0, 0, -.12]);
    b.piece('pot', member.color, [.25, .14, .25], [rx - .27, 1.17, -.2], [Math.PI, 0, 0]);
    b.piece('lamp', '#ffeac2', [.22, .02, .22], [rx - .27, 1.095, -.2]);
  }
}

function meetingTable(b: FurnitureBatch) {
  for (const z of [-.89, .89]) {
    b.piece('round', '#60726f', [1.28, .70, .29], [0, .37, z]);
    b.piece('round', ink, [1.48, .07, .44], [0, .07, z]);
  }
  b.piece('round', '#8b6a50', [2.05, .14, 3.12], [0, .77, 0]);
  b.piece('round', '#cba57e', [2.05, .07, 3.12], [0, .845, 0]);
  b.piece('round', ink, [.19, .023, .46], [0, .893, 0]);
  for (const [x, z] of [[-.62, -.91], [.61, .77]]) {
    b.piece('box', '#294b57', [.39, .034, .47], [x, .90, z], [0, .12, 0]);
    b.piece('box', '#7eaaa2', [.29, .01, .32], [x, .923, z], [0, .12, 0]);
  }
}

function sofa(b: FurnitureBatch) {
  b.piece('round', '#574c40', [4.05, .19, 1.02], [0, .15, 0]);
  b.piece('round', '#31554e', [4.16, .40, 1.14], [0, .34, 0]);
  b.piece('round', '#496f63', [4.14, .62, .26], [0, .69, -.44], [-.10, 0, 0]);
  for (const x of [-1.23, 0, 1.23]) {
    b.piece('round', '#679182', [1.18, .25, .84], [x, .57, .08]);
    b.piece('round', '#588171', [1.19, .48, .23], [x, .82, -.28], [-.13, 0, 0]);
  }
  for (const side of [-1, 1]) {
    b.piece('round', '#486f63', [.23, .44, 1.13], [side * 1.95, .62, 0]);
    b.piece('round', side > 0 ? '#b67e5d' : '#c9bc94', [.46, .45, .18], [side * 1.47, .81, -.10], [-.21, .05, side * .19]);
  }
}

function teaBar(b: FurnitureBatch) {
  b.piece('box', '#78664d', [4.43, .13, .94], [0, .10, 0]);
  b.piece('round', '#bfa17e', [4.50, .78, .99], [0, .53, 0]);
  b.piece('round', '#e2decb', [4.52, .105, 1.04], [0, .96, 0]);
  for (const x of [-1.57, -.55, .50, 1.56]) {
    b.piece('box', '#a78463', [.92, .66, .035], [x, .51, .51]);
    b.piece('box', ink, [.25, .034, .06], [x, .73, .54]);
  }
  // Espresso machine, group head, drip tray and two cups.
  b.piece('round', ink, [.89, .70, .59], [-1.23, 1.36, -.07]);
  b.piece('round', '#84928c', [.75, .20, .61], [-1.23, 1.67, -.04]);
  b.piece('box', cream, [.39, .045, .12], [-1.23, 1.53, .27]);
  b.piece('box', '#172e32', [.67, .37, .11], [-1.23, 1.29, .23]);
  b.piece('round', '#aeb8ad', [.72, .04, .33], [-1.23, 1.095, .33]);
  for (const x of [-1.40, -1.06]) b.piece('drum', cream, [.18, .14, .18], [x, 1.19, .31]);
  b.piece('round', '#e0e7db', [.61, .75, .57], [1.42, 1.39, -.06]);
  b.piece('box', ink, [.36, .25, .05], [1.42, 1.40, .23]);
  b.piece('drum', '#557e94', [.34, .12, .34], [1.42, 1.82, -.06]);
  b.piece('pot', '#83abb4', [.49, .52, .49], [1.42, 2.06, -.06]);
  b.piece('drum', '#9ebec4', [.48, .06, .48], [1.42, 2.32, -.06]);
  plant(b, .23, 1.02, -.12, .36);
}

function coffeeTable(b: FurnitureBatch) {
  b.piece('drum', '#566359', [.62, .08, .62], [0, .075, 0]);
  b.piece('drum', brass, [.17, .47, .17], [0, .29, 0]);
  b.piece('drum', timber, [1.36, .10, 1.36], [0, .55, 0]);
  b.piece('box', '#bec7ad', [.38, .032, .49], [-.16, .62, .07], [0, .13, 0]);
  b.piece('drum', '#f3ebd4', [.18, .16, .18], [.24, .69, -.12]);
  b.piece('drum', '#594636', [.14, .012, .14], [.24, .777, -.12]);
}

function reception(b: FurnitureBatch) {
  b.piece('round', '#645b4d', [3.04, .16, 1.11], [0, .12, 0]);
  b.piece('round', teal, [3.12, .87, 1.17], [0, .64, 0]);
  for (let i = 0; i < 17; i++) b.piece('round', '#b39570', [.072, .75, .09], [-1.42 + i * .12, .64, .58]);
  b.piece('round', '#e1d4b7', [3.16, .13, 1.25], [0, 1.12, 0]);
  screenStand(b, -.67, 1.19, -.12, .86, '#77b4a5');
  plant(b, 1.12, 1.19, 0, .40);
}

type Seat = { pose: Position; yaw: number };

/** Use the GLB's measured seat plane for every reading, typing and meeting chair. */
function chairs(scene: THREE.Scene, asset: string, seats: Seat[]) {
  const batch = new THREE.Group();
  scene.add(batch);
  const transform = new THREE.Object3D();
  const placements = seats.map(({ pose, yaw }) => {
    // Source seat centre is at +.116 Z. Its scaled centre belongs .08 in front of the hips.
    transform.position.set(pose[0] - .107 * Math.sin(yaw), 0, pose[2] - .107 * Math.cos(yaw));
    transform.rotation.set(0, yaw, 0);
    transform.scale.set(1.89, .877, 1.61);
    transform.updateMatrix();
    return transform.matrix.clone();
  });
  function instance(model: THREE.Object3D) {
    for (const old of batch.children) if (old instanceof THREE.InstancedMesh) old.dispose();
    batch.clear();
    model.updateWorldMatrix(true, true);
    model.traverse(part => {
      if (!(part instanceof THREE.Mesh)) return;
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, seats.length);
      placements.forEach((matrix, i) => mesh.setMatrixAt(i, matrix.clone().multiply(part.matrixWorld)));
      mesh.castShadow = mesh.receiveShadow = true;
      batch.add(mesh);
    });
  }
  const fallback = new THREE.Group();
  box(fallback, ink, [.105, .34, .105], [0, .17, .04]);
  box(fallback, teal, [.465, .08, .31], [0, .348, .116]);
  box(fallback, teal, [.465, .43, .07], [0, .57, -.08]);
  instance(fallback);
  new Asset({ asset }, fallback, instance);
}

function meetingScreen(scene: THREE.Object3D, b: FurnitureBatch, position: Position, yaw: number, params?: PropParams) {
  const root = at(scene, position);
  root.rotation.y = yaw;
  root.scale.set(...propScale(params?.scale));
  b.piece('round', ink, [5.15, 2.30, .20], [0, 1.83, 0]);
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 324;
  const ctx = canvas.getContext('2d')!;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(4.99, 2.13), new THREE.MeshBasicMaterial({ map }));
  panel.position.set(0, 1.83, .113);
  root.add(panel);
  let prev = '', lastText = '', lastTone = '';
  const draw = (message: string, tone = '') => {
    const signature = message + '|' + tone;
    if (prev === signature) return;
    prev = signature;
    lastText = message;
    lastTone = tone;
    const color = message.includes('데이터 이상') || tone === 'warning' ? '#f2bf69' :
      message.includes('이상 확인') || tone === 'error' ? '#ff9e80' : params?.accent ?? '#8bdbc5';
    ctx.fillStyle = params?.colors?.['#203e48'] ?? '#203e48';
    ctx.fillRect(0, 0, 800, 324);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 12, 324);
    ctx.fillStyle = '#d6e5de';
    ctx.font = '600 39px "IBM Plex Sans KR", sans-serif';
    ctx.fillText(params?.label ?? '회의실   /   REVIEW', 42, 67);
    ctx.fillStyle = '#52716f';
    ctx.fillRect(43, 81, 707, 3);
    ctx.fillStyle = message ? color : '#d6e4da';
    ctx.font = '700 152px "IBM Plex Sans KR", sans-serif';
    ctx.fillText(message || '회의 대기', 42, 258, 710);
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i === 0 ? color : '#577572';
      ctx.fillRect(44 + i * 36, 289, 22, 5);
    }
    map.needsUpdate = true;
  };
  draw('');
  void document.fonts.ready.then(() => {
    prev = '';
    draw(lastText, lastTone);
  });
  return draw;
}

// Local front-face anchors on the authored models. Signs inherit their mount's scale and yaw.
const plaqueAnchors = {
  chartBoard: [1.82, 2.00, .105], staffLockers: [1.60, 2.02, .365], vendingMachine: [.98, 1.87, .471],
} as const;

function furniture(parent: THREE.Object3D, b: FurnitureBatch, models: OfficeFurnitureModels,
  spec: PropSpec, position: Position, yaw: number, label = '') {
  const { type, params } = spec;
  if (isFurnitureModel(type)) {
    const mount = at(parent, position);
    mount.rotation.y = yaw;
    void models.add(mount, type, params).catch(error => console.warn(type + ' 가구 GLB 로드 실패', error));
    if (params?.label && (type === 'chartBoard' || type === 'staffLockers' || type === 'vendingMachine')) {
      const [width, y, z] = plaqueAnchors[type];
      sign(mount, width, .16, 0, y, z, '#365751', '#fff9e5', params.label, 0);
    }
    return;
  }
  b.place(position, yaw, params);
  switch (type) {
    case 'waferPrint': {
      const mount = at(parent, position);
      mount.rotation.y = yaw;
      buildWaferPrint(mount, params);
      break;
    }
    case 'sofa': sofa(b); break;
    case 'tea': teaBar(b); break;
    case 'plant': plant(b); break;
    case 'coffeeTable': coffeeTable(b); break;
    case 'meetingTable': meetingTable(b); break;
    case 'reception': reception(b); break;
    case 'screen': return meetingScreen(parent, b, position, yaw, params);
    case 'workstation':
      workstation(b, { id: 'workstation', label, badge: label, desk: position, color: params?.accent ?? teal }, false);
      break;
    case 'desk':
    case 'wallMonitor':
    case 'glb': {
      const root = at(parent, position);
      root.rotation.y = yaw;
      if (type === 'desk') desk(root, 2.4, params?.accent);
      if (type === 'wallMonitor') {
        const accent = params?.accent ?? '#61c4af';
        box(root, '#263e49', [2.46, 1.36, .15], [0, 1.57, 0]);
        box(root, '#214950', [2.31, 1.21, .035], [0, 1.57, .088]);
        box(root, accent, [2.30, .06, .04], [0, 2.13, .11]);
        sign(root, 2.19, .32, 0, 1.91, .115, '', '#e8faf1', params?.label ?? label);
        for (const y of [1.30, 1.49, 1.68]) box(root, '#38646a', [2.03, .012, .014], [0, y, .115]);
        for (const [i, height] of [.15, .29, .22, .40, .32, .46, .38, .49].entries()) {
          box(root, accent, [.15, height, .016], [-.91 + i * .26, 1.24 + height / 2, .12]);
        }
      }
      if (type === 'glb') {
        const model = new Asset({ asset: params?.asset }, new THREE.Group(),
          object => configureProp(object, { colors: params?.colors }));
        root.add(model.object);
      }
      configureProp(root, params);
      break;
    }
  }
}

export function buildFurnitureProp(root: THREE.Group, spec: PropSpec, label: string, models: OfficeFurnitureModels) {
  const batch = new FurnitureBatch();
  furniture(root, batch, models, spec, [0, 0, 0], 0, label);
  batch.finish(root);
}

function floorSign(scene: THREE.Scene, label: string, x: number, z: number, width: number, color: string) {
  const root = at(scene, [x, .48, z]);
  sign(root, width, .90, 0, 0, 0, color, '#fbf5df', label);
  return root;
}

export function buildOfficeInterior(scene: THREE.Scene, manifest: Manifest, models: OfficeFurnitureModels, meetingMembers: string[]) {
  const { layout, navigation } = manifest.office;
  const b = new FurnitureBatch();
  floor(scene, layout, manifest.office.bounds ?? officeFloor);
  officeLights(scene, layout);
  const walls = layout.walls.map(wall => {
    const root = new THREE.Group();
    const frames = new FurnitureBatch();
    glazing(root, frames, wall.bounds, wall.kind);
    frames.finish(root);
    scene.add(root);
    return cutawayWall(root);
  });
  const opening = navigation.nodes['meeting-door'];
  const northJamb = layout.walls.find(wall => wall.id === 'meeting-east-north');
  const southJamb = layout.walls.find(wall => wall.id === 'meeting-east-south');
  if (opening && northJamb && southJamb) {
    b.place(opening);
    const jambs = [northJamb.bounds[3] - opening[2], southJamb.bounds[1] - opening[2]];
    for (const z of jambs) b.piece('box', '#547773', [.16, 2.99, .10], [0, 1.495, z]);
    b.piece('box', '#506965', [.16, .12, jambs[1] - jambs[0]], [0, 3.0, (jambs[0] + jambs[1]) / 2]);
    b.piece('round', '#d1b078', [.21, .34, .08], [0, 1.01, jambs[1]]);
  }
  let setVerdict: (message: string, tone?: string) => void = () => {};
  const seats: Seat[] = [];
  const screensavers = new Map<string, THREE.Group>();
  function screensaver(spot: string, position: Position, yaw: number, leader: boolean, params?: PropParams) {
    const mount = at(scene, position);
    mount.rotation.y = yaw;
    mount.scale.set(...propScale(params?.scale));
    const x = leader ? -.17 : -.16;
    sign(mount, (leader ? 1.33 : .99) - .09, .48, x, 1.39, -.12, '#284953', '#bdd0c9', '작업 중', 0);
    screensavers.set(spot, mount);
  }
  const plates: THREE.Object3D[] = [];
  const deskPlates = new Map<string, (name: string) => void>();
  function nameplate(id: string, position: Position, yaw: number, accent: string, params?: PropParams) {
    const base = at(scene, position);
    base.scale.set(...propScale(params?.scale));
    const alongBench = Math.abs(Math.sin(yaw)) > .5;
    const plateW = alongBench ? 1.08 : 1.72;
    const plateZ = alongBench ? 1.20 : .55;
    const plate = at(base, [0, .86, plateZ]);
    plates.push(plate);
    box(plate, accent, [plateW, .29, .06], [0, 0, 0]);
    const setText = sign(plate, plateW - .04, .26, 0, .01, .036, '', '#fff9e8', '', 0);
    deskPlates.set(id, name => setText(params?.label ?? name));
    configureProp(base, { colors: params?.colors });
  }
  for (const item of layout.furniture) {
    const update = furniture(scene, b, models, item.prop, item.position, item.yaw);
    if (item.prop.type === 'sofa') loungeRug(scene, item.position, item.yaw);
    if (update) setVerdict = update;
    if (item.prop.type === 'workstation' || item.prop.type === 'desk') {
      nameplate(item.id, item.position, item.yaw, item.prop.params?.accent ?? teal, item.prop.params);
      const spot = itemSpotId(item.id);
      if (item.prop.type === 'workstation') screensaver(spot, item.position, item.yaw, false, item.prop.params);
      if (navigation.nodes[spot]) seats.push({ pose: navigation.nodes[spot], yaw: navigation.facing[spot] ?? Math.PI + item.yaw });
    }
  }
  for (const member of manifest.team?.members ?? []) {
    const yaw = layout.deskYaw[member.id] ?? 0;
    const params = member.desk_prop?.params;
    const accent = params?.accent ?? member.color;
    b.place(member.desk, yaw, params);
    workstation(b, { ...member, color: accent }, member.id === 'leader');
    nameplate('desk-' + member.id, member.desk, yaw, accent, params);
    const key = 'home-' + member.id;
    screensaver(key, member.desk, yaw, member.id === 'leader', params);
    seats.push({ pose: navigation.nodes[key], yaw: navigation.facing[key] ?? Math.PI });
  }
  for (const id of meetingMembers) {
    const key = 'meeting-'+id;
    if (navigation.nodes[key]) seats.push({pose:navigation.nodes[key],yaw:navigation.facing[key] ?? 0});
  }
  // Two spare chairs at the rear are part of the table footprint.
  const table = layout.furniture.find(item => item.prop.type === 'meetingTable');
  if (table) {
    const [x, , z] = table.position;
    const scale = propScale(table.prop.params?.scale);
    const sin = Math.sin(table.yaw), cos = Math.cos(table.yaw);
    for (const side of [-1, 1]) {
      const along = side * .64 * scale[0], depth = -1.56 * scale[2] - .58;
      seats.push({ pose: [x + along * cos + depth * sin, 0, z - along * sin + depth * cos], yaw: table.yaw });
    }
  }
  for (const station of manifest.stations) {
    const type = station.prop.type;
    if (!hasStationSeat(type)) continue;
    const node = station.spot;
    const yaw = typeof node === 'string' ? navigation.facing[node] ?? Math.PI : Math.PI + (station.yaw ?? 0);
    const pose = typeof node === 'string' ? navigation.nodes[node] : node;
    seats.push({ pose, yaw });
    if (type === 'catalogShelf' || type === 'libraryShelf') {
      b.place(pose, yaw);
      b.piece('round', timber, [1.44, .08, .52], [0, .815, .68]);
      for (const x of [-.62, .62]) b.piece('box', trim, [.065, .78, .26], [x, .39, .72]);
      b.place([pose[0] + .83 * Math.sin(yaw), 0, pose[2] + .83 * Math.cos(yaw)], yaw + Math.PI);
      screenStand(b, 0, .855, 0, .84, '#82b5a8');
    }
  }
  chairs(scene, layout.chairAsset, seats);
  // Room nameplates occupy the open front edge of their finish.
  for (const [id, room] of Object.entries(layout.rooms)) {
    const [left, , right, bottom] = room.bounds;
    const width = Math.min(right - left, id === 'archive' ? 2.94 : id === 'lounge' ? 3.45 : 4.2);
    const x = id === 'archive' ? right - width / 2 - .54 : (left + right) / 2;
    const plate = floorSign(scene, room.label, x, bottom - .63, width, id === 'lounge' ? '#385f58' : '#3f5958');
    plate.userData.editKey = 'room:'+id;
    plates.push(plate);
  }
  b.finish(scene);
  return {
    plates,
    walls,
    setVerdict,
    setOccupiedScreens(spots: ReadonlySet<string>) {
      for (const [spot, mount] of screensavers) mount.visible = !spots.has(spot);
    },
    setDeskNames(names: ReadonlyMap<string, string>) {
      for (const [id, setName] of deskPlates) setName(names.get(id) ?? '빈 자리');
    },
  };
}
