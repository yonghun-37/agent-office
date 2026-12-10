import './studio.css';
import type {Manifest} from '../types';
import type {OfficeConfig} from '../office-config';
import {api, button, el, message, status} from './forms';
import type {Runtime} from './forms';
import {connections} from './connections';
import {showComposerWorkspace, workspacePage} from './workspace';
import {sessionsPage} from './sessions';
import {mountAgents} from './agents';
import {mountMapping, mountActivities} from './mapping';

export async function installStudio(onSaved:(updated?: OfficeConfig)=>Promise<void>, world:()=>Manifest, office:()=>OfficeConfig | undefined, agentStatus: (id: string) => 'run'|'idle'|'down' = () => 'idle') {
  const dialog = document.getElementById('office-panel') as HTMLDialogElement;
  const open = document.getElementById('office-open') as HTMLButtonElement;
  const legacy = document.getElementById('office-form')!;
  // Older collectors serving only /office/config keep the existing team editor.
  const check = await fetch('/studio/runtime', {cache:'no-store', redirect:'error'});
  if (check.status === 404 || !check.headers.get('content-type')?.includes('application/json')) return false;
  const runtime:Runtime|undefined = check.ok ? await check.json() : undefined;
  if (runtime) showComposerWorkspace(runtime.workspace);
  legacy.remove();
  dialog.classList.add('studio-console');
  document.getElementById('office-title')!.textContent = '팀 설정';
  const close = document.getElementById('office-close')!;
  close.textContent = '닫기';
  close.setAttribute('aria-label','설정 닫기');
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    for (const secret of dialog.querySelectorAll<HTMLInputElement>('input[type=password]')) secret.value = '';
    open.focus();
  });
  const shell = el('div', '', 'studio-shell');
  const nav = el('nav'); nav.setAttribute('aria-label','설정 메뉴');
  const rail = el('div', '', 'studio-rail');
  rail.append(el('h3', '설정 메뉴'), nav);
  const pane = el('div','','studio-pane');
  const banner = el('div', '', 'studio-banner');
  if (runtime && !runtime.editable) banner.append(el('span','읽기 전용'));
  if (runtime?.apply_enabled && runtime.editable) {
    const result = status();
    const apply = button('적용 (opencode 재시작)', async () => {
      apply.disabled = true;
      result.textContent = '질문 서버를 재시작하는 중…';
      try {await api('apply','POST',{}); result.textContent = 'opencode를 재시작했습니다.';
        window.dispatchEvent(new Event('studio-applied'));}
      catch(e) {result.textContent = message(e);}
      finally {apply.disabled = false;}
    });
    banner.append(apply,result);
  }
  if (banner.children.length) dialog.querySelector('header')!.insertBefore(banner, document.getElementById('office-close'));
  const sections = [
    ['워크스페이스',workspacePage], ['LLM 공급자',(h:HTMLElement)=>connections(h,'providers')],
    ['MCP 서버',(h:HTMLElement)=>connections(h,'mcp')], ['에이전트',(h:HTMLElement)=>mountAgents(h,onSaved,world(),office,agentStatus,section.signal)],
    ['도구 매핑',(h:HTMLElement)=>mountMapping(h,onSaved,world())], ['활동·장소',(h:HTMLElement)=>mountActivities(h,onSaved,world())],
    ['세션 기록',sessionsPage],
  ] as const;
  const mobileNav = el('select', '', 'studio-mobile-nav');
  mobileNav.setAttribute('aria-label','설정 화면');
  sections.forEach(([name],i)=>mobileNav.add(new Option(name,String(i))));
  mobileNav.onchange = () => void show(Number(mobileNav.value));
  let active = 3;
  let section = new AbortController();
  dialog.addEventListener('close', () => section.abort());
  async function show(index:number) {
    section.abort();
    section = new AbortController();
    active = index;
    mobileNav.value = String(index);
    Array.from(nav.children).forEach((item,i)=>item.setAttribute('aria-current', i === index ? 'page':'false'));
    const [title, mount] = sections[index];
    const heading = el('h2',title);
    const contents = el('div','','studio-contents');
    contents.append(el('p','불러오는 중…'));
    pane.replaceChildren(heading,contents);
    pane.scrollTop = 0;
    try { await mount(contents); }
    catch(e) {contents.replaceChildren(el('p',message(e)),button('다시 시도',()=>void show(index)));}
  }
  const iconPaths = [
    'M3 6h6l2 2h10v11H3z',
    'M7 7h10v10H7z M9 3v4m6-4v4M9 17v4m6-4v4M3 9h4m10 0h4M3 15h4m10 0h4',
    'M3 4h18v6H3z M3 14h18v6H3z M6 7h1m-1 10h1',
    'M7 8a4 4 0 1 0 8 0a4 4 0 0 0-8 0 M3 20v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2',
    'M3 9h6v6H3z M16 3h5v5h-5z M16 16h5v5h-5z M9 12h3V5.5h4m-4 6.5v6.5h4',
    'M3 19h18 M5 19V8l6-3v14m0-9 8-2v11 M8 10v2m6 0v2',
    'M4 3h15v18H4z M8 7h7m-7 5h7m-7 5h4',
  ];
  sections.forEach(([name],i) => {
    const item = button(name,()=>void show(i));
    const icon = document.createElementNS('http://www.w3.org/2000/svg','svg');
    icon.setAttribute('viewBox','0 0 24 24'); icon.setAttribute('aria-hidden','true');
    const path = document.createElementNS(icon.namespaceURI,'path');
    path.setAttribute('d', iconPaths[i]); icon.append(path); item.prepend(icon);
    nav.append(item);
  });
  shell.append(rail,mobileNav,pane); dialog.append(shell);
  open.addEventListener('click', () => {
    dialog.showModal();
    void show(active);
  });
  open.hidden = false;
  return true;
}
