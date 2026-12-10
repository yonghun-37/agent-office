import './avatar-editor.css';
import { copyAvatar, loadAvatarCatalog, presetAvatar, type AvatarLook, type AvatarColors } from '../avatar';
import { button, el, input } from './forms';
import { mountAvatarPreview } from './avatar-preview';
import type { TeamMember } from '../types';
import type { GowningChoice } from '../gowning';
import { gowningPicker } from '../gowning-picker';

const categoryNames = {
  hair: '머리', facialHair: '수염', top: '상의', bottom: '하의', shoes: '신발', accessories: '액세서리',
  body: '체형', eyes: '눈', brows: '눈썹', mouth: '입',
};
type Category = keyof typeof categoryNames;
type Slot = keyof AvatarColors;
const slotNames: Record<Slot, string> = {
  skin: '피부', hair: '머리', hairAccent: '머리 끝', top: '상의', topAccent: '포인트', bottom: '하의', shoes: '신발', accessory: '액세서리',
};
const categorySlots: Record<Category, Slot[]> = {
  hair: ['hair'], facialHair: ['hair'], top: ['top', 'topAccent'], bottom: ['bottom'], shoes: ['shoes'],
  accessories: ['accessory'], body: ['skin'], eyes: ['skin'], brows: ['hair'], mouth: ['skin'],
};
const skin = ['#F7DEC9','#EFCAAF','#E4B699','#D29F7C','#B58060','#966748','#79503C','#593A2C'];
const hair = ['#302D2C','#4F3932','#705341','#8A6149','#B88A66','#D6B88D','#A7A7A3','#DBDDD6'];
const fabrics = ['#344552','#596D83','#56877E','#A1BAA8','#DCCBA8','#C48772','#8C7489','#EAECE7'];
const partNames: Record<string, string> = {
  bright:'또렷한', narrow:'가는 눈', low:'낮은 눈썹', raised:'올라간 눈썹', gentle:'완만한', grin:'활짝 웃기',
  pixie:'픽시 컷', combed:'빗어 넘김', swept:'웨이브', 'low-ties':'로우 트윈', fringe:'앞머리',
  cropped:'크롭 컷', 'blunt-bob':'일자 단발', pigtails:'양 갈래', 'crew-cut':'크루 컷', 'silver-part':'실버 가르마',
  mohawk:'모히칸', 'punk-spikes':'펑크 스파이크', 'long-dreads':'롱 드레드', 'dread-bun':'드레드 번',
  afro:'아프로', cornrows:'콘로우', 'box-braids':'박스 브레이드', 'space-buns':'스페이스 번',
  'high-pigtails':'하이 트윈테일', 'two-tone-pony':'투톤 포니테일', pompadour:'퐁파두르', 'man-bun':'맨번',
  hime:'히메 컷', 'wolf-cut':'울프 컷', 'shaved-lines':'라인 스크래치',
  none:'없음', moustache:'콧수염', beard:'풍성한 수염', sideburns:'구레나룻', goatee:'턱수염',
  overshirt:'오버셔츠', knit:'니트', 'v-neck':'브이넥', 'work-shirt':'워크 셔츠', 'zip-hoodie':'집업 후드',
  'button-cardigan':'버튼 카디건', mockneck:'모크넥', jacket:'재킷', 'rolled-shirt':'롤업 셔츠',
  'scarf-blazer':'스카프 재킷', crewneck:'크루넥', 'suit-jacket':'수트 재킷', tapered:'테이퍼드',
  slim:'슬림', regular:'보통', broad:'넓은 체형', short:'쇼트', 'side-part':'가르마', buzz:'버즈 컷',
  bob:'단발', 'long-straight':'긴 생머리', ponytail:'포니테일', bun:'번 헤어', curly:'컬리', braids:'브레이드',
  undercut:'언더컷', 'grey-bun':'실버 번', bald:'민머리', shirt:'셔츠', blazer:'블레이저', hoodie:'후드 티',
  cardigan:'카디건', vest:'조끼', 'lab-coat':'랩 코트', 'esd-smock':'ESD 작업복', coveralls:'커버올',
  slacks:'슬랙스', sneakers:'스니커즈', loafers:'로퍼', boots:'부츠',
  'square-glasses':'사각 안경', 'round-glasses':'둥근 안경', 'safety-glasses':'보안경',
  headset:'헤드셋', headphones:'헤드폰', cap:'볼캡', 'clean-cap':'작업모', beanie:'비니',
  'pom-beanie':'방울 비니', 'bucket-hat':'버킷 햇', bandana:'반다나', earrings:'귀걸이',
  'oversize-headphones':'오버사이즈 헤드폰', 'round-sunglasses':'원형 선글라스',
  lanyard:'사원증', 'tool-belt':'공구 벨트', 'tablet-holster':'태블릿 홀스터', backpack:'백팩',
  soft:'부드러운', straight:'일자', round:'동그란', arched:'아치형', smile:'미소', calm:'차분한',
};
const accessoryGroups = [
  ['square-glasses', 'round-glasses', 'safety-glasses', 'round-sunglasses'],
  ['cap', 'clean-cap', 'beanie', 'pom-beanie', 'bucket-hat', 'bandana'],
  ['headset', 'headphones', 'oversize-headphones'],
];
const pick = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)];

interface EditorOptions {
  role: string;
  name: string;
  roles: {id: string; label: string}[];
  saved?: AvatarLook;
  gowning?: GowningChoice;
  recolor?: TeamMember['recolor'];
  actionLabel: string;
  onApply: (avatar: AvatarLook | undefined, gowning: GowningChoice) => Promise<void> | void;
}

export async function editAvatar(options: EditorOptions) {
  if (document.getElementById('avatar-editor')) return;
  const dialog = el('dialog', '', 'avatar-editor');
  dialog.id = 'avatar-editor';
  dialog.setAttribute('aria-labelledby','avatar-heading');
  const header = el('header');
  const heading = el('h2', '외형 꾸미기');
  heading.id = 'avatar-heading';
  const close = button('닫기', () => dialog.close());
  close.setAttribute('aria-label','외형 꾸미기 닫기');
  const identity = el('div','','avatar-identity');
  identity.append(heading, el('span', options.name));
  header.append(identity, close);
  const content = el('div', '', 'avatar-content');
  const status = el('p', '캐릭터를 불러오는 중…', 'avatar-status');
  status.setAttribute('role','status');
  const footer = el('footer');
  footer.append(status);
  dialog.append(header, content, footer);
  document.body.append(dialog);
  const opener = document.activeElement;
  dialog.showModal();
  let preview: ReturnType<typeof mountAvatarPreview> | undefined;
  let saving = false;
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    preview?.dispose();
    dialog.remove();
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  }, {once:true});

  try {
    const catalog = await loadAvatarCatalog();
    if (!dialog.open) return;
    const baseline = () => presetAvatar(catalog, options.role, options.recolor);
    let draft: AvatarLook = options.saved ? copyAvatar(options.saved) : baseline();
    let gowning = options.gowning ?? 'random';
    const picker = gowningPicker('avatar-gowning', gowning, choice => { gowning = choice; });
    footer.before(picker.group);
    let useDefault = !options.saved;
    let category: Category = 'hair';
    let suit = false;
    let update = 0;
    const scene = el('section', '', 'avatar-preview');
    const mode = el('div','','avatar-mode');
    mode.setAttribute('role','group');
    mode.setAttribute('aria-label','착용 환경');
    const office = button('사무실', () => changeMode(false));
    const cleanroom = button('방진복', () => changeMode(true));
    mode.append(office, cleanroom);
    const stage = el('div','','avatar-stage');
    const previewBar = el('div','','avatar-preview-bar');
    const clips = el('select');
    clips.setAttribute('aria-label','미리보기 동작');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const [id, label] of [['still','정지'], ['idle','서 있기'], ['wave','손 흔들기'], ['walk','걷기'], ['cheer','응원하기']]) {
      clips.add(new Option(label,id));
    }
    clips.value = reduced ? 'still' : 'idle';
    clips.addEventListener('change', () => preview?.setClip(clips.value));
    let rotating = !reduced;
    const rotate = button('자동 회전', () => {
      rotating = !rotating;
      preview?.setRotation(rotating);
      rotate.setAttribute('aria-pressed', String(rotating));
    });
    rotate.setAttribute('aria-pressed', String(rotating));
    previewBar.append(clips, rotate);
    scene.append(mode, stage, previewBar);

    const panel = el('div','','avatar-controls');
    const presets = el('div','','avatar-presets');
    const role = el('select');
    role.setAttribute('aria-label','프리셋에서 시작');
    const prompt = new Option('프리셋에서 시작','');
    role.add(prompt);
    for (const [id] of Object.entries(catalog.presets)) {
      role.add(new Option(options.roles.find(r => r.id === id)?.label ?? id, id));
    }
    role.value = '';
    role.addEventListener('change', () => {
      if (!role.value) return;
      draft = presetAvatar(catalog, role.value);
      useDefault = false;
      role.value = '';
      refresh();
    });
    const randomize = button('무작위', () => {
      draft = presetAvatar(catalog, pick(Object.keys(catalog.presets)));
      for (const key of Object.keys(categoryNames) as Category[]) {
        if (key !== 'accessories') draft[key] = pick(catalog.parts[key]);
      }
      draft.accessories = Math.random() > .3 ? [pick(catalog.parts.accessories)] : [];
      for (const slot of Object.keys(slotNames) as Slot[]) draft.colors[slot] = pick(palette(slot));
      useDefault = false;
      refresh();
    });
    presets.append(role, randomize);
    const categories = el('div','','avatar-categories');
    categories.setAttribute('role','group');
    categories.setAttribute('aria-label','꾸미기 항목');
    const tiles = el('div','','avatar-parts');
    tiles.setAttribute('role','group');
    tiles.addEventListener('keydown', event => {
      if (!(event.target instanceof HTMLButtonElement)) return;
      const parts = Array.from(tiles.querySelectorAll('button'));
      const current = parts.indexOf(event.target);
      const columns = getComputedStyle(tiles).gridTemplateColumns.split(' ').length;
      const next: Record<string, number> = {
        ArrowLeft: current - 1, ArrowRight: current + 1,
        ArrowUp: current - columns, ArrowDown: current + columns,
        Home: 0, End: parts.length - 1,
      };
      if (!Object.hasOwn(next, event.key)) return;
      event.preventDefault();
      parts[Math.max(0, Math.min(parts.length - 1, next[event.key]))].focus();
    });
    tiles.addEventListener('focusin', event => {
      for (const part of tiles.querySelectorAll('button')) part.tabIndex = part === event.target ? 0 : -1;
    });
    const dyes = el('div','','avatar-dyes');
    panel.append(presets, categories, tiles, dyes);
    content.append(scene, panel);

    for (const key of Object.keys(categoryNames) as Category[]) {
      const tab = button(categoryNames[key], () => {
        category = key;
        tiles.scrollTop = 0;
        renderParts();
        renderColors();
      });
      tab.dataset.category = key;
      categories.append(tab);
    }

    function renderParts() {
      for (const tab of categories.querySelectorAll('button')) {
        tab.setAttribute('aria-pressed', String(tab.dataset.category === category));
      }
      tiles.setAttribute('aria-label', categoryNames[category] + ' 선택');
      tiles.replaceChildren(...catalog.parts[category].map(id => {
        const label = (id === 'wide' ? (category === 'eyes' ? '큰 눈' : '와이드 팬츠') :
          id === 'straight' && category === 'bottom' ? '스트레이트 팬츠' : partNames[id]) ?? options.roles.find(r => r.id === id)?.label ?? id.replaceAll('-', ' ');
        const tile = button('', () => {
          if (category === 'accessories') {
            if (draft.accessories.includes(id)) draft.accessories = draft.accessories.filter(i => i !== id);
            else {
              const group = accessoryGroups.find(g => g.includes(id));
              draft.accessories = [...draft.accessories.filter(i => !group?.includes(i)), id];
            }
          } else draft[category] = id;
          useDefault = false;
          markSelection();
          if (category === 'hair' || category === 'facialHair') renderColors();
          updatePreview();
        });
        tile.dataset.part = id;
        const image = el('span', '', 'avatar-part-thumb');
        image.setAttribute('aria-hidden','true');
        const {columns, rows, order} = catalog.thumbnails;
        const index = order.indexOf(category + '/' + id);
        if (index >= 0) {
          image.style.backgroundSize = (columns * 100) + '% ' + (rows * 100) + '%';
          image.style.backgroundPosition = ((index % columns) / Math.max(1, columns - 1) * 100) + '% ' +
            (Math.floor(index / columns) / Math.max(1, rows - 1) * 100) + '%';
        }
        tile.append(image, el('span', label));
        return tile;
      }));
      markSelection();
      const start = tiles.querySelector('button[aria-pressed="true"]') ?? tiles.firstElementChild;
      for (const tile of tiles.querySelectorAll('button')) tile.tabIndex = tile === start ? 0 : -1;
    }
    function markSelection() {
      for (const tile of tiles.querySelectorAll('button')) {
        const id = tile.dataset.part!;
        tile.setAttribute('aria-pressed', String(category === 'accessories' ?
          draft.accessories.includes(id) : draft[category] === id));
      }
    }
    function palette(slot: Slot) {
      return slot === 'skin' ? skin : slot === 'hair' || slot === 'hairAccent' ? hair : fabrics;
    }
    function renderColors() {
      const twoTone = category === 'hair' && catalog.twoToneHair.includes(draft.hair);
      const slots: Slot[] = twoTone ? ['hair', 'hairAccent'] : categorySlots[category];
      const visible = (category === 'hair' && draft.hair === 'bald') || (category === 'facialHair' && draft.facialHair === 'none')
        ? [] : slots;
      const syncRows = new Map<Slot, () => void>();
      const syncPresets: (() => void)[] = [];
      dyes.replaceChildren(...visible.map(slot => {
        const group = el('fieldset');
        group.append(el('legend', slotNames[slot] + ' 색상'));
        const row = el('div', '', 'avatar-color-row');
        const swatches = el('div','','avatar-swatches');
        const color = input(draft.colors[slot], 'color');
        color.setAttribute('aria-label', slotNames[slot] + ' 색상 선택');
        const hex = input(draft.colors[slot].toUpperCase());
        hex.dataset.color = slot;
        hex.setAttribute('aria-label', slotNames[slot] + ' HEX');
        hex.maxLength = 7;
        hex.pattern = '#[0-9A-Fa-f]{6}';
        const syncRow = () => {
          color.value = draft.colors[slot];
          hex.value = draft.colors[slot].toUpperCase();
          hex.setCustomValidity('');
          for (const swatch of swatches.querySelectorAll('button')) {
            swatch.setAttribute('aria-pressed', String(swatch.dataset.value === hex.value));
          }
        };
        syncRows.set(slot, syncRow);
        const setColor = (value: string) => {
          draft.colors[slot] = value;
          syncRow();
          for (const sync of syncPresets) sync();
          useDefault = false;
          updatePreview();
        };
        color.addEventListener('input', () => setColor(color.value));
        hex.addEventListener('input', () => {
          const value = hex.value.replace(/^#?/, '#');
          if (/^#[a-f\d]{6}$/i.test(value)) setColor(value);
          else hex.setCustomValidity('# 뒤에 16진수 여섯 자리를 입력하세요.');
        });
        for (const value of palette(slot)) {
          const swatch = button('', () => setColor(value));
          swatch.style.setProperty('--swatch', value);
          swatch.dataset.value = value;
          swatch.setAttribute('aria-label', slotNames[slot] + ' ' + value);
          swatch.title = value;
          swatch.setAttribute('aria-pressed', String(hex.value === value));
          swatches.append(swatch);
        }
        const custom = el('div','','avatar-custom-color');
        custom.append(color, hex);
        row.append(swatches, custom);
        group.append(row);
        return group;
      }));
      if (category !== 'hair' || !visible.length) return;
      const group = el('fieldset');
      group.append(el('legend', '염색 프리셋'));
      const row = el('div', '', 'avatar-dye-presets');
      for (const preset of catalog.hairColorPresets) {
        if (preset.stops && !twoTone) continue;
        const swatch = button(preset.label, () => {
          draft.colors.hair = preset.hair;
          draft.colors.hairAccent = preset.hairAccent;
          for (const sync of syncRows.values()) sync();
          for (const sync of syncPresets) sync();
          useDefault = false;
          updatePreview();
        });
        const colors = [preset.hair, ...(preset.stops ?? []), preset.hairAccent];
        swatch.style.setProperty('--swatch', twoTone ? 'linear-gradient(110deg,' + colors.join(',') + ')' : preset.hair);
        swatch.dataset.hairPreset = preset.id;
        const sync = () => swatch.setAttribute('aria-pressed', String(
          draft.colors.hair.toLowerCase() === preset.hair.toLowerCase() &&
          draft.colors.hairAccent.toLowerCase() === preset.hairAccent.toLowerCase()));
        syncPresets.push(sync);
        sync();
        row.append(swatch);
      }
      group.append(row);
      dyes.prepend(group);
    }

    function changeMode(on: boolean) {
      suit = on;
      office.setAttribute('aria-pressed', String(!suit));
      cleanroom.setAttribute('aria-pressed', String(suit));
      if (preview) {
        const character = preview.character;
        trackPreview(character.ready.then(() => character.setSuit(on)), '방진복 미리보기를 불러오지 못했습니다.');
      }
    }
    function updatePreview() {
      if (!preview) return;
      trackPreview(preview.character.setAvatar(structuredClone(draft)), '미리보기를 불러오지 못했습니다. 다시 선택하세요.');
    }
    function trackPreview(pending: Promise<void>, failure: string) {
      const epoch = ++update;
      status.textContent = '';
      stage.dataset.ready = 'false';
      pending.then(() => {
        if (epoch !== update) return;
        preview?.invalidate();
        stage.dataset.ready = 'true';
      }).catch(() => {
        if (epoch === update) status.textContent = failure;
      });
    }
    function refresh() { renderParts(); renderColors(); updatePreview(); }
    const reset = button('역할 기본값으로', () => {
      draft = baseline();
      useDefault = true;
      refresh();
    });
    reset.id = 'avatar-reset';
    const apply = button(options.actionLabel, async () => {
      const invalid = dyes.querySelector<HTMLInputElement>('input:invalid');
      if (invalid) { invalid.reportValidity(); return; }
      if (saving) return;
      saving = true;
      apply.disabled = close.disabled = true;
      content.inert = reset.disabled = true;
      picker.group.disabled = true;
      try {
        await options.onApply(useDefault ? undefined : structuredClone(draft), gowning);
        dialog.close();
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : '외형을 저장하지 못했습니다.';
      } finally {
        saving = false;
        content.inert = reset.disabled = apply.disabled = close.disabled = false;
        picker.group.disabled = false;
      }
    });
    apply.id = 'avatar-apply';
    footer.prepend(reset);
    footer.append(apply);
    changeMode(false);
    renderParts();
    renderColors();
    preview = mountAvatarPreview(stage, draft, options.role);
    preview.setClip(clips.value);
    const p = preview;
    await p.character.ready;
    if (dialog.open && update === 0) {
      p.invalidate();
      stage.dataset.ready = 'true';
      status.textContent = '';
    }
  } catch {
    if (dialog.open) status.textContent = '캐릭터 미리보기를 불러오지 못했습니다. 창을 닫고 다시 시도하세요.';
  }
}
