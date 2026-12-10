import { type Box3, OrthographicCamera, Vector2, Vector3 } from 'three';
import { clampCamera, fitCamera, type CameraPose } from './camera-math.ts';

const initial: CameraPose = { zoom: 1, x: 0, y: 0 };
// Looking along Z keeps the floor grid aligned with the viewport.
const sight = new Vector3(0, 0.94, 1.28).normalize();
const right = new Vector3(0, 1, 0).cross(sight).normalize();
const up = sight.clone().cross(right);

export class FloorCamera {
  private frame = { width: 1, height: 1 };
  private pose = { ...initial };
  private origin = new Vector3();
  private relative = new Vector3();
  private distance = 65;
  private pointers = new Map<number, Vector2>();
  private follow = false;
  editing = false;
  private defaultFraming = true;
  private motion = matchMedia('(prefers-reduced-motion: reduce)');

  private camera: OrthographicCamera;
  private element: HTMLElement;

  constructor(camera: OrthographicCamera, element: HTMLElement) {
    this.camera = camera;
    this.element = element;
    camera.near = 0.1;
    camera.far = 160;
    camera.position.copy(sight).multiplyScalar(65);
    camera.lookAt(0, 0, 0);
    element.style.touchAction = 'none';
    element.addEventListener('wheel', (event) => {
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1);
      this.zoomBy(Math.exp(-Math.max(-500, Math.min(500, delta)) * 0.0025), this.local(event));
    }, { passive: false });

    element.addEventListener('pointerdown', (event) => {
      if (this.editing || event.button !== 0 || (event.target as Element).closest('button, a, summary')) return;
      element.setPointerCapture(event.pointerId);
      this.pointers.set(event.pointerId, this.local(event));
      element.dataset.dragging = 'true';
    });
    element.addEventListener('pointermove', (event) => this.movePointer(event));
    const release = (event: PointerEvent) => {
      this.pointers.delete(event.pointerId);
      if (!this.pointers.size) delete element.dataset.dragging;
    };
    element.addEventListener('lostpointercapture', release);
    element.addEventListener('pointercancel', release);
    element.addEventListener('pointerup', release);
    element.addEventListener('keydown', (event) => {
      if (event.target !== element || event.ctrlKey || event.metaKey || event.altKey) return;
      switch (event.key) {
        case '+': case '=': this.zoomBy(1.25); break;
        case '-': this.zoomBy(0.8); break;
        case 'Home': this.reset(); break;
        case 'ArrowLeft': this.pan(65, 0); break;
        case 'ArrowRight': this.pan(-65, 0); break;
        case 'ArrowUp': this.pan(0, 65); break;
        case 'ArrowDown': this.pan(0, -65); break;
        default: return;
      }
      event.preventDefault();
    });
  }

  resize(width: number, height: number, bounds: readonly Box3[]) {
    const center = new Vector3();
    const half = new Vector3();
    const projected = (axis: Vector3) => {
      let min = Infinity;
      let max = -Infinity;
      for (const box of bounds) {
        const middle = box.getCenter(center).dot(axis);
        box.getSize(half).multiplyScalar(0.5);
        const extent = Math.abs(axis.x) * half.x + Math.abs(axis.y) * half.y + Math.abs(axis.z) * half.z;
        min = Math.min(min, middle - extent);
        max = Math.max(max, middle + extent);
      }
      return { center: (min + max) / 2, half: (max - min) / 2 };
    };
    const horizontal = projected(right);
    const vertical = projected(up);
    const depth = projected(sight);
    this.distance = depth.half + 12;
    this.camera.far = this.distance + depth.half + 12;
    this.origin.copy(right).multiplyScalar(horizontal.center).addScaledVector(up, vertical.center)
      .addScaledVector(sight, depth.center);
    this.frame = fitCamera(width / height, horizontal.half, vertical.half);
    if (this.defaultFraming) {
      // Keep people readable at the desks and instrument banks when chat occupies a column.
      const zoom = width < 720 ? 1 : Math.min(1.28, Math.max(1, 16.8 * this.frame.width / width));
      this.apply({ zoom, x: this.frame.width * (1 - 1 / zoom) * .12, y: 0 });
      this.notify();
      return;
    }
    this.apply(this.pose);
  }

  get zoom() {
    return this.pose.zoom;
  }

  reset() {
    this.defaultFraming = false;
    this.follow = false;
    this.apply(initial);
    this.notify();
  }

  setFollow(enabled: boolean) {
    this.defaultFraming = false;
    this.follow = enabled;
    this.notify();
  }

  zoomBy(factor: number, anchor?: Vector2) {
    this.defaultFraming = false;
    this.follow = false;
    const { zoom, x, y } = this.pose;
    const next = clampCamera({ zoom: zoom * factor, x, y }, this.frame).zoom;
    // Preserve the scene point under the pointer while zooming.
    const scale = 1 / zoom - 1 / next;
    const dx = anchor ? anchor.x / this.element.clientWidth - 0.5 : 0;
    const dy = anchor ? 0.5 - anchor.y / this.element.clientHeight : 0;
    this.apply({ zoom: next, x: x + dx * this.frame.width * scale, y: y + dy * this.frame.height * scale });
    this.notify();
  }

  update(dt: number, active?: Vector3) {
    if (!this.follow || !active) return;
    const blend = this.motion.matches ? 1 : 1 - Math.exp(-3.2 * dt);
    const offset = this.relative.copy(active).sub(this.origin);
    const detailZoom = Math.max(1.8, 23 * this.frame.width / this.element.clientWidth);
    const target = clampCamera({ zoom: Math.max(detailZoom, this.pose.zoom), x: offset.dot(right), y: offset.dot(up) }, this.frame);
    const before = Math.round(100 * this.pose.zoom);
    this.apply({
      zoom: this.pose.zoom + (target.zoom - this.pose.zoom) * blend,
      x: this.pose.x + (target.x - this.pose.x) * blend,
      y: this.pose.y + (target.y - this.pose.y) * blend,
    });
    if (before !== Math.round(100 * this.pose.zoom)) this.notify();
  }

  private apply(pose: CameraPose) {
    this.pose = clampCamera(pose, this.frame);
    const { x, y, zoom } = this.pose;
    const camera = this.camera;
    camera.position.copy(this.origin).addScaledVector(sight, this.distance).addScaledVector(right, x).addScaledVector(up, y);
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
    if (this.pointers.size === 1) {
      this.pan(current.x - previous.x, current.y - previous.y);
    } else if (this.pointers.size === 2) {
      const other = [...this.pointers.values()].find((point) => point !== current)!;
      const distance = other.distanceTo(previous);
      if (distance < 2 || other.distanceTo(current) < 2) return;
      this.zoomBy(other.distanceTo(current) / distance, other.clone().lerp(previous, 0.5));
      this.pan((current.x - previous.x) / 2, (current.y - previous.y) / 2);
    }
  }

  private pan(dx: number, dy: number) {
    this.defaultFraming = false;
    const { zoom, x, y } = this.pose;
    this.follow = false;
    this.apply({ zoom, x: x - dx * this.frame.width / (zoom * this.element.clientWidth),
      y: y + dy * this.frame.height / (zoom * this.element.clientHeight) });
    this.notify();
  }

  private notify() {
    this.element.dispatchEvent(new CustomEvent('camerachange', { detail: { zoom: this.pose.zoom, follow: this.follow } }));
  }
}
