import type { ActivityRule, OfficeConfig } from '../office-config';
import type { Manifest } from '../types';
import { api, button, el, field, input, message, select, status } from './forms';
import { activityPlaces } from './places';
import { assignRule, suggestActivity, testRules, type Tool } from './rules.ts';

interface Definition {
  id: string; label: string; chat_verb: string; zone: 'office'|'cleanroom'; places: string[]; motion?: string; owner?: string;
}
interface Definitions { activities: Definition[]; agents: string[]; editable: boolean; revision: string }
interface Inventory { source: 'opencode'|'fallback'; servers: string[]; tools: Tool[] }
const keyFor = (t: Tool) => t.server ? t.server + ':' + t.tool : t.tool;
const fallback = 'opencode 도구 목록을 가져올 수 없어 팀 설정과 최근 호출을 표시합니다.';

function activitySelect(activities: Definition[], value: string, label: string, empty = '') {
  const picker = el('select');
  picker.setAttribute('aria-label', label);
  if (empty) picker.add(new Option(empty, ''));
  for (const item of activities) picker.add(new Option(item.label, item.id));
  picker.value = value;
  return picker;
}

function control(text: string, title: string, disabled: boolean, action: () => void) {
  const item = button(text, action);
  item.setAttribute('aria-label', title);
  item.disabled = disabled;
  return item;
}

export async function mountMapping(host: HTMLElement, onSaved: () => void, world: Manifest) {
  const [found, definitions, mapping, config] = await Promise.all([
    api<Inventory>('tools'), api<Definitions>('activities'), api<{rules: ActivityRule[]; editable:boolean; revision:string}>('mapping'),
    fetch('/office/config').then(r => r.ok ? r.json() as Promise<OfficeConfig> : undefined),
  ]);
  const {activities} = definitions;
  const places = activityPlaces(world);
  const choices = Object.entries(config?.choices ?? {});
  const members = new Map(world.team?.members.map(m => [m.id, m.label]));
  const activityDetails = (activity?: Definition) => {
    if (!activity) return '';
    const [id, choice] = choices.find(([,c]) => c.activities.includes(activity.id)) ?? [];
    const owner = choice?.name ?? activity.owner ?? (id && (members.get(id) ?? id));
    const bound = places.filter(p => p.clean === (activity.zone === 'cleanroom') &&
      activity.places.some(s => p.selectors.has(s))).map(p => p.station.label);
    return (owner ?? '담당 미지정') + ' · ' + (bound.length ? [...new Set(bound)].join(', ') : activity.places.join(', ') || '기본 위치');
  };
  let rules = mapping.rules.slice();
  let inventory = found;
  let dirty = false, saving = false;
  const notice = status(), discovery = el('p'), toolbar = el('div', '', 'studio-actions');
  const search = input('', 'search'), list = el('div'), editor = el('div'), tester = input(), result = el('output');
  const save = button('매핑 저장', async () => {
    if (saving) return;
    saving = save.disabled = true;
    const submitted = JSON.stringify(rules);
    try {
      const saved = await api<{revision:string}>('mapping', 'PUT', {rules, revision:mapping.revision});
      mapping.revision = saved.revision;
      dirty = submitted !== JSON.stringify(rules);
      notice.textContent = dirty ? '저장 후 추가로 변경한 규칙이 있습니다.' : '매핑을 저장했습니다. 새 규칙을 사무실에 적용했습니다.';
      onSaved();
    } catch (e) { notice.textContent = message(e); }
    finally { saving = false; save.disabled = !dirty || !mapping.editable; }
  });
  save.className = 'studio-primary';
  save.disabled = true;
  const refresh = button('도구 불러오기', async () => {
    refresh.disabled = true;
    try { inventory = await api<Inventory>('tools'); renderTools(); showResult(); }
    catch (e) { notice.textContent = message(e); }
    finally { refresh.disabled = false; }
  });
  toolbar.append(refresh, save);
  const markDirty = () => {
    dirty = true; notice.textContent = '저장하지 않은 규칙이 있습니다.'; save.disabled = saving || !mapping.editable;
    renderTools(); showResult();
  };
  const changed = () => { markDirty(); renderRules(); };
  function pick(t: Tool, activity: string) {
    const key = keyFor(t);
    rules = activity ? assignRule(rules, key, activity, t.description) : rules.filter(r => r.match !== key);
    changed();
  }
  function renderTools() {
    discovery.textContent = inventory.source === 'fallback' ? fallback : 'opencode에서 현재 사용할 수 있는 도구입니다.';
    list.replaceChildren();
    const term = search.value.toLowerCase().trim();
    for (const server of [null, ...inventory.servers]) {
      const rows = inventory.tools.filter(t => t.server === server &&
        (keyFor(t) + ' ' + t.description).toLowerCase().includes(term));
      if (!rows.length && term) continue;
      const group = el('section', '', 'studio-tool-group');
      const heading = el('h3', server ?? 'opencode 내장 도구');
      group.append(heading);
      if (server) {
        const key = server + ':*';
        const rule = rules.find(r => r.match === key);
        const select = activitySelect(activities, rule?.activity ?? '', key + ' 서버 전체 활동', '서버 전체 규칙 없음');
        select.disabled = !mapping.editable;
        select.onchange = () => {
          const previous = rules.findIndex(r => r.match === key);
          if (previous >= 0) {
            if (select.value) rules[previous] = {...rules[previous], activity: select.value};
            else rules.splice(previous, 1);
          } else if (select.value) rules.push({match:key, activity:select.value});
          changed();
        };
        group.append(field('서버 전체 규칙', select));
      }
      if (!rows.length) group.append(el('p', '발견된 도구가 없습니다.'));
      else {
        const table = el('table');
        const header = table.createTHead().insertRow();
        for (const title of ['도구', '활동', '담당 · 장소']) header.append(el('th', title));
        const body = table.createTBody();
        for (const t of rows) {
          const key = keyFor(t);
          const matched = rules[testRules(rules, key, t.description)];
          const a = activities.find(a => a.id === matched?.activity);
          const row = body.insertRow(), name = row.insertCell();
          name.append(el('code', t.tool));
          if (t.description) name.append(el('small', t.description));
          if (!matched) {
            row.className = 'studio-unmapped';
            name.append(el('small', '미매핑', 'studio-map-missing'));
          }
          const cell = row.insertCell();
          const selector = activitySelect(activities, a?.id ?? '', key + ' 활동', '미매핑 · 책상 작업');
          selector.disabled = !mapping.editable;
          selector.onchange = () => pick(t, selector.value);
          // Removing an exact rule can reveal a server rule. Edit broad rules in their own rows.
          if (matched && matched.match !== key) selector.options[0].disabled = true;
          cell.append(selector);
          const suggested = !matched && suggestActivity(t);
          if (suggested && mapping.editable) {
            const target = activities.find(a => a.id === suggested);
            if (target) cell.append(button(target.label + ' 추천 적용', () => pick(t, target.id)));
          }
          row.insertCell().textContent = activityDetails(a ?? activities.find(a => a.id === 'other'));
        }
        group.append(table);
      }
      list.append(group);
    }
    if (!list.children.length) list.append(el('p', '검색 결과가 없습니다.'));
  }
  function renderRules() {
    editor.replaceChildren();
    const sequence = el('ol', '', 'studio-map-order');
    for (const [i, rule] of rules.entries()) {
      const item = el('li'), pattern = input(rule.match);
      pattern.setAttribute('aria-label', (i + 1) + '번 규칙 패턴');
      const choice = activitySelect(activities, rule.activity, (i + 1) + '번 규칙 활동');
      choice.disabled = pattern.disabled = !mapping.editable;
      pattern.oninput = () => { rule.match = pattern.value.trim(); markDirty(); };
      choice.onchange = () => { rule.activity = choice.value; changed(); };
      const move = (distance:number) => {
        rules.splice(i + distance, 0, ...rules.splice(i, 1)); changed();
        (editor.querySelectorAll('li')[i + distance]?.querySelector('input'))?.focus();
      };
      item.append(pattern, choice,
        control('↑', (i+1)+'번 위로', !mapping.editable || !i, () => move(-1)),
        control('↓', (i+1)+'번 아래로', !mapping.editable || i === rules.length - 1, () => move(1)),
        control('삭제', (i+1)+'번 삭제', !mapping.editable, () => {rules.splice(i, 1); changed();}));
      sequence.append(item);
    }
    const add = button('규칙 추가', () => {
      rules.push({match:'', activity:'other'}); changed(); sequenceFocus();
    });
    function sequenceFocus() { editor.querySelector<HTMLInputElement>('li:last-child input')?.focus(); }
    add.disabled = !mapping.editable;
    editor.append(sequence, add);
  }
  function showResult() {
    const typed = tester.value.trim();
    const bare = inventory.tools.filter(t => t.tool === typed);
    const match = inventory.tools.find(t => keyFor(t) === typed ||
      t.server && t.server.replace(/[^a-zA-Z0-9_-]/g,'_') + '_' + t.tool === typed) ?? (bare.length === 1 ? bare[0] : undefined);
    if (!match && bare.length > 1) { result.textContent = '서버 이름을 포함해 입력하세요. ' + bare.map(keyFor).join(', '); return; }
    const key = match ? keyFor(match) : typed;
    const i = testRules(rules, key, match?.description);
    result.textContent = !typed ? '' : i < 0 ? '일치하는 규칙 없음 · 책상 작업' :
      (i+1) + '번 ' + rules[i].match + ' → ' + (activities.find(a => a.id === rules[i].activity)?.label ?? rules[i].activity);
  }
  result.setAttribute('aria-live', 'polite');
  tester.oninput = showResult;
  search.oninput = renderTools;
  const details = el('details'), summary = el('summary', '규칙 순서 편집');
  details.append(summary, el('p', '위에서 처음 일치한 규칙을 적용합니다. keyword:단어는 도구 이름과 설명에서 찾습니다.'), editor);
  host.replaceChildren(toolbar, notice, discovery, field('도구 검색', search), field('규칙 테스트', tester), result, details, list);
  renderTools(); renderRules(); showResult();
}

export async function mountActivities(host: HTMLElement, onSaved: () => void, world: Manifest) {
  const doc = await api<Definitions>('activities');
  let records = doc.activities.slice();
  const allPlaces = activityPlaces(world);
  const feedback = status(), editor = el('div'), choices = el('div', '', 'studio-actions');
  host.replaceChildren(choices, editor, feedback);
  function render(current: string) {
    const selected = records.find(a => a.id === current);
    const nav = activitySelect(records, current, '활동 선택', '새 활동');
    nav.onchange = () => { feedback.textContent = ''; render(nav.value); };
    const add = button('새 활동', () => render('')); add.disabled = !doc.editable;
    choices.replaceChildren(field('활동 선택', nav), add);
    const form = el('form', '', 'studio-form'), fs = el('fieldset');
    fs.disabled = !doc.editable;
    const id = input(current), label = input(selected?.label), verb = input(selected?.chat_verb);
    id.required = label.required = true; id.readOnly = !!selected;
    id.pattern = '[a-z0-9][a-z0-9_\\-]{0,63}';
    const zone = select(['office','cleanroom'], selected?.zone ?? 'office');
    zone.options[0].text = '사무실'; zone.options[1].text = '팹 클린룸';
    const places = input(selected?.places.join(', ')), motion = input(selected?.motion);
    const clips = el('datalist');
    clips.id = 'studio-activity-clips';
    for (const name of ['typing','typing_fast','read_screen','think','mouse_click','operate_panel','inspect_crouch',
      'clipboard_check','point_screen_explain','write_whiteboard','present']) clips.append(new Option(name));
    motion.setAttribute('list', clips.id);
    motion.placeholder = '장소 기본 동작';
    const owner = select(['', ...doc.agents], selected?.owner ?? '');
    owner.options[0].text = '담당 미지정';
    const known = el('select');
    known.setAttribute('aria-label', '연결할 장소 또는 그룹');
    function updatePlaces() {
      const options = new Map<string,string>();
      for (const p of allPlaces.filter(p => p.clean === (zone.value === 'cleanroom'))) {
        for (const s of p.selectors) options.set(s, s.includes(':') ? s : p.station.label + ' (' + s + ')');
      }
      known.replaceChildren(new Option('장소 또는 그룹 추가', ''), ...Array.from(options, ([id,name]) => new Option(name,id)));
    }
    zone.onchange = updatePlaces;
    known.onchange = () => {
      const items = new Set(places.value.split(',').map(s => s.trim()).filter(Boolean));
      if (known.value) items.add(known.value);
      places.value = Array.from(items).join(', '); known.value = '';
    };
    updatePlaces();
    const save = button('활동 저장'); save.type = 'submit'; save.className = 'studio-primary';
    fs.append(field('활동 ID', id), field('활동 이름', label), field('대화 표현', verb), field('구역',zone),
      field('장소', places), known, field('동작',motion), clips, field('담당자',owner), save);
    if (selected && !['other','glossary','library','catalog','structure','terminal','histogram','anomaly','validation'].includes(current)) {
      fs.append(button('활동 삭제', async () => {
        if (confirm(label.value + ' 활동을 삭제할까요?')) await publish(records.filter(a => a !== selected), 'other');
      }));
    }
    async function publish(newRecords: Definition[], target: string) {
      fs.disabled = true;
      try {
        const saved = await api<Definitions>('activities', 'PUT', {activities:newRecords, revision:doc.revision});
        doc.revision = saved.revision;
        records = saved.activities; feedback.textContent = '활동을 저장했습니다.'; render(target); onSaved();
      } catch (e) { feedback.textContent = message(e); fs.disabled = !doc.editable; }
    }
    form.onsubmit = async e => {
      e.preventDefault();
      const entry: Definition = { id:id.value.trim(), label:label.value.trim(), chat_verb:verb.value.trim() || label.value.trim(),
        zone:zone.value as Definition['zone'], places:places.value.split(',').map(s => s.trim()).filter(Boolean),
        ...(motion.value.trim() && {motion:motion.value.trim()}), ...(owner.value && {owner:owner.value}) };
      await publish(selected ? records.map(r => r === selected ? entry : r) : [...records, entry], entry.id);
    };
    form.append(fs); editor.replaceChildren(form);
  }
  render(records[0]?.id ?? '');
}
