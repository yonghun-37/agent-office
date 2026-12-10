import { type Box3, MathUtils, OrthographicCamera, Vector2, Vector3 } from 'three';
import { clampCamera, fitCamera, type CameraPose } from './camera-math.ts';

const initial: CameraPose = { zoom: 1, x: 0, y: 0 };
const rad = Math.PI / 180;
const presets = {
  front: { yaw: 0, pitch: Math.atan2(.94, 1.28) },
  iso: { yaw: -45 * rad, pitch: 38 * rad },
  top: { yaw: 0, pitch: 80 * rad },
};
export type CameraPreset = keyof typeof presets;
type ViewState = CameraPose & { yaw: number; pitch: number };
const storageKey = 'agent-office.camera.v1';
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

function readView(): (ViewState & { follow: boolean }) | undefined {
  try {
    const s = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (s && ['x','y','zoom','yaw','pitch'].every(k => Number.isFinite(s[k])) &&
        s.zoom >= 1 && s.zoom <= 4 && s.pitch >= 20 * rad && s.pitch <= 80 * rad)
      return { x: s.x, y: s.y, zoom: s.zoom, yaw: wrap(s.yaw), pitch: s.pitch, follow: s.follow === true };
  } catch { /* Storage can be unavailable in a private or embedded viewer. */ }
}

export class FloorCamera {
  private frame = { width: 1, height: 1 };
  private restored = readView();
  private pose: CameraPose = this.restored ?? { ...initial };
  private yaw = this.restored?.yaw ?? presets.front.yaw;
  private pitch = this.restored?.pitch ?? presets.front.pitch;
  private sight = new Vector3();
  private right = new Vector3();
  private up = new Vector3();
  private origin = new Vector3();
  private relative = new Vector3();
  private distance = 65;
  private bounds: readonly Box3[] = [];
  private aspect = 1;
  private defaultPreset: CameraPreset = 'front';
  private personal = !!this.restored;
  private transition?: { from: ViewState; to: ViewState; elapsed: number };
  private pointers = new Map<number, Vector2>();
  private rotating = false;
  private panEditorFloor = false;
  private follow = this.restored?.follow ?? false;
  editing = false;
  private motion = matchMedia('(prefers-reduced-motion: reduce)');
  private camera: OrthographicCamera;
  private element: HTMLElement;

  constructor(camera: OrthographicCamera, element: HTMLElement) {
    this.camera = camera;
    this.element = element;
    camera.near = 0.1;
    this.orient();
    element.style.touchAction = 'none';
    element.addEventListener('contextmenu', event => event.preventDefault());
    element.addEventListener('wheel', (event) => {
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1);
      this.zoomBy(Math.exp(-Math.max(-500, Math.min(500, delta)) * 0.0025), this.local(event));
    }, { passive: false });

    // Observe touch contacts before an editor handle captures its first finger.
    element.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 && event.button !== 2 || (event.target as Element).closest('button, a, summary, input, select, textarea')) return;
      if (!this.pointers.size) this.panEditorFloor = false;
      const rotate = event.button === 2 || event.altKey;
      if (this.editing && !rotate && event.pointerType !== 'touch') return;
      if (!this.pointers.size) this.rotating = rotate;
      this.pointers.set(event.pointerId, this.local(event));
      const touchEdit = this.editing && event.pointerType === 'touch';
      if (!touchEdit) element.setPointerCapture(event.pointerId);
      if (touchEdit && this.pointers.size === 2) {
        element.dispatchEvent(new Event('cameraorbitstart'));
        for (const id of this.pointers.keys()) element.setPointerCapture(id);
        event.stopImmediatePropagation();
      }
      element.dataset.dragging = 'true';
    }, true);
    // Item and wall handlers consume their drags first. A remaining left drag
    // started on unoccupied floor and can pan the live map.
    element.addEventListener('pointerdown', event => {
      if (!this.editing || event.button !== 0 || event.altKey || this.pointers.size > 1 ||
          (event.target as Element).closest('button, a, summary, input, select, textarea')) return;
      this.panEditorFloor = true;
      this.rotating = false;
      this.pointers.set(event.pointerId,this.local(event));
      element.setPointerCapture(event.pointerId);
      element.dataset.dragging = 'true';
    });
    element.addEventListener('pointermove', (event) => this.movePointer(event));
    const release = (event: PointerEvent) => {
      if (!this.pointers.delete(event.pointerId)) return;
      if (!this.pointers.size) {
        delete element.dataset.dragging;
        if (this.personal) this.save();
      }
    };
    element.addEventListener('lostpointercapture', event => {
      if (event.target === element && !element.hasPointerCapture(event.pointerId)) release(event);
    });
    element.addEventListener('pointercancel', release);
    element.addEventListener('pointerup', release);
    element.addEventListener('keydown', (event) => {
      if (event.target !== element || event.ctrlKey || event.metaKey || event.altKey) return;
      switch (event.key.toLowerCase()) {
        case '+': case '=': this.zoomBy(1.25); break;
        case '-': this.zoomBy(0.8); break;
        case 'home': this.reset(); break;
        case 'arrowleft': this.pan(65, 0); break;
        case 'arrowright': this.pan(-65, 0); break;
        case 'arrowup': this.pan(0, 65); break;
        case 'arrowdown': this.pan(0, -65); break;
        case 'q': this.orbitBy(-15 * rad, 0); break;
        case 'e': this.orbitBy(15 * rad, 0); break;
        case 'r': this.orbitBy(0, 8 * rad); break;
        case 'f': this.orbitBy(0, -8 * rad); break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
    });
  }

  resize(width: number, height: number, bounds: readonly Box3[]) {
    if (!width || !height || !bounds.length) return;
    this.bounds = bounds;
    this.aspect = width / height;
    const extent = bounds[0].clone();
    for (const room of bounds.slice(1)) extent.union(room);
    extent.getCenter(this.origin);
    this.origin.y = 0;
    this.orient();
    this.apply(this.pose);
  }

  private orient() {
    this.sight.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.up.crossVectors(this.sight, this.right);
    if (!this.bounds.length) return;
    const half = new Vector3();
    const projected = (axis: Vector3) => {
      let max = 0;
      for (const box of this.bounds) {
        const offset = box.getCenter(this.relative).sub(this.origin).dot(axis);
        box.getSize(half).multiplyScalar(.5);
        max = Math.max(max, Math.abs(offset) + Math.abs(axis.x) * half.x + Math.abs(axis.y) * half.y + Math.abs(axis.z) * half.z);
      }
      return max;
    };
    this.distance = projected(this.sight) + 12;
    this.camera.far = 2 * this.distance;
    this.frame = fitCamera(this.aspect, projected(this.right), projected(this.up));
  }

  get zoom() { return this.pose.zoom; }
  get following() { return this.follow; }

  get preset(): CameraPreset | undefined {
    return (Object.keys(presets) as CameraPreset[]).find(key => Math.abs(wrap(presets[key].yaw - this.yaw)) < 1e-5 &&
      Math.abs(presets[key].pitch - this.pitch) < 1e-5);
  }

  setDefaultPreset(preset: CameraPreset) {
    if (this.defaultPreset === preset || !Object.hasOwn(presets, preset)) return;
    this.defaultPreset = preset;
    if (!this.personal) this.goTo(preset, false);
  }

  reset() {
    this.personal = false;
    try { localStorage.removeItem(storageKey); } catch { /* Optional local preference. */ }
    this.goTo(this.defaultPreset, false);
  }

  setPreset(preset: CameraPreset) { this.goTo(preset, true); }

  private goTo(preset: CameraPreset, remember: boolean) {
    this.follow = false;
    this.personal = remember;
    const to = { ...initial, ...presets[preset] };
    this.transition = { from: this.state(), to, elapsed: 0 };
    if (remember) this.save(to);
    this.update(this.motion.matches ? 1 : 0);
  }

  private state(): ViewState { return { ...this.pose, yaw: this.yaw, pitch: this.pitch }; }

  private save(state = this.state()) {
    // A drag commits on release. Keyboard, wheel and preset changes survive an immediate reload.
    if (this.pointers.size) return;
    try { localStorage.setItem(storageKey, JSON.stringify({ ...state, follow: this.follow })); } catch { /* Optional local preference. */ }
  }

  private manual() {
    this.personal = true;
    this.follow = false;
    this.transition = undefined;
  }

  setFollow(enabled: boolean) {
    if (this.follow === enabled) return;
    this.personal = true;
    this.follow = enabled;
    this.save();
    this.transition = undefined;
    this.notify();
  }

  zoomBy(factor: number, anchor?: Vector2) {
    this.manual();
    const { zoom, x, y } = this.pose;
    const next = clampCamera({ zoom: zoom * factor, x, y }, this.frame).zoom;
    const scale = 1 / zoom - 1 / next;
    const dx = anchor ? anchor.x / this.element.clientWidth - 0.5 : 0;
    const dy = anchor ? 0.5 - anchor.y / this.element.clientHeight : 0;
    this.apply({ zoom: next, x: x + dx * this.frame.width * scale, y: y + dy * this.frame.height * scale });
    this.save();
    this.notify();
  }

  orbitBy(yaw: number, pitch: number) {
    this.manual();
    // The floor point under the centre of the viewport is the orbit pivot.
    const pivot = this.origin.clone().addScaledVector(this.right, this.pose.x).addScaledVector(this.up, this.pose.y);
    pivot.addScaledVector(this.sight, -pivot.y / this.sight.y);
    this.yaw = wrap(this.yaw + yaw);
    this.pitch = MathUtils.clamp(this.pitch + pitch, 20 * rad, 80 * rad);
    this.orient();
    pivot.sub(this.origin);
    this.apply({ zoom: this.zoom, x: pivot.dot(this.right), y: pivot.dot(this.up) });
    this.save();
    this.notify();
  }

  update(dt: number, active?: Vector3) {
    const transition = this.transition;
    if (transition) {
      const { from, to } = transition;
      transition.elapsed += dt;
      const t = this.motion.matches ? 1 : Math.min(1, transition.elapsed / .35);
      const f = t * t * (3 - 2 * t);
      this.yaw = wrap(from.yaw + wrap(to.yaw - from.yaw) * f);
      this.pitch = MathUtils.lerp(from.pitch, to.pitch, f);
      this.orient();
      this.apply({ zoom: MathUtils.lerp(from.zoom, to.zoom, f), x: from.x * (1 - f), y: from.y * (1 - f) });
      if (t === 1) this.transition = undefined;
      this.notify();
      return;
    }
    if (!this.follow || !active) return;
    const blend = this.motion.matches ? 1 : 1 - Math.exp(-3.2 * dt);
    const offset = this.relative.copy(active).sub(this.origin);
    const detailZoom = Math.max(1.8, 23 * this.frame.width / this.element.clientWidth);
    const target = clampCamera({ zoom: Math.max(detailZoom, this.pose.zoom), x: offset.dot(this.right), y: offset.dot(this.up) }, this.frame);
    const before = Math.round(100 * this.pose.zoom);
    this.apply({
      zoom: MathUtils.lerp(this.pose.zoom, target.zoom, blend),
      x: MathUtils.lerp(this.pose.x, target.x, blend),
      y: MathUtils.lerp(this.pose.y, target.y, blend),
    });
    if (before !== Math.round(100 * this.pose.zoom)) this.notify();
  }

  private apply(pose: CameraPose) {
    this.pose = clampCamera(pose, this.frame);
    const { x, y, zoom } = this.pose;
    const camera = this.camera;
    const target = this.relative.copy(this.origin).addScaledVector(this.right, x).addScaledVector(this.up, y);
    camera.position.copy(target).addScaledVector(this.sight, this.distance);
    camera.lookAt(target);
    camera.left = -this.frame.width / (2 * zoom);
    camera.right = -camera.left;
    camera.top = this.frame.height / (2 * zoom);
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  private local(event: MouseEvent) {
    const rect = this.element.getBoundingClientRect();
    return new Vector2(event.clientX - rect.left, event.clientY - rect.top);
  }

  private movePointer(event: PointerEvent) {
    const previous = this.pointers.get(event.pointerId);
    if (!previous) return;
    const current = this.local(event);
    this.pointers.set(event.pointerId, current);
    const dx = current.x - previous.x, dy = current.y - previous.y;
    if (this.pointers.size === 1) {
      if (this.rotating) this.orbitBy(-dx * .008, dy * .006);
      else if (!this.editing || this.panEditorFloor) this.pan(dx, dy);
    } else if (this.pointers.size === 2) {
      const other = [...this.pointers.values()].find((point) => point !== current)!;
      const before = previous.clone().sub(other), after = current.clone().sub(other);
      if (before.length() < 2 || after.length() < 2) return;
      this.orbitBy(-wrap(after.angle() - before.angle()), dy * .004);
      this.zoomBy(after.length() / before.length(), other.clone().lerp(current, .5));
    }
  }

  private pan(dx: number, dy: number) {
    this.manual();
    const { zoom, x, y } = this.pose;
    this.apply({ zoom, x: x - dx * this.frame.width / (zoom * this.element.clientWidth),
      y: y + dy * this.frame.height / (zoom * this.element.clientHeight) });
    this.save();
    this.notify();
  }

  private notify() {
    this.element.dispatchEvent(new CustomEvent('camerachange', { detail: { zoom: this.zoom, follow: this.follow, preset: this.preset } }));
  }
}
