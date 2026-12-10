import {adminRequest} from '../admin-request.ts';
export const restartMessage = '저장됨 — scripts/run-opencode.sh serve 재시작 후 적용';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  if (className) item.className = className;
  return item;
}

export function button(text: string, action?: () => void) {
  const item = el('button', text);
  item.type = 'button';
  if (action) item.addEventListener('click', action);
  return item;
}

export function input(value = '', type = 'text') {
  const item = el('input');
  item.type = type;
  item.value = value;
  item.autocomplete = 'off';
  item.spellcheck = false;
  return item;
}

export function field(name: string, control: HTMLElement) {
  const label = el('label', name, 'studio-field');
  if (!control.hasAttribute('aria-label')) control.setAttribute('aria-label', name);
  label.append(control);
  return label;
}

export function select(values: string[], chosen = '') {
  const item = el('select');
  for (const value of values) item.add(new Option(value, value));
  if (values.includes(chosen)) item.value = chosen;
  return item;
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await adminRequest('/studio/' + path, {method, credentials: 'same-origin', redirect: 'error',
    cache: 'no-store', headers: body === undefined ? {} : {'Content-Type':'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body)});
  if (!res.headers.get('content-type')?.includes('application/json')) {
    throw new Error('수집기의 설정 API를 확인하세요.');
  }
  const payload = await res.json();
  if (!res.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : '요청을 처리할 수 없습니다.');
  return payload as T;
}

export function message(err: unknown) {
  return err instanceof Error && !(err instanceof TypeError) ? err.message : '수집기에 연결할 수 없습니다.';
}

export function status() {
  const item = el('p', '', 'studio-status');
  item.setAttribute('role', 'status');
  return item;
}

export interface Workspace {roots: string[]; recent: string[]; current: string; children?: string[]}
export interface Provider {id: string; base_url: string; key_set: boolean}
export interface Mcp {id: string; url: string; enabled: boolean; auth_set: boolean}
export interface Runtime {
  editable: boolean; apply_enabled: boolean; providers: Provider[]; mcp: Mcp[];
  models: Record<string,string>; fallback_model: string|null; workspace: Workspace;
}

// The same two surfaces sit side by side on the console and alternate on a phone.
export function masterDetail(host: HTMLElement) {
  const split = el('div', '', 'studio-split');
  const master = el('div', '', 'studio-master');
  const detail = el('div', '', 'studio-detail');
  const body = el('div', '', 'studio-detail-body');
  body.tabIndex = -1;
  const back = button('목록으로', () => {
    split.dataset.view = 'list';
    (master.querySelector<HTMLButtonElement>('[aria-current=true]') ?? master.querySelector('button'))?.focus();
  });
  back.className = 'studio-back';
  detail.append(back, body);
  split.append(master, detail);
  split.dataset.view = 'list';
  host.replaceChildren(split);
  function openDetail() {
    split.dataset.view = 'detail';
    const focus = matchMedia('(max-width: 760px)').matches ? back : body;
    focus.focus({preventScroll:true});
    detail.scrollTop = 0;
  }
  return {master, body, openDetail};
}

export function listHeading(label: string, count: number, action?: HTMLButtonElement) {
  const heading = el('div', '', 'studio-list-heading');
  heading.append(el('h3', label), el('span', String(count), 'studio-count'));
  if (action) heading.append(action);
  return heading;
}

export function recordRow(name: string, selected: boolean, select: () => void) {
  const row = button('', select);
  row.className = 'studio-record';
  row.setAttribute('aria-current', String(selected));
  const info = el('span', '', 'studio-record-info');
  info.append(el('strong', name));
  row.append(info);
  return {row, info};
}
