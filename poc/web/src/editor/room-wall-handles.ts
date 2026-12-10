import type { Bounds } from '../office-layout';
import type { Zone } from './catalog';
import { dragBounds } from './rooms.ts';

const ns = 'http://www.w3.org/2000/svg';
const sides = ['서쪽', '북쪽', '동쪽', '남쪽'];
const corners = ['북서', '북동', '남동', '남서'];
const cornerEdges = [[0, 1], [2, 1], [2, 3], [0, 3]];
const metres = (value: number) => Number(value.toFixed(2)) + ' m';

interface Projection {
  screenPoint(x: number, z: number): { x: number; y: number };
  worldPoint(clientX: number, clientY: number): { x: number; z: number } | null;
}

interface HandleOptions {
  surface: 'map' | 'plan';
  label: string;
  zone?: Zone;
  previewBounds?(bounds: Bounds): Bounds;
  save(bounds: Bounds): void;
}

export function roomWallHandles(view: HTMLElement, projection: Projection, original: Bounds, options: HandleOptions) {
  const map = document.createElementNS(ns, 'svg');
  map.classList.add('ed-map-walls');
  map.dataset.surface = options.surface;
  map.setAttribute('role', 'group');
  map.setAttribute('aria-label', options.label + ' 벽과 모서리 편집');
  const append = <K extends keyof SVGElementTagNameMap>(tag: K) => {
    const element = document.createElementNS(ns, tag);
    map.append(element);
    return element;
  };
  const guide = append('polygon');
  const dimensions = append('text');
  dimensions.classList.add('ed-map-dimensions');
  dimensions.setAttribute('text-anchor', 'middle');
  const fixedEdge = options.zone === 'office' ? 2 : options.zone === 'cleanroom' ? 0 : -1;
  const edges = sides.map(() => append('line'));
  const grips = sides.map(() => append('circle'));
  const vertices = corners.map(() => append('circle'));
  let proposal: Bounds = original;
  let bounds: Bounds = original;
  let drag: { id: number; edges: number[]; x: number; z: number; handle: SVGElement } | undefined;
  view.append(map);

  function draw() {
    const rect = map.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const points = cornerEdges.map(([x, z]) => {
      const p = projection.screenPoint(bounds[x], bounds[z]);
      return { x: p.x - rect.left, y: p.y - rect.top };
    });
    guide.setAttribute('points', points.map(({ x, y }) => [x, y].join(',')).join(' '));
    const width = metres(bounds[2] - bounds[0]), depth = metres(bounds[3] - bounds[1]);
    for (let i = 0; i < 4; i++) {
      const a = points[(i + 3) % 4], b = points[i];
      for (const [key, value] of Object.entries({ x1: a.x, y1: a.y, x2: b.x, y2: b.y }))
        edges[i].setAttribute(key, String(value));
      grips[i].setAttribute('cx', String((a.x + b.x) / 2));
      grips[i].setAttribute('cy', String((a.y + b.y) / 2));
      vertices[i].setAttribute('cx', String(b.x));
      vertices[i].setAttribute('cy', String(b.y));
      vertices[i].setAttribute('r', options.surface === 'map' ? '6' : '4');
      vertices[i].setAttribute('aria-description', '폭 ' + width + ', 깊이 ' + depth);
      if (i !== fixedEdge) {
        edges[i].setAttribute('aria-valuenow', String(bounds[i]));
        edges[i].setAttribute('aria-valuetext', metres(bounds[i]) + ', ' + (i % 2 ? '깊이 ' + depth : '폭 ' + width));
      }
    }
    dimensions.textContent = width + ' × ' + depth;
    const northMid = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
    dimensions.setAttribute('x', String(Math.max(60, Math.min(northMid.x, rect.width - 60))));
    const labelY = northMid.y < 25 ? northMid.y + 20 : northMid.y - 10;
    dimensions.setAttribute('y', String(Math.max(15, Math.min(labelY, rect.height - 6))));
  }

  function cancel() {
    const active = drag;
    drag = undefined;
    if (active?.handle.hasPointerCapture(active.id)) active.handle.releasePointerCapture(active.id);
    proposal = bounds = original;
    draw();
  }
  function update(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id) return;
    const p = projection.worldPoint(event.clientX, event.clientY);
    if (!p) return;
    proposal = dragBounds(original, drag.edges, p.x - drag.x, p.z - drag.z, options.zone);
    bounds = options.previewBounds?.(proposal) ?? proposal;
    draw();
  }
  function attach(handle: SVGElement, indices: number[], label: string, key: string) {
    const movable = indices.filter(i => i !== fixedEdge);
    if (!movable.length) {
      handle.style.pointerEvents = 'none';
      return;
    }
    handle.id = 'ed-' + options.surface + '-' + key;
    handle.tabIndex = 0;
    handle.setAttribute('role', indices.length === 1 ? 'slider' : 'group');
    if (indices.length === 1) {
      handle.setAttribute('aria-valuemin', '-500');
      handle.setAttribute('aria-valuemax', '500');
      handle.setAttribute('aria-orientation', indices[0] % 2 ? 'vertical' : 'horizontal');
    }
    const hint = options.label + ' ' + label + ' · 드래그 또는 방향키로 조절';
    handle.setAttribute('aria-label', hint);
    const title = document.createElementNS(ns, 'title');
    title.textContent = hint;
    handle.append(title);
    handle.onpointerdown = e => {
      if (e.button !== 0 || e.altKey || drag) return;
      const p = projection.worldPoint(e.clientX, e.clientY);
      if (!p) return;
      e.stopPropagation();
      e.preventDefault();
      handle.focus({ preventScroll: true });
      handle.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, edges: movable, ...p, handle };
    };
    handle.onpointermove = update;
    const commit = (next: Bounds) => {
      if (!next.some((v, i) => v !== original[i])) return;
      options.save(next);
      document.getElementById(handle.id)?.focus({ preventScroll: true });
    };
    handle.onpointerup = e => {
      if (e.pointerId !== drag?.id) return;
      update(e);
      const next = proposal;
      cancel();
      commit(next);
    };
    handle.onlostpointercapture = handle.onpointercancel = e => {
      if (e.pointerId === drag?.id) cancel();
    };
    handle.onkeydown = e => {
      if (e.ctrlKey || e.metaKey || e.altKey || drag) return;
      const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      const dz = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
      if (!dx && !dz) return;
      e.preventDefault();
      e.stopPropagation();
      const step = e.shiftKey ? 1 : 0.5;
      const next = dragBounds(original, movable, dx * step, dz * step, options.zone);
      commit(next);
    };
  }
  for (let i = 0; i < 4; i++) {
    edges[i].dataset.mapEdge = String(i);
    attach(edges[i], [i], sides[i] + ' 벽', 'edge-' + i);
    grips[i].classList.add('ed-wall-grip');
    grips[i].setAttribute('r', i === fixedEdge ? '0' : '3');
    vertices[i].dataset.mapCorner = String(i);
    attach(vertices[i], cornerEdges[i], corners[i] + ' 모서리', 'corner-' + i);
  }
  const escape = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && drag) {
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel();
    }
  };
  const resize = new ResizeObserver(draw);
  resize.observe(view);
  window.addEventListener('keydown', escape, true);
  view.addEventListener('camerachange', draw);
  view.addEventListener('cameraorbitstart', cancel);
  draw();
  return () => {
    cancel();
    resize.disconnect();
    window.removeEventListener('keydown', escape, true);
    view.removeEventListener('camerachange', draw);
    view.removeEventListener('cameraorbitstart', cancel);
    map.remove();
  };
}
