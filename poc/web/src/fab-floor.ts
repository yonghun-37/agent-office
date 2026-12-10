import * as THREE from 'three';
import { sign } from './fab';
import { at } from './office-props';
import { officeFloor, originalFabFloor, packagingLinks } from './office-layout';
import type { Manifest, Position } from './types';

export function buildFabFloor(scene: THREE.Scene, manifest: Manifest) {
  const fab = manifest.cleanroom.bounds ?? originalFabFloor;
  const [west, north, east, south] = fab;
  const width = east - west, depth = south - north;
  const midX = (east + west) / 2, midZ = (south + north) / 2;
  const pieces: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const transform = new THREE.Object3D();
  function piece(color: string, size: Position, center: Position, yaw = 0) {
    transform.position.set(...center);
    transform.scale.set(...size);
    transform.rotation.y = yaw;
    transform.updateMatrix();
    pieces.push({ matrix: transform.matrix.clone(), color: new THREE.Color(color) });
  }
  for (const [left, top, right, bottom] of [manifest.office.bounds ?? officeFloor, fab]) {
    piece('#a7b9bf', [right - left, .44, bottom - top], [(left + right) / 2, -.40, (top + bottom) / 2]);
  }
  piece('#d3e1e4', [width, .20, depth - .20], [midX, -.105, midZ]);
  piece('#a9bec6', [width, .72, .20], [midX, .35, north + .15]);
  piece('#dbe9e8', [width, .08, .24], [midX, .74, north + .15]);

  const grid: number[] = [];
  for (let x = west; x < east; x += 2) grid.push(x, .004, north + .1, x, .004, south - .1);
  for (let z = north + .1; z < south; z += 2) grid.push(west, .004, z, east, .004, z);
  scene.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position',
    new THREE.Float32BufferAttribute(grid, 3)), new THREE.LineBasicMaterial({ color: '#627d87', transparent: true, opacity: .17 })));

  // Process order is authored in the manifest. Paint links and chevrons between
  // cells so the return leg of the packaging line can be read from either end.
  const cells = manifest.cleanroom.equipment ?? [];
  const flowPaint = '#ac8549';
  for (const [from, to] of packagingLinks(cells)) {
    const [ax,,az] = from.position, [bx,,bz] = to.position;
    const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
    if (length < .01) continue;
    const x = (ax + bx) / 2, z = (az + bz) / 2;
    const yaw = Math.atan2(dx, dz);
    piece(flowPaint, [.075, .008, length], [x, .010, z], yaw);
    for (const side of [-1, 1]) {
      piece(flowPaint, [.11, .010, .73],
        [x + side * .20 * dz / length, .013, z - side * .20 * dx / length], yaw - side * .62);
    }
  }

  // Equipment pads and the inset service grilles share the floor's single opaque draw.
  const pads = new Set([...(manifest.cleanroom.instruments ?? []).map(item => 'instrument-' + item.id),
    ...cells.map(item => item.id)]);
  for (const obstacle of manifest.office.navigation.obstacles) {
    if (!pads.has(obstacle.id)) continue;
    const [left, top, right, bottom] = obstacle.bounds;
    const x = (right + left) / 2, z = (bottom + top) / 2;
    piece('#b6cacc', [right - left + .35, .025, bottom - top + .35], [x, .012, z]);
    for (const side of [-1, 1]) {
      const tip = side < 0 ? left : right;
      piece('#618b90', [.58, .015, .09], [tip - side * .16, .032, bottom + .12]);
      piece('#618b90', [.09, .015, .44], [tip + side * .10, .032, bottom - .06]);
    }
    const gratingZ = bottom + .45;
    piece('#afc1c5', [1.1, .012, .30], [right - .48, .009, gratingZ]);
    for (let i = 0; i < 7; i++) {
      piece('#80999e', [.055, .012, .22], [right - .88 + i * .13, .018, gratingZ]);
    }
  }

  const airZ = manifest.airlock.position[2];
  const glassMaterial = new THREE.MeshStandardMaterial({ color: '#91afb8', roughness: .75, transparent: true,
    opacity: .28, depthWrite: false });
  for (const [start, end] of [[north + .12, airZ - 1.84], [airZ + 1.84, south - .12]]) {
    const z = (start + end) / 2, length = end - start;
    piece('#8b999e', [.24, .25, length], [west, .13, z]);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(.09, 1.56, length), glassMaterial);
    glass.position.set(west, 1.03, z);
    scene.add(glass);
    piece('#98aaaf', [.14, .06, length], [west, 1.82, z]);
    for (let postZ = start; postZ <= end; postZ += 3) piece('#86989c', [.13, 1.65, .10], [west, .96, postZ]);
  }
  piece('#f4c542', [4.38, .047, 3.68], [west, .039, airZ]);
  for (const x of [-3.16, -2.74, 2.74, 3.16]) {
    for (const side of [-1, 1]) piece('#af8934', [.33, .02, .065], [west + x, .024, airZ + side * .09], side * .58);
  }

  const batch = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial(), pieces.length);
  pieces.forEach(({ matrix, color }, i) => {
    batch.setMatrixAt(i, matrix);
    batch.setColorAt(i, color);
  });
  batch.castShadow = batch.receiveShadow = true;
  scene.add(batch);
  const section = at(scene, [midX, .09, south - .27]);
  section.rotation.x = -.60;
  sign(section, 5.4, .87, 0, .30, 0, '#537779', '#f2faf7', manifest.cleanroom.label);
}
