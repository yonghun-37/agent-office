import { Vector3 } from 'three';
import type { OrthographicCamera } from 'three';

const stationFont = '500 11px "IBM Plex Sans KR"';
const lotFont = '600 11px "IBM Plex Sans KR"';
const stationHeight = 19;
const lotHeight = 19;
const gap = 3;
const edge = 4;
const leaderGap = 6;
const shiftStep = 14;

const shortNames: Readonly<Record<string, string>> = {
  '데이터 스토커': '스토커', '용어 키오스크': '용어', '데이터 카탈로그': '카탈로그',
  '문서 라이브러리': '자료실', '구조 분석 테이블': '구조 분석', '근거 보드': '근거',
};

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MapOverlay {
  element: HTMLElement;
  anchor: Vector3;
  rect: Rect;
  offsetX: number;
  above: boolean;
}

export interface MapLabel {
  editKey?: string;
  text: string;
  minPixelsPerUnit?: number;
  shortText?: string;
  button?: HTMLButtonElement;
  display: string;
  status?: 'working' | 'waiting' | 'error';
  withGlyph: boolean;
  feet?: Vector3;
  anchor: Vector3;
  lift: number;
  bodyRadius: number;
  narrowOffset: number;
  color: string;
  depth: number;
  x: number;
  y: number;
  rect: Rect;
  body: Rect;
  placed: boolean;
  visible: boolean;
}

function sortLabels(labels: MapLabel[], key: 'depth' | 'y') {
  for (let i = 1; i < labels.length; i++) {
    const label = labels[i];
    let j = i;
    while (j > 0 && labels[j - 1][key] > label[key]) {
      labels[j] = labels[j - 1];
      j--;
    }
    labels[j] = label;
  }
}

function intersects(x: number, y: number, width: number, height: number, other: Rect) {
  return x < other.x + other.width + gap && x + width + gap > other.x &&
    y < other.y + other.height + gap && y + height + gap > other.y;
}

export class MapLabels {
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private projected = new Vector3();
  private stations: MapLabel[] = [];
  private lots: MapLabel[] = [];
  private overlays: MapOverlay[] = [];
  private overlayLayer = document.createElement('div');
  private placed: Rect[] = [];
  private placedCount = 0;
  private shifts = [0];
  private width = 0;
  private height = 0;
  private narrow = false;
  private night = false;

  constructor(viewport: HTMLElement) {
    this.canvas.className = 'map-labels';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.overlayLayer.className = 'map-labels';
    viewport.append(this.canvas, this.overlayLayer);
    this.ctx.textBaseline = 'middle';
    void document.fonts.ready.then(() => {
      for (const label of [...this.stations, ...this.lots]) label.display = '';
    });
  }

  rename(label: MapLabel, value: string) {
    label.text = value;
    label.shortText = shortNames[value];
  }

  add(text: string, anchor: Vector3, lift = 0, bodyRadius = 0, narrowOffset = 0) {
    const lot = bodyRadius > 0;
    this.ctx.font = lot ? lotFont : stationFont;
    const width = Math.min(196, Math.ceil(this.ctx.measureText(text).width) + (lot ? 12 : 14));
    const label: MapLabel = {
      text, shortText: shortNames[text], display: text, withGlyph: false, anchor, lift, bodyRadius, narrowOffset, color: '#527384', depth: 0, x: 0, y: 0,
      rect: { x: 0, y: 0, width, height: lot ? lotHeight : stationHeight },
      body: { x: 0, y: 0, width: 0, height: 0 }, placed: false,
      visible: true,
    };
    (lot ? this.lots : this.stations).push(label);
    return label;
  }

  attachButton(label: MapLabel, button: HTMLButtonElement) {
    label.button = button;
    this.overlayLayer.append(button);
  }

  editableCenter(key: string) {
    const label = this.stations.find(label => label.editKey === key && label.visible && label.placed);
    if (!label) return;
    const canvas = this.canvas.getBoundingClientRect();
    return { x: canvas.left + label.rect.x + label.rect.width/2, y: canvas.top + label.rect.y + label.rect.height/2 };
  }

  editableAt(x: number, y: number) {
    return this.stations.find(label => {
      const rect = label.rect;
      return label.editKey && label.visible && label.placed && x >= rect.x && y >= rect.y &&
        x <= rect.x + rect.width && y <= rect.y + rect.height;
    })?.editKey;
  }

  remove(label: MapLabel) {
    label.button?.remove();
    const index = this.lots.indexOf(label);
    if (index !== -1) this.lots.splice(index, 1);
  }

  retain(labels: ReadonlySet<MapLabel>, overlays: ReadonlySet<MapOverlay>) {
    this.stations = this.stations.filter(label => labels.has(label));
    this.lots = this.lots.filter(label => labels.has(label));
    for (const overlay of this.overlays) if (!overlays.has(overlay)) overlay.element.remove();
    this.overlays = this.overlays.filter(overlay => overlays.has(overlay));
  }

  removeOverlay(overlay: MapOverlay) {
    overlay.element.remove();
    this.overlays = this.overlays.filter(entry => entry !== overlay);
  }

  overlay(element: HTMLElement, anchor: Vector3, { offsetX = 0, above = false } = {}) {
    const overlay = { element, anchor, offsetX, above, rect: { x: 0, y: 0, width: 0, height: 0 } };
    element.style.visibility = 'hidden';
    this.overlayLayer.append(element);
    this.overlays.push(overlay);
    return overlay;
  }

  resize(width: number, height: number, pixelRatio: number, narrow: boolean) {
    this.width = width;
    this.height = height;
    this.narrow = narrow;
    this.shifts.length = 1;
    for (let offset = shiftStep; offset < width + shiftStep; offset += shiftStep) {
      this.shifts.push(-offset, offset);
    }
    this.canvas.width = Math.round(width * pixelRatio);
    this.canvas.height = Math.round(height * pixelRatio);
    this.ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    this.ctx.textAlign = 'center';
    this.ctx.textBaseline = 'middle';
  }

  private project(label: MapLabel, camera: OrthographicCamera) {
    const pixelsPerUnit = this.width / (camera.right - camera.left);
    const display = (pixelsPerUnit < 24 ? label.shortText : undefined) ?? label.text;
    if (label.display !== display || label.withGlyph !== Boolean(label.status)) {
      label.display = display;
      label.withGlyph = Boolean(label.status);
      this.ctx.font = label.bodyRadius ? lotFont : stationFont;
      label.rect.width = Math.min(190, Math.ceil(this.ctx.measureText(display).width) + (label.withGlyph ? 23 : 12));
    }
    const point = this.projected.copy(label.anchor);
    point.y += label.lift;
    point.project(camera);
    label.x = (point.x + 1) * this.width / 2 + (this.narrow ? label.narrowOffset : 0);
    label.y = (1 - point.y) * this.height / 2;
    label.depth = point.z;
    if (label.bodyRadius > 0) {
      point.copy(label.feet ?? label.anchor).project(camera);
      const footX = (point.x + 1) * this.width / 2;
      const feet = (1 - point.y) * this.height / 2;
      const radius = label.bodyRadius * pixelsPerUnit;
      label.body.x = Math.min(label.x, footX) - radius;
      label.body.y = Math.min(label.y, feet - radius);
      label.body.width = Math.abs(footX - label.x) + radius * 2;
      label.body.height = feet + radius - label.body.y;
    }
  }

  private place(label: MapLabel, lot: boolean) {
    if (label.x < edge || label.x > this.width - edge || label.y < edge || label.y > this.height - edge) {
      label.placed = false;
      return;
    }
    const rect = label.rect;
    const start = Math.max(edge, Math.min(
      this.height - rect.height - edge,
      Math.round(label.y - (lot ? rect.height + leaderGap : rect.height / 2)),
    ));
    const maxX = this.width - rect.width - edge;
    const preferredX = Math.max(edge, Math.min(maxX, Math.round(label.x - rect.width / 2)));
    let best = Infinity;
    for (let y = start; y >= edge && start - y <= best; y = Math.max(edge, y - 5)) {
      for (let i = 0; i < this.shifts.length; i++) {
        const shift = this.shifts[i];
        if (Math.abs(shift) > shiftStep + best / 0.38) break;
        const x = Math.max(edge, Math.min(maxX, preferredX + shift));
        const lateral = Math.abs(x + rect.width / 2 - label.x);
        const leaderX = Math.max(x + 5, Math.min(x + rect.width - 5, label.x));
        const cost = lot
          ? Math.hypot(leaderX - label.x, y + rect.height - label.y) + lateral * 0.38
          : start - y + lateral * 0.48;
        if (cost >= best || this.collides(x, y, rect.width, rect.height)) continue;
        best = cost;
        rect.x = x;
        rect.y = y;
      }
      if (y === edge) break;
    }
    label.placed = best < Infinity;
    if (label.placed) this.placed[this.placedCount++] = rect;
  }

  private collides(x: number, y: number, width: number, height: number) {
    for (let i = 0; i < this.placedCount; i++) {
      if (intersects(x, y, width, height, this.placed[i])) return true;
    }
    for (let i = 0; i < this.lots.length; i++) {
      if ((this.lots[i].visible || this.lots[i].feet) && intersects(x, y, width, height, this.lots[i].body)) return true;
    }
    return false;
  }

  private placeOverlay({ element, anchor, rect, offsetX, above }: MapOverlay, camera: OrthographicCamera) {
    if (element.hidden) return;
    const point = this.projected.copy(anchor).project(camera);
    const anchorX = (point.x + 1) * this.width / 2;
    const anchorY = (1 - point.y) * this.height / 2;
    if (anchorX < 0 || anchorX > this.width || anchorY < 0 || anchorY > this.height) {
      element.style.visibility = 'hidden';
      return;
    }
    rect.width = element.offsetWidth;
    rect.height = element.offsetHeight;
    const maxX = this.width - rect.width - edge;
    const idealY = Math.round(anchorY - rect.height - 8);
    const maxY = Math.min(this.height - rect.height - edge, above ? Math.max(edge, idealY) : Infinity);
    const idealX = Math.round(anchorX - rect.width / 2 + (this.narrow ? 0 : offsetX));
    const x0 = Math.max(edge, Math.min(maxX, idealX));
    const y0 = Math.max(edge, Math.min(maxY, idealY));
    let best = Infinity;
    for (let dy = 0; dy <= Math.max(y0 - edge, maxY - y0) && dy < best; dy += 5) {
      const rows = dy === 0 ? [y0] : [Math.max(edge, y0 - dy), Math.min(maxY, y0 + dy)];
      for (const y of rows) {
        for (const shift of this.shifts) {
          const cost = dy + Math.abs(shift) * 0.68;
          if (cost >= best) break;
          const x = x0 + shift;
          if (x < edge || x > maxX || this.collides(x, y, rect.width, rect.height)) continue;
          best = cost;
          rect.x = x;
          rect.y = y;
          break;
        }
      }
    }
    element.style.visibility = best === Infinity ? 'hidden' : 'visible';
    if (best === Infinity) return;
    this.placed[this.placedCount++] = rect;
    element.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.strokeStyle = this.night ? '#b2d0d8' : '#527384';
    ctx.moveTo(anchorX, anchorY);
    ctx.lineTo(Math.max(rect.x + 7, Math.min(rect.x + rect.width - 7, anchorX)),
      anchorY < rect.y ? rect.y : rect.y + rect.height);
    ctx.stroke();
  }

  private drawChip(label: MapLabel, lot: boolean) {
    if (!label.placed) return;
    const { x, y, width, height } = label.rect;
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.roundRect(x + 0.5, y + 0.5, width - 1, height - 1, lot ? 4 : 3);
    ctx.fillStyle = lot ? '#34454b' : this.night ? '#253849' : '#f6f7f4';
    ctx.fill();
    ctx.strokeStyle = lot ? label.color : this.night ? '#8dabb9' : '#ccd3d3';
    ctx.stroke();
    if (lot) {
      ctx.fillStyle = label.color;
      ctx.fillRect(x + 2, y + 3, 2, height - 6);
    }
    if (label.status) {
      const cx = x + 10, cy = y + height / 2;
      ctx.fillStyle = label.status === 'error' ? '#ff9e86' : label.status === 'waiting' ? '#ffce76' : '#8de2c2';
      if (label.status === 'waiting') {
        ctx.fillRect(cx - 3, cy - 3, 2, 6);
        ctx.fillRect(cx + 1, cy - 3, 2, 6);
      } else if (label.status === 'working') {
        ctx.beginPath();
        ctx.moveTo(cx - 2, cy - 3.5);
        ctx.lineTo(cx + 3.5, cy);
        ctx.lineTo(cx - 2, cy + 3.5);
        ctx.fill();
      } else {
        ctx.fillRect(cx - 1, cy - 4, 2, 5);
        ctx.fillRect(cx - 1, cy + 2, 2, 2);
      }
    }
    ctx.fillStyle = lot || this.night ? '#ffffff' : '#303b3f';
    ctx.fillText(label.display, x + (width + (label.status ? 11 : 0)) / 2, y + height / 2 + 0.5, width - 10);
  }

  draw(camera: OrthographicCamera, night = false) {
    this.night = night;
    const { ctx } = this;
    const scale = this.width / (camera.right - camera.left);
    const stations = this.stations.filter(label => {
      if (label.visible && scale >= (label.minPixelsPerUnit ?? 0)) return true;
      label.placed = false;
      return false;
    });
    const lots = this.lots.filter((label) => label.visible);
    ctx.clearRect(0, 0, this.width, this.height);
    this.placedCount = 0;
    for (const label of this.lots) if (label.visible || label.feet) this.project(label, camera);
    for (let i = 0; i < stations.length; i++) this.project(stations[i], camera);
    for (const overlay of this.overlays) {
      if (overlay.above) this.placeOverlay(overlay, camera);
    }
    sortLabels(stations, 'depth');
    for (let i = 0; i < stations.length; i++) this.place(stations[i], false);
    for (const overlay of this.overlays) {
      if (!overlay.above) this.placeOverlay(overlay, camera);
    }
    const stationCount = this.placedCount;
    sortLabels(lots, 'depth');
    let crowded = false;
    for (let i = 0; i < lots.length; i++) {
      this.place(lots[i], true);
      crowded ||= !lots[i].placed;
    }
    if (crowded) {
      // Give labels near the top edge first choice when space above them is limited.
      this.placedCount = stationCount;
      sortLabels(lots, 'y');
      for (let i = 0; i < lots.length; i++) this.place(lots[i], true);
    }

    for (const label of this.lots) {
      const button = label.button;
      if (!button) continue;
      const body = label.body;
      button.hidden = body.x + body.width < 0 || body.x > this.width || body.y + body.height < 0 || body.y > this.height;
      if (button.hidden) continue;
      button.style.transform = `translate(${Math.round(body.x)}px, ${Math.round(body.y)}px)`;
      button.style.width = Math.ceil(body.width) + 'px';
      button.style.height = Math.ceil(body.height) + 'px';
      const chip = button.firstElementChild as HTMLElement;
      chip.hidden = !label.visible || !label.placed;
      if (!chip.hidden) {
        chip.style.transform = `translate(${Math.round(label.rect.x - body.x)}px, ${Math.round(label.rect.y - body.y)}px)`;
        chip.style.width = label.rect.width + 'px';
        chip.style.height = label.rect.height + 'px';
      }
    }
    ctx.lineWidth = 1;
    for (let i = 0; i < lots.length; i++) {
      const lot = lots[i];
      if (!lot.placed) continue;
      const rect = lot.rect;
      ctx.strokeStyle = this.night ? '#b2d0d8' : '#315263';
      ctx.beginPath();
      ctx.moveTo(lot.x, lot.y);
      ctx.lineTo(Math.max(rect.x + 5, Math.min(rect.x + rect.width - 5, lot.x)), rect.y + rect.height);
      ctx.stroke();
    }

    ctx.font = stationFont;
    for (let i = 0; i < stations.length; i++) this.drawChip(stations[i], false);
    ctx.font = lotFont;
    for (let i = 0; i < lots.length; i++) this.drawChip(lots[i], true);
  }
}
