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

export async function installStudio(onSaved:()=>void, world:()=>Manifest, office:()=>OfficeConfig | undefined) {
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
  open.textContent = '설정';
  document.getElementById('office-title')!.textContent = '팀 스튜디오';
  const close = document.getElementById('office-close')!;
  close.setAttribute('aria-label','설정 닫기');
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    for (const secret of dialog.querySelectorAll<HTMLInputElement>('input[type=password]')) secret.value = '';
    open.focus();
  });
  const shell = el('div', '', 'studio-shell');
  const nav = el('nav'); nav.setAttribute('aria-label','설정 메뉴');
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
    ['워크스페이스',workspacePage], ['LLM 공급자·모델',(h:HTMLElement)=>connections(h,'providers')],
    ['MCP 서버',(h:HTMLElement)=>connections(h,'mcp')], ['에이전트',(h:HTMLElement)=>mountAgents(h,onSaved,world(),office)],
    ['도구 매핑',(h:HTMLElement)=>mountMapping(h,onSaved,world())], ['활동·장소',(h:HTMLElement)=>mountActivities(h,onSaved,world())],
    ['세션/로그',sessionsPage],
  ] as const;
  const mobileNav = el('select', '', 'studio-mobile-nav');
  mobileNav.setAttribute('aria-label','설정 화면');
  sections.forEach(([name],i)=>mobileNav.add(new Option(name,String(i))));
  mobileNav.onchange = () => void show(Number(mobileNav.value));
  let active = 3;
  async function show(index:number) {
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
  sections.forEach(([name],i)=>nav.append(button(name,()=>void show(i))));
  shell.append(nav,mobileNav,pane); dialog.append(shell);
  open.addEventListener('click', () => {
    dialog.showModal();
    void show(active);
  });
  open.hidden = false;
  return true;
}
