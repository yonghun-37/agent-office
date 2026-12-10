import MarkdownIt from 'markdown-it';
import { agentChoiceKey, agentOptionLabels, loadOfficeConfig, type OfficeConfig } from '../office-config';
import { loadAvatarCatalog, type AvatarLook } from '../avatar';
import type { GowningChoice } from '../gowning';
import { gowningPicker } from '../gowning-picker';
import { stackLight } from '../stack-light';
import type { Manifest } from '../types';
import { AgentDraft, type StudioAgent } from './agent-state';
import { api, button, el, field, input, listHeading, masterDetail, message, recordRow, restartMessage, select, status } from './forms';

interface StudioTeam {
  agents: StudioAgent[];
  activities: { id: string; label: string }[];
  models: string[];
  characters: { id: string; label: string; suit: string }[];
  prompts: { path: string; label: string; text: string }[];
  revision: string;
  editable: boolean;
}

interface Discovery {
  source: 'opencode' | 'fallback';
  tools: { server: string | null; tool: string; description: string }[];
}

type AppearancePatch = {avatar?: AvatarLook | null; gowning?: GowningChoice};

const markdown = MarkdownIt({ html: false, linkify: false }).disable(['image']);
const builtinTools = ['read', 'grep', 'glob', 'todowrite'];

function toggle(label: string, checked: boolean, change: (on: boolean) => void, hint = '') {
  const box = input('', 'checkbox');
  box.checked = checked;
  box.addEventListener('change', () => change(box.checked));
  const wrapper = el('label', '', 'studio-check');
  wrapper.append(box, document.createTextNode(label));
  if (hint) wrapper.title = hint;
  return { box, wrapper };
}

function choose(options: {value: string; label: string}[], chosen: string) {
  const control = el('select');
  options.forEach(o => control.add(new Option(o.label, o.value)));
  control.value = chosen;
  return control;
}

function checks(title: string) {
  const fieldset = el('fieldset', '', 'studio-checks');
  fieldset.append(el('legend', title));
  return fieldset;
}

function setValue(agent: StudioAgent, key: 'tools' | 'activities' | 'delegates_to', value: string, active: boolean) {
  agent[key] = active ? [...new Set([...agent[key], value])] : agent[key].filter(id => id !== value);
}

export async function mountAgents(host: HTMLElement, onSaved: (updated?: OfficeConfig) => Promise<void>, world: Manifest, officeConfig: () => OfficeConfig | undefined,
  agentStatus: (id:string) => 'run'|'idle'|'down', signal: AbortSignal) {
  const [initialTeam, discovered, catalog] = await Promise.all([
    api<StudioTeam>('agents'), api<Discovery>('tools'), loadAvatarCatalog().catch(() => undefined),
  ]);
  let team = initialTeam;
  let draft = new AgentDraft(team.agents, team.models);
  const permanent = new Set(world.team?.members.map(m => m.id));
  const choiceKey = (a: StudioAgent) => agentChoiceKey(a.id, a.role === 'leader' ? a.id : null, permanent);
  const identities = () => new Map(draft.agents.map(a => [a, {id:a.id, key:choiceKey(a), character:a.character}]));
  let original = identities();
  const pendingLooks = new Map<StudioAgent, AppearancePatch>();
  function appearance(a: StudioAgent) {
    const origin = original.get(a);
    return {...(origin && officeConfig()?.choices[origin.key]), ...pendingLooks.get(a)};
  }
  async function writeAppearance(a: StudioAgent, patch: AppearancePatch): Promise<OfficeConfig> {
    const response = await fetch('/office/config', {
      method:'PUT', headers:{'Content-Type':'application/json'}, redirect:'error',
      body: JSON.stringify({agent:choiceKey(a), role:a.character, ...patch}),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => undefined);
      throw new Error(typeof error?.detail === 'string' ? error.detail : '외형을 저장하지 못했습니다.');
    }
    return response.json();
  }
  let busy = false;
  const notice = status();
  const {master, body, openDetail} = masterDetail(host);
  const tabNames = ['기본', '프롬프트', '도구', '외형'];
  let activeTab = 0;
  let lights: {agent: StudioAgent; slot: HTMLElement}[] = [];
  const refreshLights = () => {
    for (const {agent, slot} of lights) {
      const state = agentStatus(agent.id);
      if (slot.dataset.state === state) continue;
      slot.dataset.state = state;
      const label = {run:'작업 중',idle:'대기',down:'오류'}[state];
      slot.replaceChildren(stackLight(state, label));
      slot.title = label;
    }
  };
  window.addEventListener('agent-office-state', refreshLights, {signal});
  function portrait(agent: StudioAgent) {
    const tile = el('span','','studio-portrait');
    tile.setAttribute('aria-hidden', 'true');
    if (!catalog) return tile;
    const avatar = appearance(agent).avatar;
    const hair = avatar?.hair ?? catalog.presets[agent.character]?.hair ?? catalog.presets.generic.hair;
    const {columns,rows,order} = catalog.thumbnails;
    const i = order.indexOf('hair/' + hair);
    if (i >= 0) {
      tile.style.backgroundSize = columns * 100 + '% ' + rows * 100 + '%';
      tile.style.backgroundPosition = (i % columns) * 100 / (columns - 1) + '% ' + Math.floor(i / columns) * 100 / (rows - 1) + '%';
    }
    return tile;
  }
  function renderList() {
    const labels = agentOptionLabels(draft.agents.map(agent => ({id:agent.id, label:agent.name || agent.id})));
    const add = button('추가', () => { draft.add(); activeTab = 0; render(); openDetail(); });
    add.setAttribute('aria-label','에이전트 추가');
    add.disabled = !team.editable || busy;
    master.replaceChildren(listHeading('팀원', draft.agents.length, add));
    lights = [];
    draft.agents.forEach((agent, i) => {
      const {row, info} = recordRow(labels[i], draft.index === i, () => {
        draft.index = i; activeTab = 0; render(); openDetail();
      });
      row.dataset.agentId = agent.id;
      row.disabled = busy;
      const meta = el('span', '', 'studio-meta');
      meta.append(el('span', '모델 ' + agent.model), el('span','도구 ' + agent.tools.length + '개'));
      const slot = el('span','','studio-agent-lamp');
      info.append(meta);
      row.prepend(portrait(agent)); row.append(slot);
      lights.push({agent, slot});
      master.append(row);
    });
    refreshLights();
  }
  function render() {
    const a = draft.current;
    renderList();
    const editor = el('form', '', 'studio-form');
    const controls = el('fieldset', '', 'studio-agent-fields');
    controls.disabled = !team.editable || busy;
    const remove = button('에이전트 삭제', () => { draft.remove(); activeTab = 0; notice.textContent = '팀을 저장하면 삭제됩니다.'; render(); });
    remove.disabled = !a || !team.editable || busy;
    body.replaceChildren(notice, editor);
    if (!a) {
      notice.textContent = '리더를 한 명 추가하세요.';
      return;
    }
    const grid = el('div', '', 'studio-grid');
    const id = input(a.id);
    id.required = true;
    id.pattern = '[a-z0-9][a-z0-9_\\-]{0,127}';
    id.addEventListener('input', () => {
      id.setCustomValidity(draft.agents.some(member => member !== a && member.id === id.value) ?
        '이미 사용 중인 ID입니다.' : '');
    });
    id.addEventListener('change', () => {
      if (id.validity.valid) {
        draft.rename(id.value);
        refreshName();
      }
    });
    const display = input(a.name);
    display.maxLength = 40; display.placeholder = a.id;
    display.addEventListener('input', () => { a.name = display.value; refreshName(); });
    const role = choose([{value:'leader',label:'리더'}, {value:'subagent',label:'서브에이전트'}], a.role);
    role.addEventListener('change', () => { a.role = role.value as StudioAgent['role']; refreshName(); });
    const model = select(team.models, a.model);
    model.addEventListener('change', () => { a.model = model.value; renderList(); });
    const character = choose(team.characters.map(c => ({value:c.id,label:c.label})), a.character);
    const suit = choose(team.characters.map(c => ({value:c.suit,label:c.label})), a.suit);
    const suitField = field('방진복', suit);
    function showSuitMode(custom: boolean) {
      suit.disabled = custom;
      suitField.firstChild!.textContent = custom ? '방진복 (외형에서 자동 적용)' : '방진복';
    }
    showSuitMode(Boolean(appearance(a).avatar));
    const picker = gowningPicker('studio-gowning', appearance(a).gowning, gowning => {
      pendingLooks.set(a, {...pendingLooks.get(a), gowning});
    });
    character.addEventListener('change', () => {
      showSuitMode(false);
      pendingLooks.set(a, {...pendingLooks.get(a), avatar:null});
      a.character = character.value;
      a.suit = team.characters.find(c => c.id === a.character)!.suit;
      suit.value = a.suit; renderList();
    });
    suit.addEventListener('change', () => { a.suit = suit.value; });
    const customize = button('외형 꾸미기', async () => {
      customize.disabled = true;
      try {
        const [office, {editAvatar}] = await Promise.all([loadOfficeConfig(), import('./avatar-editor')]);
        if (!office?.editable) throw new Error('외형 설정이 읽기 전용입니다.');
        const origin = original.get(a);
        const saved = origin ? office.choices[origin.key] : undefined;
        const current = {...saved, ...pendingLooks.get(a)};
        const template = world.team?.members.find(m => (m.character ?? m.id) === a.character);
        const accent = template?.color ?? world.spare_members?.find(m => m.id === a.character)?.color
          ?? world.characters?.[a.character]?.color;
        const immediate = origin?.id === a.id && origin.key === choiceKey(a) && origin.character === a.character;
        await editAvatar({
          role:a.character, roles:team.characters, name:a.name || a.id,
          saved:current.avatar ?? undefined, gowning:current.gowning,
          recolor:{accent, ...template?.recolor, ...saved?.recolor}, actionLabel: immediate ? '외형 저장' : '외형 적용',
          onApply: async (avatar, gowning) => {
            const patch: AppearancePatch = {};
            if (gowning !== (saved?.gowning ?? 'random')) patch.gowning = gowning;
            if (JSON.stringify(avatar) !== JSON.stringify(saved?.avatar)) patch.avatar = avatar ?? null;
            if (immediate) {
              const updated = Object.keys(patch).length ? await writeAppearance(a, patch) : undefined;
              pendingLooks.delete(a);
              notice.textContent = '외형을 저장했습니다.';
              await onSaved(updated);
            } else {
              pendingLooks.set(a, patch);
              notice.textContent = '팀을 저장하면 외형이 적용됩니다.';
            }
            showSuitMode(Boolean(avatar));
            picker.set(gowning);
            renderList();
          },
        });
      } catch (e) { notice.textContent = message(e); }
      finally { customize.disabled = false; }
    });
    customize.setAttribute('aria-haspopup','dialog');
    const nameHeading = el('h3', a.name || a.id);
    const header = el('div','','studio-detail-heading');
    const roleLabel = () => a.role === 'leader' ? '리더' : '서브에이전트';
    const identity = () => a.name && a.name !== a.id ? a.id : roleLabel();
    header.append(nameHeading, el('span', identity()));
    function refreshName() {
      nameHeading.textContent = a.name || a.id;
      header.lastElementChild!.textContent = identity();
      renderList();
    }
    const tabs = el('div','','studio-tabs');
    tabs.setAttribute('role','tablist');
    tabs.setAttribute('aria-label','에이전트 상세');
    const panes = tabNames.map((_, i) => {
      const pane = el('section','','studio-tabpanel');
      pane.setAttribute('role','tabpanel');
      pane.id = 'studio-agent-pane-' + i;
      pane.setAttribute('aria-labelledby','studio-agent-tab-' + i);
      return pane;
    });
    function showTab(index: number) {
      activeTab = index;
      if (index === 1 && team.editable && !busy) void requestPreview();
      panes.forEach((pane, i) => {
        pane.hidden = i !== index;
        const tab = tabs.children[i] as HTMLButtonElement;
        tab.setAttribute('aria-selected', String(i === index));
        tab.tabIndex = i === index ? 0 : -1;
      });
    }
    tabNames.forEach((label,i) => {
      const tab = button(label, () => showTab(i));
      tab.setAttribute('role','tab');
      tab.setAttribute('aria-controls',panes[i].id);
      tab.id = 'studio-agent-tab-' + i;
      tab.onkeydown = e => {
        const next = {ArrowRight:(i+1)%4,ArrowLeft:(i+3)%4,Home:0,End:3}[e.key];
        if (next === undefined) return;
        e.preventDefault(); showTab(next); (tabs.children[next] as HTMLButtonElement).focus();
      };
      tabs.append(tab);
      panes[i].addEventListener('invalid', () => showTab(i), true);
    });
    grid.append(field('표시 이름', display), field('ID', id), field('역할', role), field('모델 별칭', model));
    panes[0].append(grid);
    const appearanceSection = el('div','','studio-appearance');
    appearanceSection.append(portrait(a), customize);
    const clothing = el('div','','studio-grid');
    clothing.append(field('캐릭터', character), suitField);
    panes[3].append(appearanceSection, clothing, picker.group);
    const description = el('textarea');
    description.rows = 2;
    description.value = a.description;
    description.addEventListener('input', () => { a.description = description.value; });
    panes[0].append(field('설명', description));
    const tuning = el('details');
    tuning.append(el('summary','생성 매개변수'));
    const tuningGrid = el('div','','studio-grid');
    for (const [key, label, lo, step] of [['temperature','생성 온도','0','0.01'], ['max_tokens','최대 출력 토큰','1','1']] as const) {
      const number = input(a[key]?.toString() ?? '', 'number');
      number.min = lo; number.step = step;
      if (key === 'temperature') number.max = '2';
      number.addEventListener('input', () => {
        if (number.value === '') delete a[key];
        else a[key] = number.valueAsNumber;
      });
      tuningGrid.append(field(label, number));
    }
    tuning.append(tuningGrid);
    panes[0].append(tuning);
    const delegates = checks('위임 대상');
    const candidates = draft.agents.filter(target => target !== a && target.role === 'subagent');
    for (const target of candidates) delegates.append(toggle(target.name || target.id, a.delegates_to.includes(target.id),
      on => setValue(a, 'delegates_to', target.id, on)).wrapper);
    if (!candidates.length) delegates.append(el('small', '다른 서브에이전트를 추가하면 선택할 수 있습니다.'));
    panes[0].append(delegates);
    const activities = checks('담당 활동');
    for (const activity of team.activities) {
      const owner = draft.owner(activity.id);
      const {box, wrapper} = toggle(activity.label, a.activities.includes(activity.id), on => setValue(a, 'activities', activity.id, on));
      if (owner) {
        box.disabled = true;
        wrapper.append(el('small', (owner.name || owner.id) + ' 담당'));
      }
      activities.append(wrapper);
    }
    panes[0].append(activities);
    const tools = el('section', '', 'studio-section');
    tools.append(el('h3', '허용 도구'));
    if (discovered.source === 'fallback') tools.append(el('small', 'opencode에 연결할 수 없어 팀 설정과 최근 관측 도구를 표시합니다.'));
    const groups = new Map<string, Map<string, string>>([['opencode 기본', new Map(builtinTools.map(id => [id,'']))]]);
    for (const item of discovered.tools) {
      const name = item.server ?? 'opencode 기본';
      if (!groups.has(name)) groups.set(name, new Map());
      groups.get(name)!.set(item.server ? item.server.replace(/[^a-zA-Z0-9_-]/g, '_') + '_' + item.tool : item.tool, item.description);
    }
    // Retain wildcard grants and tools temporarily missing from live discovery.
    const known = new Set([...groups.values()].flatMap(group => [...group.keys()]));
    const extra = a.tools.filter(t => !known.has(t));
    if (extra.length) groups.set('기존 허용 도구', new Map(extra.map(t => [t,''])));
    for (const [server, entries] of groups) {
      const boxes = checks(server);
      const children: HTMLInputElement[] = [];
      const all = toggle(server + ' 전체 선택', false, on => {
        for (const [toolId] of entries) setValue(a, 'tools', toolId, on);
        children.forEach(box => { box.checked = on; });
      });
      const syncGroup = () => {
        const count = children.filter(box => box.checked).length;
        all.box.checked = count === children.length;
        all.box.indeterminate = count > 0 && count < children.length;
      };
      if (entries.size > 1) boxes.append(all.wrapper);
      for (const [toolId, detail] of entries) {
        const child = toggle(toolId, a.tools.includes(toolId), on => { setValue(a, 'tools', toolId, on); syncGroup(); }, detail);
        boxes.append(child.wrapper);
        children.push(child.box);
      }
      syncGroup();
      tools.append(boxes);
    }
    tools.append(toggle('쓰기 도구 허용', a.allow_write, on => { a.allow_write = on; }).wrapper);
    tools.addEventListener('change', renderList);
    panes[2].append(tools);
    const prompt = el('textarea');
    prompt.rows = 13;
    prompt.value = a.prompt;
    const promptPreview = el('details');
    const output = el('article', '', 'studio-prompt-preview');
    const updatePrompt = () => { if (promptPreview.open) output.innerHTML = markdown.render(a.prompt); };
    prompt.addEventListener('input', () => { a.prompt = prompt.value; updatePrompt(); });
    const templates = choose([{value:'',label:'직접 편집'}, ...team.prompts.map(p => ({value:p.path,label:p.label})),
      ...draft.agents.filter(agent => agent !== a).map(agent => ({value:'agent/' + agent.id,label:agent.name || agent.id}))], '');
    templates.addEventListener('change', () => {
      const chosen = team.prompts.find(p => p.path === templates.value)?.text ??
        draft.agents.find(agent => 'agent/' + agent.id === templates.value)?.prompt;
      if (chosen !== undefined) { prompt.value = a.prompt = chosen; updatePrompt(); }
    });
    const promptColumns = el('div','','studio-prompt-columns');
    const write = el('div'), effect = el('section','','studio-preview-panel');
    const chips = el('div','','studio-chips');
    for (const [label, variable] of [['팀 명단','team'], ['허용 도구','tools'], ['담당 활동','activities']]) {
      const token = '{{' + variable + '}}';
      const insert = button(token, () => {
        prompt.setRangeText(token, prompt.selectionStart, prompt.selectionEnd, 'end');
        a.prompt = prompt.value; updatePrompt(); prompt.focus();
      });
      insert.title = label + ' 삽입';
      chips.append(insert);
    }
    promptPreview.append(el('summary','서식 미리보기'), output);
    promptPreview.addEventListener('toggle', updatePrompt);
    write.append(field('프롬프트 가져오기', templates), field('시스템 프롬프트', prompt), chips, promptPreview);
    const previewDoc = el('div', '현재 팀 설정을 반영한 프롬프트를 확인하세요.', 'studio-effect');
    const generated = el('details');
    const source = el('div','','studio-effect');
    generated.append(el('summary','생성 파일 보기'), source);
    generated.hidden = true;
    const preview = button('효과 미리보기', () => void requestPreview());
    async function requestPreview() {
      if (preview.disabled) return;
      preview.disabled = true;
      try {
        const result = await api<{document:string}>('agents/preview','POST',{agents:draft.agents,id:a.id});
        const end = result.document.indexOf('\n---\n');
        const body = end >= 0 && result.document.startsWith('---\n') ? result.document.slice(end+5) : result.document;
        previewDoc.textContent = body.trim();
        source.textContent = result.document;
        generated.hidden = false;
      } catch (error) { notice.textContent = message(error); }
      finally { preview.disabled = false; }
    }
    effect.append(preview, previewDoc, generated);
    promptColumns.append(write,effect);
    panes[1].append(promptColumns);
    const actions = el('div','','studio-actions studio-save-row');
    const save = el('button', '팀 저장', 'studio-primary');
    save.type = 'submit'; save.disabled = !team.editable || busy;
    actions.append(remove, save);
    controls.append(...panes);
    showTab(activeTab);
    editor.append(header, tabs, controls, actions);
    editor.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy || !team.editable) return;
      busy = true;
      render();
      let teamSaved = false;
      try {
        const renamed = draft.agents.filter(agent => original.has(agent) && original.get(agent)!.id !== agent.id);
        if (renamed.length) {
          const office = await loadOfficeConfig();
          if (!office) throw new Error('현재 팀 외형을 읽을 수 없습니다.');
          for (const agent of renamed) {
            const saved = office.choices[original.get(agent)!.key];
            const patch = {...pendingLooks.get(agent)};
            if (saved?.avatar && patch.avatar === undefined) patch.avatar = saved.avatar;
            if (saved?.gowning && !patch.gowning) patch.gowning = saved.gowning;
            if (Object.keys(patch).length) pendingLooks.set(agent, patch);
          }
        }
        team = await api<StudioTeam>('agents','PUT',{agents:draft.agents,revision:team.revision});
        teamSaved = true;
        original = identities();
        let updated: OfficeConfig | undefined;
        for (const agent of draft.agents) {
          const patch = pendingLooks.get(agent);
          if (patch && Object.keys(patch).length) updated = await writeAppearance(agent, patch);
          pendingLooks.delete(agent);
        }
        const selected = draft.index;
        draft = new AgentDraft(team.agents, team.models);
        draft.index = Math.min(selected, draft.agents.length - 1);
        original = identities();
        pendingLooks.clear();
        notice.textContent = restartMessage;
        await onSaved(updated);
      } catch (error) {
        notice.textContent = teamSaved ? '팀은 저장했습니다. ' + message(error) + ' 팀 저장을 눌러 다시 시도하세요.' : message(error);
        if (teamSaved) onSaved();
      } finally { busy = false; render(); }
    });
  }
  render();
}
