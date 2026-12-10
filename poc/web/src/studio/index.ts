import './studio.css';
import './admin.css';
import type {Manifest} from '../types';
import type {OfficeConfig} from '../office-config';
import {defaultDisplay, validateDisplay} from '../display-settings';
import {mountLabelSettings, type SceneLabelEditor} from './label-settings';
import {adminRequest} from '../admin-request';
import {api, button, el, field, message, status, type Runtime} from './forms';
import {connections} from './connections';
import {workspacePage} from './workspace';
import {sessionsPage} from './sessions';
import {mountAgents} from './agents';
import {mountMapping, mountActivities} from './mapping';
import legacyMarkup from './legacy-panel.html?raw';
import type {OfficePanel} from '../office-panel';

function displayPage(host:HTMLElement, config:OfficeConfig | undefined, onSaved: (config:OfficeConfig)=>void, labels?: SceneLabelEditor) {
  const settings = config?.display ?? defaultDisplay;
  const choice = (values: string[][], value: string) => {
    const select = el('select');
    values.forEach(([id, name]) => select.add(new Option(name, id)));
    select.value = value;
    return select;
  };
  const mode = choice([['day','낮'],['night','밤'],['auto','자동']],settings.mode);
  const preset = choice([['front','정면'],['iso','아이소'],['top','위에서']],settings.cameraPreset);
  const hour = (v:number) => {
    const input = el('input');
    input.type = 'number'; input.min = '0'; input.max = '23'; input.required = true; input.value = String(v);
    return input;
  };
  const sunrise = hour(settings.sunrise), sunset = hour(settings.sunset);
  const form = el('form','','studio-resource');
  const result = status(), fields = el('fieldset');
  fields.disabled = !config?.editable;
  const hours = el('div','','studio-grid');
  hours.append(field('일출 시각',sunrise),field('일몰 시각',sunset));
  const save = button('화면 설정 저장'); save.type = 'submit'; save.className = 'studio-primary';
  fields.append(el('h3','지도 기본값'),field('풍경',mode),hours,field('기본 카메라',preset),save);
  form.append(fields,result); host.replaceChildren(form);
  mountLabelSettings(host,config,onSaved,labels);
  form.onsubmit = async event => {
    event.preventDefault();
    const display = {mode:mode.value, sunrise:sunrise.valueAsNumber,sunset:sunset.valueAsNumber,cameraPreset:preset.value};
    if (!validateDisplay(display)) { result.textContent = '일출과 일몰을 0–23시 사이로 입력하세요. 일출이 일몰보다 빨라야 합니다.'; return; }
    save.disabled = true;
    try {
      const response = await adminRequest('/office/config',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({display})});
      if (!response.ok) throw Error('화면 설정을 저장할 수 없습니다.');
      onSaved(await response.json());
      result.textContent = '화면 설정을 저장했습니다.';
    } catch (e) {result.textContent = message(e);}
    finally {save.disabled = false;}
  };
}

interface AdminContext {
  labels?: SceneLabelEditor;
  world(): Manifest;
  office(): OfficeConfig | undefined;
  saved(config:OfficeConfig):void;
  reload():Promise<void>;
  state(id:string):'run'|'idle'|'down';
  editor(section?:'catalog'|'space'):boolean;
  legacy(config:OfficeConfig):OfficePanel;
}

export async function installStudio(ctx: AdminContext) {
  const dashboard = document.querySelector<HTMLElement>('.dashboard')!;
  const shell = el('div','','admin-shell');
  const rail = el('aside','','studio-rail');
  const nav = el('nav'); nav.setAttribute('aria-label','관리 메뉴');
  const mobile = el('select','','studio-mobile-nav'); mobile.setAttribute('aria-label','관리 화면');
  const pane = el('section','','studio-pane'); pane.id = 'admin-pane';
  document.body.classList.add('admin-page');
  const link = document.querySelector<HTMLAnchorElement>('#admin-link')!;
  link.href = '/'; link.lastChild!.textContent = '현장 보기';
  dashboard.before(shell);
  rail.append(el('h2','관리'),nav); shell.append(rail,mobile,pane,dashboard);
  let runtime:Runtime | undefined;
  let legacy:OfficePanel | undefined;
  try {runtime = await api<Runtime>('runtime');} catch { /* Older collectors provide only the casting form. */ }
  const report = status();
  const actions = el('div','','studio-banner');
  if (ctx.office()?.editable === false) actions.append(el('p','읽기 전용','admin-readonly'));
  if (runtime?.apply_enabled && runtime.editable) {
    const apply = button('적용 (opencode 재시작)', async () => {
      apply.disabled = true;
      try {await api('apply','POST',{}); report.textContent = 'opencode를 재시작했습니다.';}
      catch(e) {report.textContent = message(e);}
      finally {apply.disabled = false;}
    });
    actions.append(apply,report);
  }
  if (actions.childElementCount) {
    const compact = matchMedia('(max-width:760px)');
    const positionActions = ()=>{if (compact.matches) mobile.after(actions); else rail.append(actions);};
    positionActions(); compact.addEventListener('change',positionActions);
  }
  let section = new AbortController();
  const sections: [string,string,(h:HTMLElement)=>unknown][] = [
    ['decorate','사무실 꾸미기',()=>{}], ['rooms','공간·방',()=>{}],
    ['agents','에이전트',async h=>{
      if (runtime) return mountAgents(h,ctx.reload,ctx.world(),ctx.office,ctx.state,section.signal);
      const config = ctx.office();
      if (!config) throw Error('팀 구성을 읽을 수 없습니다.');
      if (!legacy) {
        document.body.insertAdjacentHTML('beforeend',legacyMarkup);
        legacy = ctx.legacy(config);
      }
      const dialog = document.getElementById('office-panel') as HTMLDialogElement;
      h.replaceChildren(dialog); dialog.setAttribute('open','');
    }],
    ['mapping','도구 매핑',h=>mountMapping(h,ctx.reload,ctx.world())],
    ['activities','활동·장소',h=>mountActivities(h,ctx.reload,ctx.world())],
    ['models','LLM·모델',h=>connections(h,'providers')], ['mcp','MCP 서버',h=>connections(h,'mcp')],
    ['workspace','워크스페이스',workspacePage], ['sessions','세션 기록',sessionsPage],
    ['display','화면',h=>displayPage(h,ctx.office(),ctx.saved,ctx.labels)],
  ];
  let active = '';
  async function show(id:string) {
    const current = sections.find(item=>item[0] === id) ?? sections[0];
    const [key,title,mount] = current;
    const editing = key === 'decorate' || key === 'rooms';
    if (!ctx.editor(key === 'decorate' ? 'catalog' : key === 'rooms' ? 'space' : undefined) && active && !editing) {
      mobile.value = active; return;
    }
    if (legacy) document.body.append(document.getElementById('office-panel')!);
    document.getElementById('office-panel')?.removeAttribute('open');
    active = key; mobile.value = key;
    section.abort(); section = new AbortController();
    history.replaceState(null,'',location.pathname+location.search+'#'+key);
    nav.querySelectorAll('button').forEach(b=>b.setAttribute('aria-current',b.dataset.section === key ? 'page':'false'));
    pane.hidden = editing; dashboard.hidden = !editing;
    if (editing) { document.getElementById('map-title')!.textContent = title; return; }
    const contents = el('div','','studio-contents');
    pane.replaceChildren(el('h2',title),contents);
    contents.append(el('p','불러오는 중…'));
    try {await mount(contents);} catch(e) {contents.replaceChildren(el('p',message(e)),button('다시 시도',()=>void show(key)));}
  }
  for (const [key,title] of sections) {
    const item = button(title,()=>void show(key)); item.dataset.section = key;
    nav.append(item); mobile.add(new Option(title,key));
  }
  mobile.onchange = ()=>void show(mobile.value);
  await show(location.hash.slice(1));
  return { refresh:(c:OfficeConfig)=>legacy?.refresh(c), observe:(e:Parameters<OfficePanel['observe']>[0])=>legacy?.observe(e) };
}
