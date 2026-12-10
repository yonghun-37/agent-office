export function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}
export function button(name: string, action: () => void, className?: string) {
  const b = el('button', name, className);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}
export function field(name: string, control: HTMLElement) {
  const label = el('label', name, 'ed-field');
  control.setAttribute('aria-label', name);
  label.append(control);
  return label;
}
export function numberInput(value: number, step: number) {
  const input = el('input');
  input.type = 'number';
  input.value = String(+value.toFixed(3));
  input.step = String(step);
  return input;
}
export function options(entries: [string, string][], value: string, change?: (id: string) => void) {
  const select = el('select');
  for (const [id, label] of entries) select.add(new Option(label, id));
  select.value = value;
  if (change) select.onchange = () => change(select.value);
  return select;
}
export const snap = (n: number, step: number) => Math.round(n / step) * step;

// getRandomValues also works on an office's HTTP intranet.
export function newId(prefix: 'item' | 'room' | 'copy') {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return prefix + '-' + Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
