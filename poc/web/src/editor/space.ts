import { button, el, field, newId, numberInput, options, snap } from './dom';
import { floorBounds, type Overlay, type PlacedItem } from './model';
import type { Bounds } from '../office-layout';
import type { Manifest } from '../types';
import { resizeFloor, resizeRoom } from './rooms';
import type { Cleanroom } from '../scene';
import { roomWallHandles } from './room-wall-handles';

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
  private removeHandles: Array<() => void> = [];

  clearMap() {
    for (const remove of this.removeHandles.splice(0)) remove();
  }

  render(
    base: Manifest,
    merged: Manifest,
    overlay: Overlay,
    items: PlacedItem[],
    apply: (next: Overlay, offerMove?: boolean) => boolean,
    scene: Cleanroom,
  ) {
    this.clearMap();
    const section = el('section', undefined, 'ed-space');
    const refresh = () => section.replaceWith(this.render(base, merged, overlay, items, apply, scene));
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
            this.selected = '';
            this.drawing = false;
            refresh();
          },
        ),
      ),
      size,
    );
    const rooms = this.zone === 'office' ? merged.office.layout.rooms : {};
    if (!rooms[this.selected]) this.selected = '';
    const room = rooms[this.selected];
    const [w, n, e, s] = currentBounds;
    const plan = svg('svg', {
      viewBox: [w - 1, n - 1, e - w + 2, s - n + 2].join(' '),
      class: 'ed-plan',
      'aria-label': this.zone === 'office' ? '사무실 평면도' : '팹 평면도',
    });
    const saveRoom = (id: string, value: Room | null) => {
      const next = value ? resizeRoom(base, overlay, id, value) : structuredClone(overlay);
      if (value === null && !Object.hasOwn(base.office.layout.rooms, id)) delete next.rooms?.[id];
      else if (value === null) (next.rooms ??= {})[id] = null;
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
    for (const item of items.filter((i) => i.zone === this.zone))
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
    const planFrame = el('div', undefined, 'ed-plan-frame');
    planFrame.append(plan);
    if (!this.drawing) {
      const selectedBounds = room?.bounds ?? currentBounds;
      const label = room?.label ?? (this.zone === 'office' ? '사무실 외곽' : '팹 외곽');
      const target = {
        label,
        zone: room ? undefined : this.zone,
        previewBounds: room ? (bounds: Bounds) =>
          resizeRoom(base, overlay, this.selected, { ...room, bounds }).rooms![this.selected]!.bounds : undefined,
        save: (bounds: Bounds) => {
          if (room) saveRoom(this.selected, { ...room, bounds });
          else apply(resizeFloor(base, overlay, this.zone, {
            width: bounds[2] - bounds[0], depth: bounds[3] - bounds[1],
          }), true);
        },
      };
      const planProjection = {
        screenPoint(x: number, z: number) {
          return new DOMPoint(x, z).matrixTransform(plan.getScreenCTM()!);
        },
        worldPoint(clientX: number, clientY: number) {
          const matrix = plan.getScreenCTM();
          if (!matrix) return null;
          const p = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
          return { x: p.x, z: p.y };
        },
      };
      this.removeHandles.push(
        roomWallHandles(document.getElementById('viewport')!, scene, selectedBounds, { ...target, surface: 'map' }),
        roomWallHandles(planFrame, planProjection, selectedBounds, { ...target, surface: 'plan' }),
      );
    }
    if (this.zone === 'office') {
      section.append(el('h3', '방 편집'), field('방 선택', options([
        ['', '사무실 외곽'],
        ...Object.entries(rooms).map(([id, r]): [string, string] => [id, r.label]),
      ], this.selected, id => {
        this.selected = id;
        this.drawing = false;
        refresh();
      })));
    }
    section.append(planFrame);
    if (this.drawing) {
      section.append(el('p', '평면도에서 대각선으로 끌거나 경계를 입력하세요.', 'ed-note'));
      const createRoom = (bounds: Bounds) => {
        const previous = this.selected;
        const id = newId('room');
        this.selected = id;
        this.drawing = false;
        if (!saveRoom(id, { label: '새 방', finish: 'tile', bounds })) {
          this.selected = previous;
          this.drawing = true;
        }
      };
      let drag: { x: number; z: number; guide: SVGRectElement; pointer: number } | undefined;
      plan.onpointerdown = ev => {
        if (ev.button !== 0 || drag) return;
        ev.preventDefault();
        const [x, z] = point(ev);
        const guide = svg('rect', { ...rect([x, z, x, z]), class: 'ed-guide' });
        plan.append(guide);
        drag = { x, z, guide, pointer: ev.pointerId };
        plan.setPointerCapture(ev.pointerId);
      };
      const drawn = (ev: PointerEvent): Bounds => {
        const [x, z] = point(ev);
        return [Math.min(x, drag!.x), Math.min(z, drag!.z), Math.max(x, drag!.x), Math.max(z, drag!.z)];
      };
      plan.onpointermove = ev => {
        if (ev.pointerId !== drag?.pointer) return;
        for (const [key, value] of Object.entries(rect(drawn(ev)))) drag.guide.setAttribute(key, String(value));
      };
      plan.onpointercancel = () => {
        drag?.guide.remove();
        drag = undefined;
      };
      plan.onpointerup = ev => {
        if (ev.pointerId !== drag?.pointer) return;
        const bounds = drawn(ev);
        drag.guide.remove();
        drag = undefined;
        createRoom(bounds);
      };
      const coordinates = el('div', undefined, 'ed-row');
      const inputs = [w, n, w + 4, n + 4].map(v => numberInput(snap(v, .5), .5));
      ['서쪽', '북쪽', '동쪽', '남쪽'].forEach((side, i) => coordinates.append(field(side + ' (m)', inputs[i])));
      section.append(coordinates, button('입력한 경계에 방 만들기', () =>
        createRoom(inputs.map(input => snap(input.valueAsNumber, .5)) as Bounds)));
    } else {
      section.append(el('p', '지도와 평면도의 벽·모서리를 끌거나 Tab으로 선택한 뒤 방향키로 조절하세요.' +
        (room ? '' : ' 연결 통로 쪽 벽은 고정되며 북쪽과 남쪽 벽은 함께 움직입니다.'), 'ed-note'));
    }
    if (this.zone !== 'office') return section;
    if (room) {
      if (this.selected === 'meeting') {
        const [left,north,right,south] = room.bounds;
        const width = numberInput(Math.round((right-left)*100)/100,.5);
        const depth = numberInput(Math.round((south-north)*100)/100,.5);
        const scale = el('input'); scale.type = 'checkbox'; scale.checked = !!room.scaleTable;
        const controls = el('div',undefined,'ed-row');
        controls.append(field('회의실 폭 (m)',width),field('회의실 깊이 (m)',depth));
        const applySize = button('회의실 크기 적용',()=>{
          const edge = (value:number, initial:number, far:number, near:number) =>
            Math.abs(value-initial)<.01 ? near : snap(far-value,.5);
          const bounds:Bounds = [edge(width.valueAsNumber,right-left,right,left),
            edge(depth.valueAsNumber,south-north,south,north),right,south];
          saveRoom('meeting',{...room,bounds,scaleTable:scale.checked});
        });
        const label = el('label',undefined,'ed-check');
        label.append(scale,'방 크기에 맞춰 테이블 확대');
        section.append(controls,label,applySize);
      }
      const name = el('input');
      name.value = room.label;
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
