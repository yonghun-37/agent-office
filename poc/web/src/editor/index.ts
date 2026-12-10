import './style.css';
import { stackLight } from '../stack-light';
import type { Cleanroom } from '../scene';
import type { Manifest, TeamRoster } from '../types';
import {
  catalog,
  emptyOverlay,
  mergeLayout,
  placedItems,
  setDeskOwner,
  relocateOverflow,
  validateLayout,
  type CatalogEntry,
  type ItemEdit,
  type Overlay,
  type PlacedItem,
} from './model';
import { bindActivity, directPlace, fetchActivities, matchesPlace, type PlaceActivity } from './activities';
import { button, el, field, newId, numberInput, options, snap } from './dom';
import { SpaceControls } from './space';
import { fetchLayout, putLayout, resolveTeamLayout, type LayoutResponse, type initialViewerLayout } from './store';

const groups = ['사무 가구', '라운지', '자료실', '팹 설비', 'HBM 설비', '신뢰성·테스트', '분석 장비'];
function group(entry: CatalogEntry) {
  if (entry.zone === 'cleanroom') {
    if (entry.tag === 'tag:test' || entry.tag === 'tag:reliability') return '신뢰성·테스트';
    if (entry.tag === 'tag:hbm') return 'HBM 설비';
    return entry.group === 'instrument' && entry.type !== 'stocker' ? '분석 장비' : '팹 설비';
  }
  if (/shelf|bookcase|filecabinet|library|catalog|serverrack/i.test(entry.type)) return '자료실';
  if (/plant|palm|sofa|tea$|lounge|coffee|purifier|vending|lamp|umbrella/i.test(entry.type)) return '라운지';
  return groups[0];
}
function editorToggle() {
  const toggle = el('button', '꾸미기');
  toggle.id = 'editor-toggle';
  const ns = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(ns, 'svg');
  icon.setAttribute('class', 'icon');
  icon.setAttribute('aria-hidden', 'true');
  const glyph = document.createElementNS(ns, 'use');
  glyph.setAttribute('href', '#icon-edit');
  icon.append(glyph);
  toggle.prepend(icon);
  document.getElementById('office-open')!.before(toggle);
  return toggle;
}
type Cursor = { id: string; type: string; x: number; z: number; yaw: number; adding: boolean };

interface EditorTeam {
  roster(): TeamRoster | undefined;
  agents(): [string, string][];
  occupants(): ReadonlyMap<string, string>;
  apply(manifest: Manifest, items: PlacedItem[], issue: string): void;
}

class LayoutEditor {
  private entries: CatalogEntry[];
  private items: PlacedItem[];
  // The draft tracks user edits. The effective overlay also includes unsaved automatic desks.
  private draft: Overlay;
  private deskIssue: string;
  private overlay: Overlay;
  private merged: Manifest;
  private past: Overlay[] = [];
  private future: Overlay[] = [];
  private open = false;
  private busy = false;
  private tab: 'catalog' | 'items' | 'space' = 'catalog';
  private category = groups[0];
  private selected = '';
  private cursor?: Cursor;
  private dragging?: { id: number; x: number; y: number; dx: number; dz: number; moved: boolean };
  private remote?: LayoutResponse;
  private activities?: PlaceActivity[];
  private activityEditable = false;
  private activitySaving = false;
  private activityRevision = 0;
  private space = new SpaceControls();
  private panel = el('aside', undefined, 'ed-panel');
  private body = el('div', undefined, 'ed-body');
  private inspector = el('section', undefined, 'ed-inspector');
  private machineState = el('span', undefined, 'ed-machine-state');
  private dirtyState = el('span', undefined, 'ed-dirty');
  private status = el('output', undefined, 'ed-status');
  private toolbar = el('div', undefined, 'ed-toolbar');
  private tabs = el('nav', undefined, 'ed-tabs');
  private opener = editorToggle();
  private note = el('output', undefined, 'ed-floor-note');
  private relocate = button('넘치는 가구를 안쪽으로 옮기기', () => {});
  private recovery = button('최신 배치 불러오기', () => this.acceptRemote());
  private viewport = document.getElementById('viewport')!;
  private importInput = el('input');

  constructor(
    private base: Manifest,
    private room: Cleanroom,
    private saved: LayoutResponse,
    initial: ReturnType<typeof initialViewerLayout>,
    private team: EditorTeam,
  ) {
    if (import.meta.env.DEV && new URLSearchParams(location.search).get('debug') === 'layout') {
      Object.assign(window, { officeFloorPoint: (x: number, z: number) => room.screenPoint(x, z) });
    }
    this.deskIssue = initial.issue;
    this.draft = saved.overlay;
    this.overlay = initial.overlay;
    this.merged = initial.manifest;
    this.entries = catalog(base);
    this.items = initial.items;
    this.opener.setAttribute('aria-controls', 'editor-drawer');
    this.opener.onclick = () => this.toggle(!this.open);
    this.opener.setAttribute('aria-pressed', 'false');
    this.panel.id = 'editor-drawer';
    this.panel.hidden = true;
    this.panel.setAttribute('aria-label', '현장 꾸미기');
    const header = el('header'),
      title = el('h2', '현장 꾸미기');
    header.append(
      title,
      button('닫기', () => this.toggle(false), 'ed-close'),
    );
    this.status.setAttribute('role', 'status');
    this.importInput.type = 'file';
    this.importInput.accept = '.json,application/json';
    this.importInput.hidden = true;
    this.importInput.onchange = () => void this.importFile();
    const more = el('details', undefined, 'ed-more'),
      summary = el('summary', '배치 파일과 기본값');
    more.append(
      summary,
      button('JSON 내보내기', () => this.exportFile()),
      button('JSON 가져오기', () => this.importInput.click()),
      button('기본 배치로 되돌리기', () => {
        if (this.apply(emptyOverlay()))
          this.message('기본 배치로 되돌렸습니다. 저장하면 다른 화면에도 적용됩니다.');
      }),
    );
    const footer = el('footer');
    this.relocate.hidden = this.recovery.hidden = true;
    const fileBar = el('div', undefined, 'ed-file-bar');
    fileBar.append(this.dirtyState, more);
    footer.append(this.status, this.relocate, this.recovery, fileBar, this.toolbar, this.importInput);
    this.inspector.hidden = true;
    this.inspector.setAttribute('aria-label', '선택 항목 편집');
    this.panel.append(header, this.tabs, this.body, this.inspector, footer);
    document.querySelector('.dashboard')!.append(this.panel);
    this.note.hidden = true;
    this.viewport.after(this.note);
    this.bindPointer();
    const position = () => this.positionInspector();
    const inspectorBounds = new ResizeObserver(position);
    inspectorBounds.observe(this.viewport);
    inspectorBounds.observe(this.inspector);
    this.viewport.addEventListener('camerachange', position);
    window.addEventListener('scroll', position, {passive: true, capture: true});
    let lastInstruments = '';
    new MutationObserver(() => {
      const instruments = this.viewport.dataset.instruments ?? '';
      if (instruments !== lastInstruments) this.updateMachineState();
      lastInstruments = instruments;
    }).observe(this.viewport, {attributes: true, attributeFilter: ['data-instruments']});
    document.addEventListener('keydown', (e) => this.key(e));
    document.getElementById('sheet-toggle')?.addEventListener('click', (event) => {
      if (!this.open) return;
      this.toggle(false);
      if (this.open || !document.getElementById('messenger')!.hidden) event.stopImmediatePropagation();
    });
    void this.refreshActivities();
    window.setTimeout(() => void this.poll(), 4000);
  }
  private get dirty() {
    return JSON.stringify(this.draft) !== JSON.stringify(this.saved.overlay);
  }
  private get canSave() {
    return this.dirty || JSON.stringify(this.overlay) !== JSON.stringify(this.saved.overlay);
  }
  private get item() {
    return this.items.find((i) => i.id === this.selected);
  }
  private toggle(open: boolean) {
    if (!open && this.dirty && !window.confirm('저장하지 않은 배치를 취소하고 닫을까요?')) return;
    if (!open && this.dirty) this.replace(this.saved.overlay);
    this.open = open;
    this.panel.hidden = !open;
    this.room.setEditing(open);
    this.opener.setAttribute('aria-pressed', String(open));
    document.body.classList.toggle('ed-open', open);
    this.clearCursor();
    this.note.hidden = !open;
    if (open) {
      this.room.view.reset();
      this.draw();
      this.message(this.saved.error ?? (this.saved.editable ? '' : '읽기 전용 현장입니다.'));
    } else {
      this.past = [];
      this.future = [];
      this.opener.focus();
    }
  }
  private message(text: string, bad = false) {
    this.status.textContent = [text, this.deskIssue].filter(Boolean).join(' ');
    this.status.classList.toggle('error', bad || !!this.deskIssue);
  }
  private clearCursor() {
    this.cursor = undefined;
    this.dragging = undefined;
    this.room.previewItem(null);
    this.note.classList.remove('error');
    this.note.textContent = '항목을 눌러 선택하거나 끌어서 옮기세요.';
  }
  private draw() {
    if (!this.open) return;
    this.tabs.replaceChildren();
    for (const [id, name] of [
      ['catalog', '카탈로그'],
      ['items', '배치 항목'],
      ['space', '공간 편집'],
    ] as const) {
      const b = button(name, () => {
        this.tab = id;
        this.clearCursor();
        this.relocate.hidden = true;
        this.message(this.dirty ? '변경한 배치를 저장하세요.' : '');
        this.draw();
      });
      b.setAttribute('aria-pressed', String(this.tab === id));
      this.tabs.append(b);
    }
    const optionsOpen = this.inspector.dataset.item === this.selected && !!this.inspector.querySelector('details[open]');
    const focused = document.activeElement;
    const focusLabel = this.panel.contains(focused) ? focused?.getAttribute('aria-label') : null;
    this.inspector.hidden = true;
    this.body.replaceChildren();
    this.inspector.replaceChildren();
    this.panel.dataset.tab = this.tab;
    this.note.hidden = this.tab === 'items' && !!this.item && !this.cursor;
    if (this.tab === 'space')
      this.body.append(
        this.space.render(this.base, this.merged, this.overlay, this.items, (next, offer) =>
          this.apply(next, offer),
        ),
      );
    else if (this.tab === 'catalog') this.drawCatalog();
    else this.drawItems();
    this.drawToolbar();
    this.inspector.dataset.item = this.selected;
    const details = this.inspector.querySelector('details');
    if (details && optionsOpen) details.open = true;
    if (focusLabel && focused && !focused.isConnected) {
      this.panel.querySelector<HTMLElement>('[aria-label="' + CSS.escape(focusLabel) + '"]')?.focus({preventScroll: true});
    }
  }
  private drawToolbar() {
    this.dirtyState.textContent = this.dirty ? '저장 전' : '저장됨';
    this.dirtyState.dataset.dirty = String(this.dirty);
    this.toolbar.replaceChildren();
    const undo = button('실행 취소', () => this.history(false)),
      redo = button('다시 실행', () => this.history(true));
    undo.disabled = !this.past.length;
    redo.disabled = !this.future.length;
    const save = button(this.busy ? '저장 중…' : '배치 저장', () => void this.save(), 'ed-save');
    save.disabled = !this.canSave || !this.saved.editable || this.busy;
    this.toolbar.append(undo, redo, save);
  }
  private drawCatalog() {
    const categories = el('div', undefined, 'ed-categories');
    for (const name of groups) {
      const b = button(name, () => {
        this.category = name;
        this.draw();
      });
      b.setAttribute('aria-pressed', String(name === this.category));
      categories.append(b);
    }
    const grid = el('div', undefined, 'ed-grid');
    const entries = this.entries.filter((e) => group(e) === this.category);
    for (const entry of entries) {
      const b = button(
        '',
        () => {
          if (!entry.addable) {
            const item = this.items.find((i) => i.type === entry.type);
            if (item) this.select(item.id);
            return;
          }
          this.selected = '';
          this.cursor = { id: newId('item'), type: entry.type, x: 0, z: 0, yaw: 0, adding: true };
          this.draw();
          this.message(entry.label + '을 바닥에 놓으세요.');
          this.note.textContent = '바닥을 눌러 배치하세요. R로 회전하고 Esc로 취소합니다.';
        },
        'ed-tile',
      );
      b.dataset.type = entry.type;
      b.setAttribute('aria-pressed', String((this.cursor?.type ?? (this.tab === 'items' ? this.item?.type : '')) === entry.type));
      const img = el('img');
      img.alt = '';
      img.width = 90;
      img.height = 63;
      void import('./thumbnails')
        .then((m) => m.thumbnail(entry.type, this.base))
        .then((url) => {
          img.src = url;
        })
        .catch(() => (img.hidden = true));
      b.append(
        img,
        el('strong', entry.label),
        el(
          'small',
          entry.addable ? entry.width.toFixed(1) + ' × ' + entry.depth.toFixed(1) + ' m' : '기존 항목 편집',
        ),
      );
      grid.append(b);
    }
    this.body.append(categories, el('h3', this.category, 'ed-catalog-title'), grid);
    if (this.cursor?.adding) this.body.prepend(button('90° 회전', () => this.rotate(), 'ed-rotate'));
  }
  private select(id: string) {
    this.selected = id;
    const selected = this.item;
    if (selected) this.category = group(selected);
    this.tab = 'items';
    this.clearCursor();
    this.message('');
    this.draw();
    const item = this.item;
    if (item) {
      const {x, z, yaw, width, depth} = item;
      this.room.previewItem({x, z, yaw, width, depth, valid: true});
    }
  }
  private drawItems() {
    const item = this.item;
    this.body.append(
      field(
        '배치 항목 선택',
        options(
          [['', '항목 선택'], ...this.items.map((i) => [i.id, i.label + ' (' + i.id + ')'] as [string, string])],
          this.selected,
          (id) => this.select(id),
        ),
      ),
    );
    this.drawCatalog();
    if (!item) return;
    this.inspector.hidden = false;
    const header = el('header', undefined, 'ed-inspector-head');
    const title = el('div');
    const meta = el('div', undefined, 'ed-item-meta');
    meta.append(el('span', item.id, 'ed-item-id'), el('span', item.width.toFixed(2) + ' × ' + item.depth.toFixed(2) + ' m'));
    title.append(el('h3', item.label), meta);
    this.machineState.dataset.state = '';
    header.append(title, this.machineState);
    const form = el('div', undefined, 'ed-inspector-form');
    const coords = el('div', undefined, 'ed-row ed-coordinates');
    const x = numberInput(item.x, 0.25), z = numberInput(item.z, 0.25);
    x.disabled = z.disabled = !item.movable;
    const yaw = Math.round(item.yaw);
    const angles = [...new Set([0, 90, 180, 270, yaw])];
    const rotation = options(angles.map(value => [String(value), value + '°']), String(yaw), value =>
      this.change(item.id, { yaw: Number(value) }));
    rotation.disabled = !item.rotatable;
    const move = button('위치 적용', () =>
      this.change(item.id, { x: snap(x.valueAsNumber, 0.25), z: snap(z.valueAsNumber, 0.25) }),
    );
    move.disabled = !item.movable;
    coords.append(field('X (m)', x), field('Z (m)', z), field('회전', rotation), move);
    const colors = el('div', undefined, 'ed-row');
    for (const [key, name] of [
      ['color', '본체 색'],
      ['accent', '강조 색'],
    ] as const) {
      const input = el('input');
      input.type = 'color';
      input.value = item[key] ?? (key === 'color' ? item.bodyColor : item.accentColor);
      input.onchange = () => this.change(item.id, { [key]: input.value });
      colors.append(field(name, input));
    }
    form.append(coords);
    if (item.group === 'desk') {
      const agents = this.team.agents();
      const current = this.team.occupants().get(item.id);
      const label = agents.find(([id]) => id === current)?.[1];
      const assigned = agents.some(([id]) => id === item.desk_owner);
      const picker = options(
        [['', label && !assigned ? '자동 배정 · ' + label : '자동 배정'], ...agents],
        assigned ? item.desk_owner! : '',
        owner => this.apply(setDeskOwner(this.overlay, item.id, owner)),
      );
      picker.disabled = !this.saved.editable;
      form.append(field('자리 주인', picker));
    }
    this.activityFields(item, form);
    const details = el('details', undefined, 'ed-machine-options');
    details.append(el('summary', '색상과 연결 설정'), colors);
    if (item.zone === 'cleanroom') this.fabFields(item, details);
    if (item.deletable) details.append(button('삭제', () => this.remove()));
    form.append(details);
    this.inspector.append(header, form);
    this.updateMachineState();
    this.positionInspector();
  }
  private positionInspector() {
    const item = this.item;
    if (!this.open || this.inspector.hidden || !item || matchMedia('(max-width: 760px)').matches) return;
    const rect = this.viewport.getBoundingClientRect();
    const point = this.room.screenPoint(item.x, item.z);
    const width = this.inspector.offsetWidth, height = this.inspector.offsetHeight;
    const [west, north, east, south] = item.bounds;
    const corners = [[west,north], [west,south], [east,north], [east,south]]
      .map(([x,z]) => this.room.screenPoint(x,z).x);
    const inset = 8, gap = 14;
    const after = Math.max(...corners) + gap;
    const left = after + width <= rect.right - inset ? after : Math.min(...corners) - width - gap;
    this.inspector.style.left = Math.max(rect.left + inset, Math.min(rect.right - width - inset, left)) + 'px';
    this.inspector.style.top = Math.max(rect.top + inset, Math.min(rect.bottom - height - inset, point.y - height / 2)) + 'px';
  }
  private updateMachineState() {
    const item = this.item;
    if (!this.open || this.inspector.hidden || !item) return;
    this.machineState.hidden = item.zone !== 'cleanroom';
    if (this.machineState.hidden) return;
    const id = item.instrumentId ?? item.id;
    const active = (this.viewport.dataset.instruments || '').split(',').map(pair => pair.split(':')[1]);
    const running = active.includes(id) || (item.group === 'instrument' &&
      this.merged.cleanroom.equipment?.some(machine => active.includes(machine.id) && machine.linked_instrument === id));
    const state = running ? 'run' : 'idle';
    if (state === this.machineState.dataset.state) return;
    const label = running ? '가동 중' : '대기';
    this.machineState.replaceChildren(stackLight(state, label), el('span', label));
    this.machineState.dataset.state = state;
  }
  private fabFields(item: PlacedItem, container: HTMLElement) {
    if (item.group === 'pkg') {
      const instruments = this.merged.cleanroom.instruments ?? [];
      container.append(
        field(
          '함께 켜지는 분석 장비',
          options(
            instruments.map((i) => [i.id, i.label]),
            item.linked_instrument ?? '',
            (id) => this.change(item.id, { linked_instrument: id }),
          ),
        ),
      );
    }
    const stations = this.base.stations.filter((s) => s.requires_cleanroom);
    container.append(
      field(
        '연결 스테이션',
        options(
          [['', '기본 연결'], ...stations.map((s) => [s.id, s.label] as [string, string])],
          item.station ?? '',
          (station) => this.change(item.id, { station: station || undefined }),
        ),
      ),
    );
    const box = el('input');
    box.type = 'checkbox';
    box.checked = !!item.visitable;
    box.onchange = () => this.change(item.id, { visitable: box.checked });
    const label = el('label', undefined, 'ed-check');
    label.append(box, '팹 투어 방문 가능');
    container.append(label);
  }
  private activityFields(item: PlacedItem, container: HTMLElement) {
    const section = el('fieldset', undefined, 'ed-bind');
    section.append(el('legend', '이 장비에서 하는 활동'));
    if (!this.activities) section.append(el('p', '활동 스튜디오 연결을 기다리는 중입니다.', 'ed-note'));
    const unsavedNew = !placedItems(this.base, this.saved.overlay).some((i) => i.id === item.id);
    if (unsavedNew) section.append(el('p', '새 항목의 배치를 저장한 뒤 활동을 연결하세요.', 'ed-note'));
    for (const a of this.activities ?? []) {
      if (a.zone !== item.zone) continue;
      const direct = a.places.find(p => directPlace(p, item));
      const inherited = a.places.some(p => !directPlace(p, item) && matchesPlace(p, item));
      const label = el('label', undefined, 'ed-check'),
        input = el('input');
      input.type = 'checkbox';
      input.checked = inherited || !!direct;
      input.disabled =
        inherited || unsavedNew || !this.activityEditable || this.activitySaving || !this.saved.editable;
      input.onchange = () => void this.bind(a.id, direct ?? item.id, input.checked);
      label.append(input, a.label + (inherited ? ' (그룹 연결)' : ''));
      section.append(label);
    }
    container.append(section);
  }
  private async bind(activity: string, place: string, checked: boolean) {
    this.activitySaving = true;
    this.activityRevision++;
    const fields = this.inspector.querySelector('fieldset.ed-bind');
    if (fields instanceof HTMLFieldSetElement) fields.disabled = true;
    try {
      this.activities = await bindActivity(activity, place, checked);
      this.room.setActivities(this.activities);
      this.message('활동 연결을 저장했습니다.');
    } catch (e) {
      this.message(String(e instanceof Error ? e.message : e), true);
    } finally {
      this.activityRevision++;
      this.activitySaving = false;
      this.draw();
    }
  }
  private async refreshActivities() {
    const revision = this.activityRevision;
    try {
      const cfg = await fetchActivities();
      if (!cfg || this.activitySaving || revision !== this.activityRevision) return;
      if (JSON.stringify(cfg.list) === JSON.stringify(this.activities) && this.activityEditable === cfg.editable)
        return;
      this.activities = cfg.list;
      this.activityEditable = cfg.editable;
      this.room.setActivities(cfg.list);
      if (this.tab === 'items') this.draw();
    } catch {
      /* A standalone viewer still supports the layout drawer. */
    }
  }
  private change(id: string, patch: ItemEdit) {
    const edit = Object.fromEntries(
      Object.entries({ ...this.overlay.items[id], ...patch }).filter(([, v]) => v !== undefined),
    );
    return this.apply({ ...this.overlay, items: { ...this.overlay.items, [id]: edit } });
  }
  private remove() {
    if (!this.item?.deletable) return;
    const next = structuredClone(this.overlay);
    if (
      this.overlay.items[this.selected]?.type &&
      !placedItems(this.base, emptyOverlay()).some((i) => i.id === this.selected)
    )
      delete next.items[this.selected];
    else next.items[this.selected] = null;
    this.apply(next);
  }
  refreshTeam() {
    const effective = resolveTeamLayout(this.base, this.draft, this.team.roster());
    if (this.deskIssue === effective.issue && JSON.stringify(effective.overlay) === JSON.stringify(this.overlay)) return false;
    this.replace(this.draft, effective);
    return true;
  }
  refreshPicker() {
    if (this.tab === 'items') this.draw();
  }
  private replace(draft: Overlay, {overlay: next, issue} = resolveTeamLayout(this.base, draft, this.team.roster())) {
    const merged = mergeLayout(this.base, next),
      items = placedItems(this.base, next);
    const resized = JSON.stringify(next.sizes) !== JSON.stringify(this.overlay.sizes);
    this.team.apply(merged, items, issue);
    if (this.open && resized) this.room.view.reset();
    this.deskIssue = issue;
    this.draft = draft;
    this.overlay = next;
    this.items = items;
    this.merged = merged;
    if (!this.item) this.selected = '';
    this.clearCursor();
    this.relocate.hidden = true;
    this.draw();
  }
  private apply(next: Overlay, offerMove = false) {
    if (!this.saved.editable || this.busy) {
      this.message('현재 배치를 편집할 수 없습니다.', true);
      return false;
    }
    const reason = validateLayout(this.base, next);
    if (reason) {
      this.message(reason, true);
      this.relocate.hidden = true;
      if (offerMove) {
        const adjusted = relocateOverflow(this.base, next);
        if (adjusted) {
          this.relocate.hidden = false;
          this.relocate.onclick = () => this.apply(adjusted);
        }
      }
      return false;
    }
    if (JSON.stringify(next) === JSON.stringify(this.overlay)) return true;
    const before = this.draft;
    try {
      this.replace(next);
    } catch (error) {
      this.message(error instanceof Error ? error.message : String(error), true);
      return false;
    }
    this.past.push(before);
    if (this.past.length > 64) this.past.shift();
    this.future = [];
    this.drawToolbar();
    this.message('변경한 배치를 저장하세요.');
    return true;
  }
  private history(redo: boolean) {
    const source = redo ? this.future : this.past,
      other = redo ? this.past : this.future;
    const next = source.pop();
    if (!next) return;
    other.push(this.draft);
    this.replace(next);
    this.message(redo ? '다시 실행했습니다.' : '실행을 취소했습니다.');
  }
  private rotate() {
    if (this.cursor) {
      this.cursor.yaw = (this.cursor.yaw + 90) % 360;
      this.preview();
      return;
    }
    if (this.item?.rotatable) this.change(this.item.id, { yaw: (snap(this.item.yaw, 90) + 450) % 360 });
  }
  private proposal(c: Cursor): Overlay {
    return {
      ...this.overlay,
      items: {
        ...this.overlay.items,
        [c.id]: { ...this.overlay.items[c.id], ...(c.adding ? { type: c.type } : {}), x: c.x, z: c.z, yaw: c.yaw },
      },
    };
  }
  private preview() {
    const c = this.cursor;
    if (!c) return;
    const entry = (
      c.adding ? this.entries.find((e) => e.type === c.type) : this.items.find((i) => i.id === c.id)
    )!;
    const reason = validateLayout(this.base, this.proposal(c));
    this.room.previewItem({ ...c, width: entry.width, depth: entry.depth, valid: !reason });
    this.note.hidden = false;
    this.note.textContent = reason || entry.label + ' (' + c.x + ', ' + c.z + ') ' + c.yaw + '°';
    this.note.classList.toggle('error', !!reason);
  }
  private pick(x: number, z: number) {
    return this.items
      .filter(
        (i) =>
          x >= i.bounds[0] - 0.08 && x <= i.bounds[2] + 0.08 && z >= i.bounds[1] - 0.08 && z <= i.bounds[3] + 0.08,
      )
      .sort((a, b) => a.width * a.depth - b.width * b.depth)[0];
  }
  private bindPointer() {
    const view = this.viewport;
    let frame = 0;
    view.addEventListener(
      'pointerdown',
      (e) => {
        if (!this.open || e.button !== 0 || this.busy) return;
        const p = this.room.worldPoint(e.clientX, e.clientY);
        if (!p) return;
        const surface = this.cursor?.adding ? null : this.room.surfacePoint(e.clientX, e.clientY);
        const item = (surface && this.pick(surface.x, surface.z)) || this.pick(p.x, p.z);
        if (!this.cursor?.adding && !item) return;
        e.stopImmediatePropagation();
        e.preventDefault();
        view.setPointerCapture(e.pointerId);
        if (!this.cursor?.adding && item) {
          this.select(item.id);
          if (!item.movable) return;
          this.cursor = {
            id: item.id,
            type: item.type,
            x: item.x,
            z: item.z,
            yaw: (snap(item.yaw, 90) + 360) % 360,
            adding: false,
          };
        }
        const c = this.cursor!;
        this.dragging = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          dx: c.adding ? 0 : c.x - p.x,
          dz: c.adding ? 0 : c.z - p.z,
          moved: false,
        };
      },
      true,
    );
    view.addEventListener('pointermove', (e) => {
      const c = this.cursor;
      if (!this.open || !c) return;
      const p = this.room.worldPoint(e.clientX, e.clientY);
      if (!p) return;
      const d = this.dragging;
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 3) d.moved = true;
      if (d && !d.moved && !c.adding) return;
      const x = snap(p.x + (d?.dx ?? 0), 0.25),
        z = snap(p.z + (d?.dz ?? 0), 0.25);
      if (c.x === x && c.z === z) return;
      c.x = x;
      c.z = z;
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          this.preview();
        });
    });
    view.addEventListener('pointerup', (e) => {
      const d = this.dragging,
        c = this.cursor;
      if (!this.open || !c || !d || e.pointerId !== d.id) return;
      this.dragging = undefined;
      if (!d.moved && !c.adding) {
        this.cursor = undefined;
        return;
      }
      const p = this.room.worldPoint(e.clientX, e.clientY);
      if (!p) {
        this.clearCursor();
        return;
      }
      c.x = snap(p.x + d.dx, 0.25);
      c.z = snap(p.z + d.dz, 0.25);
      if (this.apply(this.proposal(c))) this.select(c.id);
      else {
        this.preview();
        if (!c.adding) this.cursor = undefined;
      }
    });
    view.addEventListener('pointercancel', () => this.clearCursor());
  }
  private key(e: KeyboardEvent) {
    if (!this.open || (e.target as Element)?.closest('dialog[open],input,textarea,select,[contenteditable]')) return;
    if (e.key === 'Escape') {
      if (this.cursor) {
        this.clearCursor();
        this.draw();
      } else this.toggle(false);
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') this.history(e.shiftKey);
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') this.history(true);
    else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) this.rotate();
    else if (e.key === 'Delete') this.remove();
    else return;
    e.preventDefault();
  }
  private async save() {
    if (this.busy || !this.saved.editable || !this.canSave) return;
    this.busy = true;
    this.panel.inert = true;
    this.drawToolbar();
    try {
      this.saved = await putLayout(this.overlay, this.saved.etag);
      this.draft = this.saved.overlay;
      this.remote = undefined;
      this.recovery.hidden = true;
      this.message('배치를 저장했습니다.');
      this.draw();
    } catch (e) {
      this.message(e instanceof Error ? e.message : String(e), true);
    } finally {
      this.busy = false;
      this.panel.inert = false;
      this.drawToolbar();
    }
  }
  private async poll() {
    const start = this.saved;
    try {
      const response = await fetchLayout(this.base, start);
      if (!this.busy && this.saved === start) {
        if (JSON.stringify(response.overlay) === JSON.stringify(this.saved.overlay)) {
          this.saved = response;
          this.drawToolbar();
        } else if (this.dirty) {
          this.remote = response;
          this.recovery.hidden = false;
          this.message('다른 화면에서 배치가 변경됐습니다. 현재 작업을 내보내거나 최신 배치를 불러오세요.', true);
        } else {
          this.saved = response;
          this.past = [];
          this.future = [];
          this.replace(response.overlay);
        }
      }
    } catch {
      /* Preserve the running scene and the unsaved draft during reconnect. */
    }
    void this.refreshActivities();
    window.setTimeout(() => void this.poll(), 3500);
  }
  private acceptRemote() {
    if (!this.remote || !window.confirm('현재 편집 내용을 버리고 최신 배치를 열까요?')) return;
    this.saved = this.remote;
    this.remote = undefined;
    this.past = [];
    this.future = [];
    this.replace(this.saved.overlay);
    this.recovery.hidden = true;
    this.message('최신 배치를 불러왔습니다.');
  }
  private exportFile() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(this.overlay, null, 2)], { type: 'application/json' }),
    );
    const link = el('a');
    link.href = url;
    link.download = 'office-layout.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  private async importFile() {
    const file = this.importInput.files?.[0];
    this.importInput.value = '';
    if (!file) return;
    try {
      if (file.size > 65536) throw Error('64 KiB 이하의 배치 파일을 선택하세요.');
      const next = JSON.parse(await file.text());
      if (this.apply(next)) this.message('배치를 가져왔습니다. 저장하면 다른 화면에도 적용됩니다.');
    } catch {
      this.message('가져올 수 없는 배치 파일입니다. JSON 형식과 크기(64 KiB)를 확인하세요.', true);
    }
  }
}

export function connectLayoutEditor(
  base: Manifest,
  room: Cleanroom,
  layout: LayoutResponse,
  viewer: ReturnType<typeof initialViewerLayout>,
  team: EditorTeam,
) {
  if (viewer.editorAvailable) {
    return new LayoutEditor(base, room, layout, viewer, team);
  } else {
    const toggle = editorToggle();
    toggle.disabled = true;
    toggle.title = viewer.issue;
    toggle.setAttribute('aria-label', '꾸미기를 열 수 없습니다. ' + viewer.issue);
  }
}
