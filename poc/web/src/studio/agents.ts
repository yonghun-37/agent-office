import MarkdownIt from 'markdown-it';
import { agentChoiceKey, agentOptionLabels, loadOfficeConfig, type OfficeConfig } from '../office-config';
import type { AvatarLook } from '../avatar';
import type { Manifest } from '../types';
import { AgentDraft, type StudioAgent } from './agent-state';
import { api, button, el, field, input, message, restartMessage, select, status } from './forms';

interface StudioTeam {
  agents: StudioAgent[];
  activities: { id: string; label: string }[];
  models: string[];
  characters: { id: string; label: string; suit: string }[];
  prompts: { path: string; label: string; text: string }[];
  revision: string;
  available_desks: number;
  editable: boolean;
}

interface Discovery {
  source: 'opencode' | 'fallback';
  tools: { server: string | null; tool: string; description: string }[];
}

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

export async function mountAgents(host: HTMLElement, onSaved: () => void, world: Manifest, officeConfig: () => OfficeConfig | undefined) {
  let [team, discovered] = await Promise.all([api<StudioTeam>('agents'), api<Discovery>('tools')]);
  let draft = new AgentDraft(team.agents, team.models);
  const permanent = new Set(world.team?.members.map(m => m.id));
  const choiceKey = (a: StudioAgent) => agentChoiceKey(a.id, a.role === 'leader' ? a.id : null, permanent);
  const identities = () => new Map(draft.agents.map(a => [a, {id:a.id, key:choiceKey(a), character:a.character}]));
  let original = identities();
  const pendingAvatars = new Map<StudioAgent, AvatarLook | undefined>();
  async function writeAvatar(a: StudioAgent, avatar?: AvatarLook) {
    const response = await fetch('/office/config', {
      method:'PUT', headers:{'Content-Type':'application/json'}, redirect:'error',
      body: JSON.stringify({agent:choiceKey(a), role:a.character, avatar:avatar ?? null}),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => undefined);
      throw new Error(typeof error?.detail === 'string' ? error.detail : '외형을 저장하지 못했습니다.');
    }
  }
  let busy = false;
  const notice = status();
  function render() {
    const a = draft.current;
    const editor = el('form', '', 'studio-form');
    const controls = el('fieldset', '', 'studio-agent-fields');
    controls.disabled = !team.editable || busy;
    const labels = agentOptionLabels(draft.agents.map(agent => ({id: agent.id, label: agent.name || agent.id})));
    const picker = choose(labels.map((label, i) => ({value: String(i), label})), String(draft.index));
    picker.addEventListener('change', () => { draft.index = Number(picker.value); render(); });
    const top = el('div', '', 'studio-actions');
    const add = button('에이전트 추가', () => { draft.add(); render(); });
    add.disabled = !team.editable || busy;
    picker.disabled = busy;
    top.append(field('편집할 에이전트', picker), add);
    const remove = button('에이전트 삭제', () => { draft.remove(); notice.textContent = '팀을 저장하면 삭제됩니다.'; render(); });
    remove.disabled = !a || !team.editable || busy;
    top.append(remove);
    host.replaceChildren(top, notice, editor);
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
        picker.selectedOptions[0].text = a.name || a.id;
      }
    });
    const display = input(a.name);
    display.maxLength = 40;
    display.addEventListener('input', () => { a.name = display.value; picker.selectedOptions[0].text = a.name || a.id; });
    const role = choose([{value:'leader',label:'리더'}, {value:'subagent',label:'서브에이전트'}], a.role);
    role.addEventListener('change', () => { a.role = role.value as StudioAgent['role']; });
    const model = select(team.models, a.model);
    model.addEventListener('change', () => { a.model = model.value; });
    const character = choose(team.characters.map(c => ({value:c.id,label:c.label})), a.character);
    const suit = choose(team.characters.map(c => ({value:c.suit,label:c.label})), a.suit);
    const suitField = field('방진복', suit);
    function showSuitMode(custom: boolean) {
      suit.disabled = custom;
      suitField.firstChild!.textContent = custom ? '방진복 · 외형에서 자동 적용' : '방진복';
    }
    const existing = original.get(a);
    showSuitMode(Boolean(pendingAvatars.has(a) ? pendingAvatars.get(a) : existing && officeConfig()?.choices[existing.key]?.avatar));
    character.addEventListener('change', () => {
      showSuitMode(false);
      pendingAvatars.set(a, undefined);
      a.character = character.value;
      a.suit = team.characters.find(c => c.id === a.character)!.suit;
      suit.value = a.suit;
    });
    suit.addEventListener('change', () => { a.suit = suit.value; });
    const customize = button('외형 꾸미기', async () => {
      customize.disabled = true;
      try {
        const [office, {editAvatar}] = await Promise.all([loadOfficeConfig(), import('./avatar-editor')]);
        if (!office?.editable) throw new Error('외형 설정이 읽기 전용입니다.');
        const origin = original.get(a);
        const saved = origin ? office.choices[origin.key] : undefined;
        const template = world.team?.members.find(m => (m.character ?? m.id) === a.character);
        const accent = template?.color ?? world.spare_members?.find(m => m.id === a.character)?.color
          ?? world.characters?.[a.character]?.color;
        const immediate = origin?.id === a.id && origin.key === choiceKey(a) && origin.character === a.character;
        await editAvatar({
          role:a.character, roles:team.characters, name:a.name || a.id,
          saved:pendingAvatars.has(a) ? pendingAvatars.get(a) : saved?.avatar,
          recolor:{accent, ...template?.recolor, ...saved?.recolor}, actionLabel: immediate ? '외형 저장' : '외형 적용',
          onApply: async avatar => {
            if (immediate) {
              await writeAvatar(a, avatar);
              pendingAvatars.delete(a);
              notice.textContent = '외형을 저장했습니다.';
              onSaved();
            } else {
              pendingAvatars.set(a, avatar);
              notice.textContent = '팀을 저장하면 외형이 적용됩니다.';
            }
            showSuitMode(Boolean(avatar));
          },
        });
      } catch (e) { notice.textContent = message(e); }
      finally { customize.disabled = false; }
    });
    customize.setAttribute('aria-haspopup','dialog');
    grid.append(field('ID', id), field('표시 이름', display), field('역할', role), field('모델 별칭', model),
      field('캐릭터', character), suitField);
    controls.append(grid, customize);
    const description = el('textarea');
    description.rows = 2;
    description.value = a.description;
    description.addEventListener('input', () => { a.description = description.value; });
    controls.append(field('설명', description));
    const tuning = el('details');
    tuning.append(el('summary','생성 매개변수'));
    const tuningGrid = el('div','','studio-grid');
    for (const [key, label, lo, step] of [['temperature','Temperature','0','0.01'], ['max_tokens','최대 출력 토큰','1','1']] as const) {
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
    controls.append(tuning);
    const delegates = checks('위임 대상');
    const candidates = draft.agents.filter(target => target !== a && target.role === 'subagent');
    for (const target of candidates) delegates.append(toggle(target.name || target.id, a.delegates_to.includes(target.id),
      on => setValue(a, 'delegates_to', target.id, on)).wrapper);
    if (!candidates.length) delegates.append(el('small', '다른 서브에이전트를 추가하면 선택할 수 있습니다.'));
    controls.append(delegates);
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
    controls.append(activities);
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
    controls.append(tools);
    const prompt = el('textarea');
    prompt.rows = 7;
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
    controls.append(field('프롬프트 가져오기', templates), field('시스템 프롬프트', prompt),
      el('small', '팀 명단 {{team}}, 허용 도구 {{tools}}, 담당 활동 {{activities}}를 사용할 수 있습니다.'));
    promptPreview.append(el('summary','Markdown 미리보기'), output);
    promptPreview.addEventListener('toggle', updatePrompt);
    controls.append(promptPreview);
    const actions = el('div','','studio-actions');
    const previewDoc = el('pre', '', 'studio-effect');
    previewDoc.hidden = true;
    const preview = button('효과 미리보기', async () => {
      try {
        const result = await api<{document:string}>('agents/preview','POST',{agents:draft.agents,id:a.id});
        previewDoc.textContent = result.document;
        previewDoc.hidden = false;
      } catch (error) { notice.textContent = message(error); }
    });
    const save = el('button', '팀 저장', 'studio-primary');
    save.type = 'submit'; save.disabled = !team.editable || busy;
    actions.append(preview, save);
    const overflow = draft.agents.length - team.available_desks;
    if (overflow > 0) {
      const waiting = draft.agents.filter(agent => agent.role !== 'leader').slice(team.available_desks - 1);
      editor.append(el('p', '배치 가능한 자리 ' + team.available_desks + '개 · 자리 없는 에이전트 ' +
        overflow + '명 (' + waiting.map(agent => agent.name || agent.id).join(', ') + ')', 'studio-status'));
    }
    editor.append(controls, actions, previewDoc);
    editor.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy || !team.editable) return;
      busy = true;
      render();
      let teamSaved = false;
      try {
        const renamed = draft.agents.filter(agent => original.has(agent) &&
          original.get(agent)!.id !== agent.id && !pendingAvatars.has(agent));
        if (renamed.length) {
          const office = await loadOfficeConfig();
          if (!office) throw new Error('현재 팀 외형을 읽을 수 없습니다.');
          for (const agent of renamed) {
            const avatar = office.choices[original.get(agent)!.key]?.avatar;
            if (avatar) pendingAvatars.set(agent, avatar);
          }
        }
        team = await api<StudioTeam>('agents','PUT',{agents:draft.agents,revision:team.revision});
        teamSaved = true;
        original = identities();
        for (const agent of draft.agents) {
          if (!pendingAvatars.has(agent)) continue;
          await writeAvatar(agent, pendingAvatars.get(agent));
          pendingAvatars.delete(agent);
        }
        const selected = draft.index;
        draft = new AgentDraft(team.agents, team.models);
        draft.index = Math.min(selected, draft.agents.length - 1);
        original = identities();
        pendingAvatars.clear();
        notice.textContent = restartMessage;
        onSaved();
      } catch (error) {
        notice.textContent = teamSaved ? '팀은 저장했습니다. ' + message(error) + ' 팀 저장을 눌러 다시 시도하세요.' : message(error);
        if (teamSaved) onSaved();
      } finally { busy = false; render(); }
    });
  }
  render();
}
