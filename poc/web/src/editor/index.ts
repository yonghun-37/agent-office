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
  checkLayout,
  type CatalogEntry,
  type ItemEdit,
  type Overlay,
  type PlacedItem,
} from './model';
import { bindActivity, directPlace, fetchActivities, matchesPlace, type PlaceActivity } from './activities';
import { button, el, field, newId, numberInput, options } from './dom';
import { MapGuides } from './map-guides';
import { beginDrag, copySelection, deleteSelection, deletionReason, extendSelection, finishDrag, moveSelection,
  pasteSelection, previewDrag, rotateSelection, shortcutIntent, snapCoordinate, toggleSelection } from './interaction';
import { floorBounds } from './rooms';
import { editInlineName } from './inline-name';
import { sceneLabelFields, renameSceneFields, type LabelField } from './scene-labels';
import { SpaceControls } from './space';
import { fetchLayout, putLayout, resolveTeamLayout, type LayoutResponse, type initialViewerLayout } from './store';

const groups = ['사무 가구', '라운지', '자료실', '팹 설비', 'HBM 설비', '분석 장비'];
function group(entry: CatalogEntry) {
  if (entry.zone === 'cleanroom') {
    if (entry.tag === 'tag:hbm') return 'HBM 설비';
    return entry.group === 'instrument' && entry.type !== 'stocker' ? '분석 장비' : '팹 설비';
  }
  if (/shelf|bookcase|filecabinet|library|catalog|serverrack/i.test(entry.type)) return '자료실';
  if (/plant|palm|sofa|tea$|lounge|coffee|purifier|vending|lamp|umbrella/i.test(entry.type)) return '라운지';
  return groups[0];
}
type Cursor = { id: string; type: string; x: number; z: number; yaw: number; adding: boolean };

type HistoryEntry = { draft: Overlay; selection: string[] };
type Gesture = { id:number; x:number; y:number; dx:number; dz:number; moved:boolean; kind:'catalog'|'map'|'box'; tile?:HTMLElement };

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
  private past: HistoryEntry[] = [];
  private future: HistoryEntry[] = [];
  private open = false;
  private busy = false;
  private tab: 'catalog' | 'items' | 'space' = 'catalog';
  private category = groups[0];
  private selected = '';
  private cursor?: Cursor;
  private selection: string[] = [];
  private dragging?: Gesture;
  private lastPreview?: {cursor:Cursor; overlay:Overlay; result:ReturnType<typeof checkLayout>};
  private dragState?: ReturnType<typeof beginDrag>;
  private copied: PlacedItem[] = [];
  private pointer?: {x:number; y:number};
  private guides: MapGuides;
  private autosave = false;
  private saveTimer?: number;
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
  private undoButton = button('실행 취소', () => this.history(false));
  private redoButton = button('다시 실행', () => this.history(true));
  private saveButton = button('배치 저장', () => void this.save(), 'ed-save');
  private tabs = el('nav', undefined, 'ed-tabs');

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
      Object.assign(window, {
        officeFloorPoint: (x: number, z: number, height = 0) => room.screenPoint(x, z, height),
        officeLabelPoint: (key: string) => room.labelScreenPoint(key),
      });
    }
    this.deskIssue = initial.issue;
    this.draft = saved.overlay;
    this.overlay = initial.overlay;
    this.merged = initial.manifest;
    this.entries = catalog(base);
    this.items = initial.items;
    this.panel.id = 'editor-drawer';
    this.panel.hidden = true;
    this.panel.setAttribute('aria-label', '현장 꾸미기');
    const header = el('header'),
      title = el('h2', '현장 꾸미기');
    header.append(
      title,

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
    const auto = el('input');
    auto.type='checkbox';
    auto.onchange=()=>{ this.autosave=auto.checked; this.scheduleSave(); };
    const autoLabel=el('label',undefined,'ed-autosave');
    autoLabel.append(auto,'자동 저장');
    const help=button('?',()=>this.guides.help.showModal());
    help.title='꾸미기 단축키 (?)'; help.setAttribute('aria-label','꾸미기 단축키');
    fileBar.append(this.dirtyState,autoLabel,help,more);
    this.toolbar.append(this.undoButton,this.redoButton,this.saveButton);
    footer.append(this.status, this.relocate, this.recovery, fileBar, this.toolbar, this.importInput);
    this.inspector.hidden = true;
    this.inspector.setAttribute('aria-label', '선택 항목 편집');
    this.panel.append(header, this.tabs, this.body, this.inspector, footer);
    document.querySelector('.dashboard')!.append(this.panel);
    this.note.hidden = true;
    this.viewport.after(this.note);
    this.guides = new MapGuides(this.viewport);
    this.viewport.addEventListener('dblclick', event => {
      if (!this.open || this.tab === 'space' || this.busy || !this.saved.editable) return;
      const label = this.room.labelKeyAt(event.clientX,event.clientY);
      const item = label ? undefined : this.hit(event.clientX,event.clientY);
      const key = label ?? (item && 'item:'+item);
      if (!key) return;
      const entries = this.sceneLabels();
      const field = entries.find(entry=>entry.key === key);
      if (!field) return;
      event.preventDefault();
      editInlineName(this.viewport,event,field,value => this.apply(renameSceneFields(this.overlay,this.merged,entries,{[key]:value})));
    });
    this.bindPointer();
    this.viewport.addEventListener('cameraorbitstart', () => this.clearCursor());
    const position = () => {
      this.positionInspector();
      if (this.open && this.tab !== 'space' && !this.cursor) this.guides.selection(this.room,this.selectedItems);
    };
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
    document.addEventListener('keydown', (e) => this.key(e), true);
    document.getElementById('sheet-toggle')?.addEventListener('click', (event) => {
      if (!this.open) return;
      this.toggle(false);
      if (this.open || !document.getElementById('messenger')!.hidden) event.stopImmediatePropagation();
    });
    void this.refreshActivities();
    window.setTimeout(() => void this.poll(), 4000);
  }
  sceneLabels() {
    return sceneLabelFields(this.base,this.merged,this.items);
  }
  async saveSceneLabels(changes: Record<string,string>, previous: LabelField[]) {
    const fields = this.sceneLabels();
    for (const key of Object.keys(changes)) {
      if (previous.find(f=>f.key === key)?.value !== fields.find(f=>f.key === key)?.value)
        throw Error('이름이 다른 화면에서 바뀌었습니다. 화면 메뉴를 다시 열어 확인하세요.');
    }
    if (!this.apply(renameSceneFields(this.overlay,this.merged,fields,changes))) throw Error(this.status.textContent ?? '');
    await this.save();
    if (this.dirty) throw Error(this.status.textContent ?? '이름을 저장하지 못했습니다.');
  }
  private get dirty() {
    return JSON.stringify(this.draft) !== JSON.stringify(this.saved.overlay);
  }
  private get canSave() {
    return this.dirty || JSON.stringify(this.overlay) !== JSON.stringify(this.saved.overlay);
  }
  private get selectedItems() {
    return this.items.filter(i=>this.selection.includes(i.id));
  }
  private scheduleSave() {
    window.clearTimeout(this.saveTimer);
    if (this.open && this.autosave && this.canSave && !this.remote) this.saveTimer=window.setTimeout(()=>{ if (this.open && this.autosave && !this.remote) void this.save(); },650);
  }
  private get item() {
    return this.items.find((i) => i.id === this.selected);
  }
  showSection(section?: 'catalog' | 'space') {
    this.viewport.querySelector('.ed-inline-name')?.remove();
    if (section && section !== this.tab) {
      this.tab = section;
      this.clearCursor();
      this.relocate.hidden = true;
    }
    if (Boolean(section) !== this.open) this.toggle(Boolean(section));
    else if (section) this.draw();
    return this.open === Boolean(section);
  }
  private toggle(open: boolean) {
    if (!open && this.dirty && !window.confirm('저장하지 않은 배치를 취소하고 닫을까요?')) return;
    if (!open && this.dirty) this.replace(this.saved.overlay);
    this.open = open;
    if (!open) {
      window.clearTimeout(this.saveTimer);
      this.space.clearMap();
      this.viewport.removeAttribute('title');
      this.guides.selection(this.room,[]);
    }
    this.panel.hidden = !open;
    this.room.setEditing(open);
    document.body.classList.toggle('ed-open', open);
    this.clearCursor();
    this.note.hidden = !open;
    if (open) {
      this.draw();
      this.message(this.saved.error ?? (this.saved.editable ? '' : '읽기 전용 현장입니다.'));
    } else {
      this.past = [];
      this.future = [];
    }
  }
  private message(text: string, bad = false) {
    this.status.textContent = [text, this.deskIssue].filter(Boolean).join(' ');
    this.status.classList.toggle('error', bad || !!this.deskIssue);
  }
  private clearCursor() {
    this.cursor = undefined;
    this.lastPreview = undefined;
    this.dragState=undefined;
    this.dragging = undefined;
    document.body.classList.remove('ed-dragging');
    this.guides.clear();
    this.room.previewItem(null);
    this.note.classList.remove('error');
    this.note.textContent = '항목을 눌러 선택하거나 끌어서 옮기세요.';
  }
  private draw() {
    if (!this.open) return;
    this.space.clearMap();
    this.guides.selection(this.room,this.tab==='space'?[]:this.selectedItems);
    this.tabs.hidden = this.tab === 'space';
    this.panel.querySelector('h2')!.textContent = this.tab === 'space' ? '공간 편집' : '현장 꾸미기';
    this.tabs.replaceChildren();
    for (const [id, name] of [
      ['catalog', '카탈로그'],
      ['items', '배치 항목'],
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
    this.viewport.title=this.tab==='space' ? '벽·모서리를 끌어 크기 조절 · Tab과 방향키로도 조절' :
      '항목 끌기 · Shift+클릭으로 여러 항목 선택 · 오른쪽 클릭으로 작업 메뉴 · 이름표 두 번 클릭으로 수정';
    this.note.hidden = this.tab === 'space' || this.tab === 'items' && !!this.item && !this.cursor;
    if (this.tab === 'space')
      this.body.append(
        this.space.render(this.base, this.merged, this.overlay, this.items, (next, offer) =>
          this.apply(next, offer), this.room,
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
    const changed = (['items','rooms','sizes','signs'] as const).reduce((sum,key)=>{
      const current:Record<string,unknown>=this.overlay[key] ?? {}, saved:Record<string,unknown>=this.saved.overlay[key] ?? {};
      return sum + [...new Set([...Object.keys(current),...Object.keys(saved)])].filter(id=>JSON.stringify(current[id])!==JSON.stringify(saved[id])).length;
    },0);
    this.dirtyState.textContent = this.canSave ? '저장 전 '+(changed || 1)+'건' : '저장됨';
    this.dirtyState.dataset.dirty = String(this.canSave);
    this.undoButton.disabled = !this.past.length;
    this.redoButton.disabled = !this.future.length;
    this.saveButton.disabled = !this.canSave || !this.saved.editable || this.busy;
    this.saveButton.textContent = this.busy ? '저장 중…' : '배치 저장';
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
          this.startAdding(entry);
          this.draw();
          this.pointer=undefined;
          this.preview();
          this.viewport.focus({preventScroll:true});
          this.message(entry.label + ' · 바닥을 클릭하거나 방향키로 옮긴 뒤 Enter를 누르세요.');
        },
        'ed-tile',
      );
      b.dataset.type = entry.type;
      b.title=entry.addable ? entry.label+' · 끌어서 놓기 또는 클릭 후 배치' : entry.label+' · 기존 항목 선택';
      b.ondragstart=e=>e.preventDefault();
      b.onpointerdown=e=>{
        if (!entry.addable || e.button!==0 || this.busy || !this.saved.editable) return;
        this.clearCursor();
        this.dragging={id:e.pointerId,x:e.clientX,y:e.clientY,dx:0,dz:0,moved:false,kind:'catalog',tile:b};
        b.setPointerCapture(e.pointerId);
      };
      b.addEventListener('click', e=>{
        if (b.dataset.dragged) { delete b.dataset.dragged; e.preventDefault(); e.stopImmediatePropagation(); }
      },true);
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
  private startAdding(entry:CatalogEntry) {
    this.message('');
    this.selection=[]; this.selected='';
    const [left,top,right,bottom]=floorBounds(this.base,this.overlay,entry.zone);
    this.cursor={id:newId('item'),type:entry.type,x:snapCoordinate((left+right)/2),z:snapCoordinate((top+bottom)/2),yaw:0,adding:true};
  }
  private select(id: string) { this.selectMany(id?[id]:[]); }
  private selectMany(ids:string[]) {
    this.selection=ids;
    this.selected=ids.at(-1) ?? '';
    if (this.item) this.category=group(this.item);
    this.tab='items';
    this.clearCursor();
    this.message('');
    this.draw();
  }
  private drawItems() {
    const item = this.item;
    this.body.append(
      field(
        '배치 항목 선택',
        options(
          [['', '항목 선택'], ['airlock',this.base.airlock.label], ...this.items.map((i) => [i.id, i.label + ' (' + i.id + ')'] as [string, string])],
          this.selected,
          (id) => this.select(id),
        ),
      ),
    );
    const multi=el('details',undefined,'ed-multi-list');
    multi.append(el('summary','여러 항목 선택'));
    multi.ontoggle=()=>{
      if (!multi.open || multi.childElementCount>1) return;
      for (const i of this.items) {
        const label=el('label'), check=el('input'); check.type='checkbox';
        check.checked=this.selection.includes(i.id);
        check.onchange=()=>{
          this.selectMany(toggleSelection(this.selection.filter(id=>id!=='airlock'),i.id,true));
          const list=this.body.querySelector<HTMLDetailsElement>('.ed-multi-list')!;
          list.open=true;
          requestAnimationFrame(()=>list.querySelector<HTMLInputElement>('[value="'+CSS.escape(i.id)+'"]')?.focus());
        };
        check.value=i.id; label.append(check,i.label); multi.append(label);
      }
    };
    this.body.append(multi);
    if (this.copied.length) {
      const clipboard=el('details',undefined,'ed-paste');
      const rect=this.viewport.getBoundingClientRect(), mouse=this.pointer;
      const p=this.room.worldPoint(mouse?.x ?? rect.left+rect.width/2,mouse?.y ?? rect.top+rect.height/2);
      const x=numberInput(snapCoordinate(p?.x ?? 0),.25), z=numberInput(snapCoordinate(p?.z ?? 0),.25);
      x.step=z.step='any';
      clipboard.append(el('summary','좌표에 붙여넣기'),field('붙여넣기 X (m)',x),field('붙여넣기 Z (m)',z),
        button('붙여넣기',()=>this.duplicate(true,{x:x.valueAsNumber,z:z.valueAsNumber})));
      this.body.append(clipboard);
    }
    this.drawCatalog();
    if (!item && this.selected==='airlock') {
      this.inspector.hidden=false;
      this.inspector.append(el('h3',this.base.airlock.label),el('p',deletionReason('airlock') ?? '출입 경로 보호'));
      this.positionInspector();
    }
    if (!item) return;
    this.inspector.hidden = false;
    const header = el('header', undefined, 'ed-inspector-head');
    const title = el('div');
    const meta = el('div', undefined, 'ed-item-meta');
    meta.append(el('span', item.id, 'ed-item-id'), el('span', item.width.toFixed(2) + ' × ' + item.depth.toFixed(2) + ' m'));
    title.append(el('h3', this.selection.length>1 ? this.selection.length+'개 항목 선택' : item.label), meta);
    this.machineState.dataset.state = '';
    header.append(title, this.machineState);
    const reason=this.selection.includes('airlock') ? deletionReason('airlock') :
      this.selectedItems.map(i=>deletionReason(i,this.team.occupants())).find(Boolean);
    const trash=button('삭제',()=>this.remove(),'ed-delete');
    trash.title=reason || '선택 삭제 (Delete / Backspace)';
    trash.disabled=!!reason || !this.saved.editable;
    header.append(trash);
    const form = el('div', undefined, 'ed-inspector-form');
    const coords = el('div', undefined, 'ed-row ed-coordinates');
    const x = numberInput(item.x, 0.25), z = numberInput(item.z, 0.25);
    x.step=z.step='any';
    x.disabled = z.disabled = !item.movable;
    const yaw = +item.yaw.toFixed(3);
    const angles = [...new Set([...Array.from({length:24},(_,i)=>i*15), yaw])];
    const rotation = options(angles.map(value => [String(value), value + '°']), String(yaw), value =>
      this.rotate(Number(value)-item.yaw));
    rotation.disabled = !item.rotatable;
    const move = button('위치 적용', () =>
      this.perform(()=>this.apply(moveSelection(this.overlay,this.selectedItems,x.valueAsNumber-item.x,z.valueAsNumber-item.z))),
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
    if (this.selection.length>1) {
      if (reason) form.append(el('p',reason,'ed-note'));
      this.inspector.append(header,form);
      this.positionInspector();
      return;
    }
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
    if (reason) form.prepend(el('p',reason,'ed-note'));
    form.append(details);
    this.inspector.append(header, form);
    this.updateMachineState();
    this.positionInspector();
  }
  private positionInspector() {
    const item = this.item;
    if (!this.open || this.inspector.hidden || matchMedia('(max-width: 760px)').matches) return;
    if (!item && this.selected!=='airlock') return;
    const [ax,,az]=this.base.airlock.position;
    const rect = this.viewport.getBoundingClientRect();
    const point = this.room.screenPoint(item?.x ?? ax, item?.z ?? az);
    const width = this.inspector.offsetWidth, height = this.inspector.offsetHeight;
    const [west, north, east, south] = item?.bounds ?? [ax-2.2,az-1.84,ax+2.2,az+1.84];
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
  private perform(action:()=>void) {
    try { action(); } catch (error) { this.message(error instanceof Error?error.message:String(error),true); }
  }
  private remove() {
    this.perform(()=>this.apply(deleteSelection(this.base,this.overlay,this.selection,this.team.occupants())));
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
  private replace(draft: Overlay, {overlay: next, issue} = resolveTeamLayout(this.base, draft, this.team.roster()), checked?: Manifest) {
    const merged = checked && next === draft ? checked : mergeLayout(this.base, next),
      items = placedItems(this.base, next);

    this.team.apply(merged, items, issue);

    this.deskIssue = issue;
    this.draft = draft;
    this.overlay = next;
    this.items = items;
    this.merged = merged;
    this.selection=this.selection.filter(id=>id==='airlock' || items.some(i=>i.id===id));
    this.selected=this.selection.at(-1) ?? '';
    this.clearCursor();
    this.relocate.hidden = true;
    this.draw();
  }
  private apply(next: Overlay, offerMove = false) {
    if (!this.saved.editable || this.busy) {
      this.message('현재 배치를 편집할 수 없습니다.', true);
      return false;
    }
    const {reason,manifest}=this.lastPreview?.overlay===next ? this.lastPreview.result : checkLayout(this.base,next);
    if (!manifest) {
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
    const before = {draft:this.draft, selection:[...this.selection]};
    try {
      this.replace(next,undefined,manifest);
    } catch (error) {
      this.message(error instanceof Error ? error.message : String(error), true);
      return false;
    }
    this.past.push(before);
    if (this.past.length > 64) this.past.shift();
    this.future = [];
    this.drawToolbar();
    this.message('변경한 배치를 저장하세요.');
    this.scheduleSave();
    return true;
  }
  private history(redo: boolean) {
    const source = redo ? this.future : this.past,
      other = redo ? this.past : this.future;
    const next = source.pop();
    if (!next) return;
    other.push({draft:this.draft,selection:[...this.selection]});
    this.selection=next.selection;
    this.replace(next.draft);
    this.scheduleSave();
    this.message(redo ? '다시 실행했습니다.' : '실행을 취소했습니다.');
  }
  private rotate(degrees=90) {
    if (this.cursor) {
      this.cursor.yaw=(this.cursor.yaw+degrees+360)%360;
      this.preview();
    } else if (this.selection.length) this.perform(()=>this.apply(rotateSelection(this.overlay,this.selectedItems,degrees)));
  }
  private proposal(c:Cursor) {
    if (c.adding) return {...this.overlay,items:{...this.overlay.items,[c.id]:{type:c.type,x:c.x,z:c.z,yaw:c.yaw}}};
    const anchor=this.items.find(i=>i.id===c.id)!;
    const rows=this.selectedItems;
    const dx=c.x-anchor.x, dz=c.z-anchor.z, degrees=c.yaw-anchor.yaw;
    if (!dx && !dz && !degrees) return this.overlay;
    if (!degrees) return moveSelection(this.overlay,rows,dx,dz);
    const next=rotateSelection(this.overlay,rows,degrees);
    for (const row of rows) {
      const edit=next.items[row.id]!;
      edit.x=(edit.x ?? row.x)+dx; edit.z=(edit.z ?? row.z)+dz;
    }
    return next;
  }
  private preview() {
    const c=this.cursor;
    if (!c) return;
    const entry=(c.adding ? this.entries.find(e=>e.type===c.type) : this.items.find(i=>i.id===c.id))!;
    const previous=this.lastPreview;
    if (!previous || previous.cursor.id!==c.id || previous.cursor.x!==c.x ||
        previous.cursor.z!==c.z || previous.cursor.yaw!==c.yaw) {
      const overlay=this.proposal(c);
      this.lastPreview={cursor:{...c},overlay,result:checkLayout(this.base,overlay)};
    }
    const {overlay:proposal,result:{reason}}=this.lastPreview!;
    if (this.dragState) this.dragState=previewDrag(this.dragState,proposal,reason);
    const proposed=proposal.items[c.id];
    const x=proposed?.x ?? c.x, z=proposed?.z ?? c.z, yaw=proposed?.yaw ?? c.yaw;
    this.room.previewItem({type:c.type,x,z,yaw,width:entry.width,depth:entry.depth,valid:!reason});
    this.guides.selection(this.room,this.selectedItems,proposal.items,!reason);
    const note=reason || entry.label+' · '+Number(x.toFixed(2))+', '+Number(z.toFixed(2))+' m · '+Number(yaw.toFixed(1))+'°';
    this.note.hidden=!!this.pointer; this.note.textContent=note;
    this.note.classList.toggle('error',!!reason);
    if (this.pointer) this.guides.tooltip(this.pointer.x,this.pointer.y,note,!reason);
  }
  private pick(x:number,z:number) {
    return this.items.filter(i=>x>=i.bounds[0]-.08 && x<=i.bounds[2]+.08 && z>=i.bounds[1]-.08 && z<=i.bounds[3]+.08)
      .sort((a,b)=>a.width*a.depth-b.width*b.depth)[0];
  }
  private hit(x:number,y:number) {
    const surface=this.room.surfacePoint(x,y), floor=this.room.worldPoint(x,y);
    const row=(surface && this.pick(surface.x,surface.z)) || (floor && this.pick(floor.x,floor.z));
    if (row) return row.id;
    const [ax,,az]=this.base.airlock.position;
    if (floor && Math.abs(floor.x-ax)<=2.2 && Math.abs(floor.z-az)<=1.84) return 'airlock';
  }
  private onMap(x:number,y:number) {
    const target=document.elementFromPoint(x,y);
    return this.viewport.contains(target) && !target?.closest('button,input,select,a');
  }
  private duplicate(paste=false, destination?:{x:number;z:number}) {
    this.perform(()=>{
      const rect=this.viewport.getBoundingClientRect();
      const point=this.pointer ?? {x:rect.left+rect.width/2,y:rect.top+rect.height/2};
      const at=paste && this.room.worldPoint(point.x,point.y);
      const result=pasteSelection(this.base,this.overlay,paste?this.copied:this.selectedItems,
        destination ?? (at?{x:snapCoordinate(at.x),z:snapCoordinate(at.z)}:undefined));
      if (this.apply(result.overlay)) this.selectMany(result.ids);
    });
  }
  private contextMenu(x:number,y:number) {
    if (!this.selection.length) return;
    const menu=this.guides.menu;
    menu.replaceChildren();
    for (const [label,action] of [
      ['회전',()=>this.rotate()],['복제',()=>this.duplicate()],['삭제',()=>this.remove()],
      ['활동 연결…',()=>{
        const fields=this.inspector.querySelector<HTMLElement>('.ed-bind');
        if (!fields) return;
        fields.tabIndex=-1; fields.focus(); fields.scrollIntoView({block:'nearest'});
      }],
    ] as const) {
      if (label==='활동 연결…' && (!this.item || this.selection.length!==1)) continue;
      menu.append(button(label,()=>{menu.hidden=true;this.viewport.focus();action();}));
    }
    menu.hidden=false;
    menu.style.left=Math.max(0,Math.min(x,innerWidth-menu.offsetWidth))+'px';
    menu.style.top=Math.max(0,Math.min(y,innerHeight-menu.offsetHeight))+'px';
    menu.querySelector('button')?.focus({preventScroll:true});
  }
  private bindPointer() {
    const view=this.viewport;
    let frame=0, right:{x:number;y:number}|undefined;
    let emptyPress:{id:number;x:number;y:number}|undefined;
    const update=(e:PointerEvent)=>{
      const c=this.cursor, d=this.dragging;
      if (!c) return;
      const p=this.room.worldPoint(e.clientX,e.clientY);
      if (!p) return;
      c.x=snapCoordinate(p.x+(d?.dx ?? 0),e.altKey);
      c.z=snapCoordinate(p.z+(d?.dz ?? 0),e.altKey);
    };
    view.addEventListener('pointerdown',e=>{
      if (!this.open || this.tab==='space' || this.busy) return;
      if (e.button===2) {right={x:e.clientX,y:e.clientY};return;}
      if (e.button!==0 || e.altKey || (e.target as Element).closest('input,button,a,select')) return;
      const p=this.room.worldPoint(e.clientX,e.clientY);
      if (!p) return;
      this.pointer={x:e.clientX,y:e.clientY};
      const adding=this.cursor?.adding, hit=adding ? undefined : this.hit(e.clientX,e.clientY);
      emptyPress=undefined;
      if (!adding && !hit && !e.shiftKey) {
        emptyPress={id:e.pointerId,x:e.clientX,y:e.clientY};
        return; // Leave floor drags to the camera.
      }
      e.stopImmediatePropagation(); e.preventDefault();
      view.focus({preventScroll:true}); view.setPointerCapture(e.pointerId);
      if (e.shiftKey && hit && !adding) {
        // The airlock is a fixed passage with its own read-only inspector.
        if (hit==='airlock' || this.selection.includes('airlock')) this.select(hit);
        else this.selectMany(toggleSelection(this.selection,hit,true));
        return;
      }
      let dx=0,dz=0;
      if (hit) {
        if (!this.selection.includes(hit)) this.select(hit);
        const row=this.items.find(i=>i.id===hit);
        if (!row || !this.selectedItems.every(i=>i.movable)) return;
        this.cursor={id:hit,type:row.type,x:row.x,z:row.z,yaw:row.yaw,adding:false};
        dx=row.x-p.x; dz=row.z-p.z;
      }
      this.dragState=beginDrag(p);
      this.dragging={id:e.pointerId,x:e.clientX,y:e.clientY,dx,dz,moved:false,kind:!hit&&!adding?'box':'map'};
    },true);
    window.addEventListener('pointermove',e=>{
      if (!this.open || this.tab==='space' || (e.buttons&2)) return;
      const d=this.dragging;
      if (d && d.id!==e.pointerId) return;
      if (d && !d.moved && Math.hypot(e.clientX-d.x,e.clientY-d.y)>3) {
        d.moved=true;
        if (d.tile) {
          const entry=this.entries.find(i=>i.type===d.tile!.dataset.type)!;
          this.startAdding(entry); d.tile.dataset.dragged='true';
          this.dragState=beginDrag({x:this.cursor!.x,z:this.cursor!.z});
          this.viewport.focus({preventScroll:true});
        }
        document.body.classList.add('ed-dragging');
      }
      if (d?.kind==='box') { this.guides.rectangle(d.x,d.y,e.clientX,e.clientY);return; }
      if (!this.onMap(e.clientX,e.clientY)) {
        if (this.cursor) { this.guides.tip.hidden=true; this.room.previewItem(null); }
        return;
      }
      this.pointer={x:e.clientX,y:e.clientY};
      if (!this.cursor || (d && !d.moved && !this.cursor.adding)) return;
      update(e);
      if (!frame) frame=requestAnimationFrame(()=>{frame=0;this.preview();});
    });
    window.addEventListener('pointerup',e=>{
      if (!this.open || this.tab==='space') return;
      if (e.button===2 && right) {
        const click=Math.hypot(e.clientX-right.x,e.clientY-right.y)<4; right=undefined;
        if (click && this.onMap(e.clientX,e.clientY)) {
          const hit=this.hit(e.clientX,e.clientY);
          if (hit) { if (!this.selection.includes(hit)) this.select(hit);this.contextMenu(e.clientX,e.clientY); }
        }
        return;
      }
      if (emptyPress?.id===e.pointerId) {
        const click=Math.hypot(e.clientX-emptyPress.x,e.clientY-emptyPress.y)<=3;
        emptyPress=undefined;
        if (click && this.selection.length) this.select('');
        return;
      }
      const d=this.dragging,c=this.cursor;
      if (!d || d.id!==e.pointerId) return;
      cancelAnimationFrame(frame); frame=0;
      if (d.kind==='box') {
        const hits=d.moved ? this.items.filter(i=>{
          const p=this.room.screenPoint(i.x,i.z);
          return p.x>=Math.min(d.x,e.clientX) && p.x<=Math.max(d.x,e.clientX) &&
            p.y>=Math.min(d.y,e.clientY) && p.y<=Math.max(d.y,e.clientY);
        }).map(i=>i.id) : [];
        this.selectMany(extendSelection(this.selection.filter(id=>id!=='airlock'),hits)); return;
      }
      if (!c || !d.moved && !c.adding) { this.clearCursor();return; }
      const map=this.onMap(e.clientX,e.clientY);
      if (map) { update(e);this.preview(); }
      const next=map && this.dragState && finishDrag(this.dragState);
      const selected=c.adding?[c.id]:this.selection;
      if (next && this.apply(next)) {
        this.selectMany(selected); view.focus({preventScroll:true});return;
      }
      const reason=map?this.dragState?.reason:'지도 밖에서는 놓을 수 없습니다.';
      if (d.tile) this.guides.bounce(d.tile,e.clientX,e.clientY);
      if (d.kind==='map' && c.adding && map) { this.dragging=undefined; this.dragState=undefined; }
      else { this.clearCursor(); this.draw(); }
      document.body.classList.remove('ed-dragging');
      this.message(reason || '배치를 취소했습니다.',true);
    });
    window.addEventListener('pointercancel',e=>{
      if (emptyPress?.id===e.pointerId) emptyPress=undefined;
      if (this.dragging?.id===e.pointerId) { this.clearCursor();this.draw(); }
    });
    view.addEventListener('wheel',e=>{
      if (!this.open || this.tab==='space' || !e.shiftKey || (!this.selection.length && !this.cursor)) return;
      e.preventDefault();e.stopImmediatePropagation();this.rotate(e.deltaY>0?-15:15);
    },{capture:true,passive:false});
  }
  private key(e:KeyboardEvent) {
    if (!this.open || this.busy || e.isComposing || document.querySelector('dialog[open]') ||
        (e.target as Element)?.closest('dialog[open],input,select,textarea,[contenteditable="true"]')) return;
    if (e.key==='F10' && e.shiftKey && this.item && this.tab!=='space') {
      e.preventDefault();const p=this.room.screenPoint(this.item.x,this.item.z);this.contextMenu(p.x,p.y);return;
    }
    if (e.key==='Enter' && e.target===this.viewport && this.cursor?.adding && !this.dragging) {
      e.preventDefault();
      const c=this.cursor; if (this.apply(this.proposal(c))) this.select(c.id);
      return;
    }
    const action=shortcutIntent(e);
    if (!action || (this.tab==='space' && !['undo','redo','help'].includes(action.type))) return;
    if (this.dragging && !['cancel','rotate'].includes(action.type)) return;
    if (this.guides.menu.contains(e.target as Node) && action.type!=='cancel') return;
    switch(action.type) {
      case 'help': this.guides.help.showModal();break;
      case 'cancel':
        if (this.cursor || this.dragging) { this.clearCursor();this.draw(); }
        else if (!this.guides.menu.hidden) { this.guides.menu.hidden=true;this.viewport.focus(); }
        else this.select('');
        break;
      case 'undo': case 'redo': this.history(action.type==='redo');break;
      case 'rotate':
        if (!this.selection.length && !this.cursor) return;
        this.rotate(action.degrees);break;
      case 'nudge':
        if (this.cursor) { this.cursor.x+=action.dx;this.cursor.z+=action.dz;this.preview(); }
        else if (this.selection.length) this.perform(()=>this.apply(moveSelection(this.overlay,this.selectedItems,action.dx,action.dz)));
        else return;
        break;
      case 'delete': if (!this.selection.length) return;this.remove();break;
      case 'copy':
        if (!this.selection.length) return;
        this.perform(()=>{this.copied=copySelection(this.selectedItems);this.draw();this.message(this.copied.length+'개 항목을 복사했습니다.');});break;
      case 'duplicate': if (!this.selection.length) return;this.duplicate();break;
      case 'paste': if (!this.copied.length) return;this.duplicate(true);break;
    }
    e.preventDefault();e.stopPropagation();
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
  }
}
