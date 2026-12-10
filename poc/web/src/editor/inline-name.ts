import { labelError, validLabel } from '../display-settings';
import type { LabelField } from './scene-labels';
import { button, el } from './dom';

export function editInlineName(view: HTMLElement, at: MouseEvent, entry: LabelField, apply: (value:string)=>boolean) {
  view.querySelector('.ed-inline-name')?.remove();
  const form = el('form',undefined,'ed-inline-name'), input = el('input');
  input.required = true;
  input.value = entry.value;
  input.setAttribute('aria-label',entry.name+' 이름');
  const done = el('button','적용');
  done.type = 'submit';
  const close = () => { form.remove(); view.focus({preventScroll:true}); };
  const reset = button('기본값으로',()=>{input.value = entry.fallback; input.setCustomValidity(''); input.focus();});
  form.append(input,done,reset,button('취소',close));
  view.append(form);
  const box = view.getBoundingClientRect();
  form.style.left = Math.max(2,Math.min(box.width-form.offsetWidth-2, at.clientX-box.left))+'px';
  form.style.top = Math.max(2,Math.min(box.height-form.offsetHeight-2, at.clientY-box.top))+'px';
  input.oninput = () => input.setCustomValidity(validLabel(input.value) ? '' : labelError);
  form.onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Escape') {e.preventDefault(); close();}
  };
  for (const event of ['pointerdown','pointerup','dblclick','click','contextmenu']) form.addEventListener(event,e=>e.stopPropagation());
  form.onsubmit = e => {
    e.preventDefault();
    if (!validLabel(input.value)) {input.setCustomValidity(labelError); input.reportValidity(); return;}
    if (apply(input.value)) close();
  };
  input.focus({preventScroll:true}); input.select();
}
