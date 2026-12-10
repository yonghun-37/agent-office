import { Plane, Raycaster, Vector2, Vector3 } from 'three';
import type { OrthographicCamera } from 'three';
import { stationPosition } from './manifest';
import { officeFloor, originalFabFloor, type Bounds } from './office-layout';
import type { Manifest, Position } from './types';

const grid = '#e6f4f7a0';
const route = '#33eddb';
const outline = '#8ccbff';
const stationColor = '#ffd36a';

export class LayoutDebug {
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private coordinates = document.createElement('output');
  private projection = new Vector3();
  private hit = new Vector3();
  private pointer?: Vector2;
  private camera?: OrthographicCamera;
  private ray = new Raycaster();
  private floor = new Plane(new Vector3(0, 1, 0));
  private width = 0;
  private height = 0;

  constructor(viewport: HTMLElement, private manifest: Manifest) {
    this.canvas.className = 'layout-debug';
    this.canvas.setAttribute('aria-hidden', 'true');
    const legend = document.createElement('div');
    legend.className = 'layout-debug-legend';
    legend.textContent = 'LAYOUT · 2 m 격자 · 파랑 구역 · 청록 경로 · 노랑 스테이션';
    this.coordinates.textContent = '[x, y, z] · m';
    legend.append(this.coordinates);
    viewport.append(this.canvas, legend);
    viewport.addEventListener('pointermove', event => {
      const rect = viewport.getBoundingClientRect();
      this.pointer = new Vector2((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
    });
    viewport.addEventListener('pointerleave', () => {
      this.pointer = undefined;
      this.coordinates.textContent = '[x, y, z] · m';
    });
  }

  setManifest(manifest: Manifest) { this.manifest = manifest; }

  resize(width: number, height: number, ratio: number) {
    this.width = width;
    this.height = height;
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  private project([x, y, z]: Position) {
    const point = this.projection.set(x, y, z).project(this.camera!);
    return [(point.x + 1) * this.width / 2, (1 - point.y) * this.height / 2] as const;
  }

  private polyline(points: Position[], color: string, width: number) {
    const ctx = this.ctx;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(...this.project(points[0]));
    for (const point of points.slice(1)) ctx.lineTo(...this.project(point));
    ctx.stroke();
  }

  private bounds([left, north, right, south]: Bounds, color: string, width: number) {
    this.polyline([[left, 0, north], [right, 0, north], [right, 0, south],
      [left, 0, south], [left, 0, north]], color, width);
  }

  private tag(text: string, at: Position, color: string) {
    const [x, y] = this.project(at);
    const ctx = this.ctx;
    const width = ctx.measureText(text).width + 8;
    ctx.fillStyle = '#102732ef';
    ctx.fillRect(x - width / 2, y - 15, width, 15);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y - 4);
  }

  draw(camera: OrthographicCamera) {
    this.camera = camera;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.font = '11px ui-monospace, monospace';
    ctx.textAlign = 'center';
    const fab = this.manifest.cleanroom.bounds ?? originalFabFloor;
    const office = this.manifest.office.bounds ?? officeFloor;
    const west = office[0], east = fab[2];
    const north = Math.min(office[1], fab[1]), south = Math.max(office[3], fab[3]);
    for (let x = Math.ceil(west / 2) * 2; x <= east; x += 2) {
      this.polyline([[x, 0, north], [x, 0, south]], grid, 1);
      if (x % 4 === 0) this.tag(`x${x}`, [x, 0, south], '#e6f4f7');
    }
    for (let z = Math.ceil(north / 2) * 2; z <= south; z += 2) {
      this.polyline([[west, 0, z], [east, 0, z]], grid, 1);
      if (z % 4 === 0) this.tag(`z${z}`, [east, 0, z], '#e6f4f7');
    }
    const { layout, navigation } = this.manifest.office;
    for (const [id, room] of Object.entries(layout.rooms)) {
      this.bounds(room.bounds, outline, 2);
      this.tag(id, [room.bounds[0] + .55, 0, room.bounds[3] - .14], outline);
    }
    this.bounds(fab, outline, 2);
    for (const item of this.manifest.cleanroom.instruments ?? []) {
      const envelope = navigation.obstacles.find(o => o.id === 'instrument-' + item.id);
      if (envelope) this.bounds(envelope.bounds, outline, 1.5);
      if (item.spot) this.polyline([item.position, navigation.nodes[item.spot]], stationColor, 2);
      this.tag(item.id, item.position, stationColor);
    }
    for (const [id, zone] of Object.entries(this.manifest.office.zones)) {
      const bounds = navigation.obstacles.find(obstacle => obstacle.id === 'resource-' + id)?.bounds;
      if (bounds) this.bounds(bounds, outline, 1.5);
      if (zone.prop) this.tag(id, zone.position, outline);
    }
    for (const [a, b] of navigation.edges) this.polyline([navigation.nodes[a], navigation.nodes[b]], route, 1.7);
    const fabPath = [navigation.nodes['airlock-entry'], this.manifest.airlock.position, ...this.manifest.cleanroom.operator_path];
    if (!this.manifest.cleanroom.instruments?.length) this.polyline(fabPath, route, 1.7);
    let nearby: [string, Position] | undefined;
    for (const [id, point] of Object.entries(navigation.nodes)) {
      const [x, y] = this.project(point);
      ctx.fillStyle = route;
      ctx.fillRect(x - 2, y - 2, 4, 4);
      if (this.pointer && Math.hypot(x - this.pointer.x * this.width, y - this.pointer.y * this.height) < 7) {
        nearby = [id, point];
      }
    }
    for (const station of this.manifest.stations) {
      const position = stationPosition(this.manifest, station);
      const spot = typeof station.spot === 'string' ? navigation.nodes[station.spot] : station.spot;
      if (this.manifest.cleanroom.instruments?.some(item => item.spot === station.spot)) continue;
      if (station.requires_cleanroom) this.polyline([fabPath.at(-1)!, spot], route, 1.7);
      this.polyline([position, spot], stationColor, 2);
      this.tag(station.id, position, stationColor);
    }
    if (this.pointer) {
      this.ray.setFromCamera(new Vector2(this.pointer.x * 2 - 1, 1 - this.pointer.y * 2), camera);
      if (this.ray.ray.intersectPlane(this.floor, this.hit)) {
        this.coordinates.textContent = `[${this.hit.x.toFixed(2)}, 0, ${this.hit.z.toFixed(2)}] m`;
      }
      if (nearby) this.tag(...nearby, route);
    }
  }
}
