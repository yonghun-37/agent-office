import { button, el, field, newId, numberInput, options, snap } from './dom';
import { floorBounds, type Overlay, type PlacedItem } from './model';
import type { Bounds } from '../office-layout';
import type { Manifest } from '../types';
import { resizeFloor } from './rooms';

type Room = Manifest['office']['layout']['rooms'][string];
const ns = 'http://www.w3.org/2000/svg';
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number>) {
  const element = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  return element;
}
function rect([w, n, e, s]: Bounds) {
  return { x: w, y: n, width: Math.max(0.01, e - w), height: Math.max(0.01, s - n) };
}

export class SpaceControls {
  private zone: 'office' | 'cleanroom' = 'office';
  private selected = 'meeting';
  private drawing = false;

  render(
    base: Manifest,
    merged: Manifest,
    overlay: Overlay,
    items: PlacedItem[],
    apply: (next: Overlay, offerMove?: boolean) => boolean,
  ) {
    const section = el('section', undefined, 'ed-space');
    const refresh = () => section.replaceWith(this.render(base, merged, overlay, items, apply));
    const currentBounds = floorBounds(base, overlay, this.zone);
    const width = numberInput(currentBounds[2] - currentBounds[0], 0.5);
    const depth = numberInput(currentBounds[3] - currentBounds[1], 0.5);
    const size = el('div', undefined, 'ed-row');
    size.append(
      field('폭 (m)', width),
      field('깊이 (m)', depth),
      button('크기 적용', () => {
        const next = resizeFloor(base, overlay, this.zone, {
          width:
            Math.abs(width.valueAsNumber - (currentBounds[2] - currentBounds[0])) < 0.0001
              ? width.valueAsNumber
              : snap(width.valueAsNumber, 0.5),
          depth:
            Math.abs(depth.valueAsNumber - (currentBounds[3] - currentBounds[1])) < 0.0001
              ? depth.valueAsNumber
              : snap(depth.valueAsNumber, 0.5),
        });
        apply(next, true);
      }),
    );
    section.append(
      field(
        '바닥 크기',
        options(
          [
            ['office', '사무실'],
            ['cleanroom', '팹'],
          ],
          this.zone,
          (id) => {
            this.zone = id as typeof this.zone;
            refresh();
          },
        ),
      ),
      size,
    );
    if (this.zone !== 'office') return section;

    const rooms = merged.office.layout.rooms;
    if (!rooms[this.selected]) this.selected = Object.keys(rooms)[0] ?? '';
    const room = rooms[this.selected];
    const [w, n, e, s] = currentBounds;
    const plan = svg('svg', {
      viewBox: [w - 1, n - 1, e - w + 2, s - n + 2].join(' '),
      class: 'ed-plan',
      'aria-label': '방 벽 편집 평면도',
    });
    const saveRoom = (id: string, value: Room | null) => {
      const next = structuredClone(overlay);
      if (value === null && !Object.hasOwn(base.office.layout.rooms, id)) delete next.rooms?.[id];
      else (next.rooms ??= {})[id] = value;
      return apply(next, !!value && !!rooms[id] && rooms[id].bounds.some((v, i) => v !== value.bounds[i]));
    };
    plan.append(svg('rect', { ...rect(currentBounds), fill: 'var(--steel)' }));
    for (const [id, r] of Object.entries(rooms)) {
      const area = svg('rect', { ...rect(r.bounds), class: id === this.selected ? 'ed-room active' : 'ed-room' });
      area.onclick = () => {
        if (!this.drawing) {
          this.selected = id;
          refresh();
        }
      };
      plan.append(area);
    }
    for (const item of items.filter((i) => i.zone === 'office'))
      plan.append(svg('rect', { ...rect(item.bounds), class: 'ed-plan-item' }));
    for (const r of Object.values(rooms)) {
      const [left, top, right, bottom] = r.bounds;
      const label = svg('text', {
        x: (left + right) / 2,
        y: (top + bottom) / 2,
        class: 'ed-plan-label',
        'font-size': Math.min(Math.max((s - n) / 18, (e - w) / 30), (right - left) / Math.max(2, Math.min(8, r.label.length))),
      });
      label.textContent = r.label.length > 8 ? r.label.slice(0, 7) + '…' : r.label;
      plan.append(label);
    }
    const point = (ev: PointerEvent) => {
      const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(plan.getScreenCTM()!.inverse());
      return [snap(p.x, 0.5), snap(p.y, 0.5)];
    };
    let drag:
      | { edge: number; origin: number[]; bounds: Bounds; guide: SVGRectElement; pointer: number }
      | undefined;
    const begin = (event: PointerEvent, edge: number, bounds: Bounds) => {
      event.preventDefault();
      event.stopPropagation();
      const guide = svg('rect', { ...rect(bounds), class: 'ed-guide' });
      plan.append(guide);
      drag = { edge, origin: point(event), bounds: [...bounds], guide, pointer: event.pointerId };
      plan.setPointerCapture(event.pointerId);
    };
    if (room && !this.drawing) {
      const [x, z, r, b] = room.bounds;
      const edges = [
        [x, z, x, b],
        [x, z, r, z],
        [r, z, r, b],
        [x, b, r, b],
      ];
      edges.forEach(([x1, y1, x2, y2], i) => {
        const line = svg('line', { x1, y1, x2, y2, class: 'ed-handle', 'data-edge': i });
        line.onpointerdown = (ev) => begin(ev, i, room.bounds);
        plan.append(line);
      });
    }
    plan.onpointerdown = (ev) => {
      if (this.drawing) {
        const [x, z] = point(ev);
        begin(ev, -1, [x, z, x, z]);
      }
    };
    const moved = (ev: PointerEvent): Bounds => {
      const d = drag!,
        [x, z] = point(ev),
        [ox, oz] = d.origin;
      if (d.edge === -1) return [Math.min(x, ox), Math.min(z, oz), Math.max(x, ox), Math.max(z, oz)];
      const bounds: Bounds = [...d.bounds];
      bounds[d.edge] = d.edge % 2 ? z : x;
      return bounds;
    };
    plan.onpointermove = (ev) => {
      if (!drag || drag.pointer !== ev.pointerId) return;
      for (const [key, value] of Object.entries(rect(moved(ev)))) drag.guide.setAttribute(key, String(value));
    };
    plan.onpointercancel = () => {
      drag?.guide.remove();
      drag = undefined;
    };
    plan.onpointerup = (ev) => {
      if (!drag || drag.pointer !== ev.pointerId) return;
      const bounds = moved(ev),
        create = drag.edge === -1;
      drag.guide.remove();
      drag = undefined;
      const previous = this.selected;
      const id = create ? newId('room') : this.selected;
      if (create) {
        this.selected = id;
        this.drawing = false;
      }
      const applied = saveRoom(id, create ? { label: '새 방', finish: 'tile', bounds } : { ...room, bounds });
      if (!applied && create) {
        this.selected = previous;
        this.drawing = true;
      }
    };
    section.append(
      el('h3', '방 편집'),
      field(
        '방 선택',
        options(
          Object.entries(rooms).map(([id, r]) => [id, r.label]),
          this.selected,
          (id) => {
            this.selected = id;
            this.drawing = false;
            refresh();
          },
        ),
      ),
      plan,
      el(
        'p',
        this.drawing
          ? '평면도에서 대각선으로 드래그해 새 방을 그리세요.'
          : '선택한 방의 테두리를 드래그하세요. 벽은 0.5 m 단위로 이동합니다.',
        'ed-note',
      ),
    );
    if (room) {
      const name = el('input');
      name.value = room.label;
      name.maxLength = 64;
      const line = el('div', undefined, 'ed-row');
      line.append(
        field('방 이름', name),
        button('이름 적용', () => saveRoom(this.selected, { ...room, label: name.value.trim() })),
      );
      section.append(line);
    }
    const actions = el('div', undefined, 'ed-row');
    actions.append(
      button(this.drawing ? '그리기 취소' : '방 추가', () => {
        this.drawing = !this.drawing;
        refresh();
      }),
    );
    if (room) actions.append(button('방 삭제', () => saveRoom(this.selected, null)));
    section.append(actions);
    return section;
  }
}
