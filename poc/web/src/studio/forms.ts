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
  const res = await fetch('/studio/' + path, {method, credentials: 'same-origin', redirect: 'error',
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
