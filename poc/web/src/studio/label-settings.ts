import { labelError, titleDefaults, validLabel, type TitleKey } from '../display-settings';
import type { LabelField } from '../editor/scene-labels';
import type { OfficeConfig } from '../office-config';
import { adminRequest } from '../admin-request';
import { button, el, field, message, status } from './forms';

export interface SceneLabelEditor {
  sceneLabels(): LabelField[];
  saveSceneLabels(changes: Record<string,string>, previous: LabelField[]): Promise<void>;
}

function labelForm(host: HTMLElement, entries: LabelField[], label: string, editable: boolean,
                   save: (changes: Record<string,string>) => Promise<void>) {
  const form = el('form','','studio-resource label-settings');
  const fields = el('fieldset'), result = status();
  fields.disabled = !editable;
  const inputs = new Map<string,HTMLInputElement>();
  const groups = new Map<string, HTMLElement>();
  for (const entry of entries) {
    let group = groups.get(entry.group);
    if (!group) {
      const details = el('details'), summary = el('summary',entry.group);
      details.open = groups.size === 0;
      group = el('div','','label-grid');
      details.append(summary,group);
      groups.set(entry.group,group);
      fields.append(details);
    }
    const input = el('input');
    input.value = entry.value;
    input.required = true;
    input.dataset.labelKey = entry.key;
    const errorFor = (value: string) => !validLabel(value) ? labelError :
      entry.key === 'countFormat' && !value.includes('{count}') ? '인원 수를 표시할 위치에 {count}를 넣으세요.' : '';
    input.oninput = () => input.setCustomValidity(errorFor(input.value));
    input.oninvalid = () => {const details = input.closest('details'); if (details) details.open = true;};
    const row = el('div','','label-row'), reset = button('기본값으로', () => {
      input.value = entry.fallback;
      input.setCustomValidity('');
      input.focus();
    });
    reset.setAttribute('aria-label',entry.name+' 기본값으로');
    row.append(field(entry.name,input),reset);
    if (entry.key === 'countFormat') {
      const help = el('small','{count}는 현재 인원 수, {team}은 팀 이름으로 표시합니다.');
      help.id = 'team-count-format-help';
      input.setAttribute('aria-describedby',help.id);
      row.append(help);
    }
    group.append(row);
    inputs.set(entry.key,input);
  }
  const submit = button(label);
  submit.type = 'submit'; submit.className = 'studio-primary';
  fields.append(submit);
  form.append(fields,result); host.append(form);
  form.onsubmit = async event => {
    event.preventDefault();
    const changes: Record<string,string> = {};
    for (const entry of entries) {
      const value = inputs.get(entry.key)!.value;
      if (value === entry.value) continue;
      if (!validLabel(value)) {result.textContent = labelError; return;}
      changes[entry.key] = value;
    }
    if (!Object.keys(changes).length) {result.textContent = '변경한 이름이 없습니다.'; return;}
    fields.disabled = true;
    try {
      await save(changes);
      for (const entry of entries) if (Object.hasOwn(changes,entry.key)) entry.value = changes[entry.key];
      result.textContent = '이름을 저장했습니다.';
    } catch(e) { result.textContent = message(e); }
    finally { fields.disabled = !editable; }
  };
}

export function mountLabelSettings(host: HTMLElement, config: OfficeConfig | undefined,
                                   saved: (c:OfficeConfig)=>void, scene?: SceneLabelEditor) {
  const names: Partial<Record<TitleKey,string>> = {
    pageTitle:'페이지 제목', subtitle:'부제목', browserTitle:'브라우저 탭 제목', product:'제품 이름',
    teamName:'팀 이름', countFormat:'팀 인원 표시 형식', chatTitle:'팀 대화 제목',
  };
  const entries = (Object.keys(titleDefaults) as TitleKey[]).map((key):LabelField => ({
    key, group:names[key] ? '일반' : '조사 진행 단계', name:names[key] ?? key.slice(5)+'단계 이름',
    value:config?.titles?.[key] ?? titleDefaults[key], fallback:titleDefaults[key],
  }));
  labelForm(host,entries,'제목 저장',!!config?.editable,async changes => {
    const titles = Object.fromEntries(Object.entries(changes).map(([key,value]) =>
      [key, value === titleDefaults[key as TitleKey] ? null : value]));
    const response = await adminRequest('/office/config',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({titles})});
    const body = await response.json();
    if (!response.ok) throw Error(body.detail ?? '제목을 저장할 수 없습니다.');
    saved(body);
  });
  if (scene) {
    const labels = scene.sceneLabels();
    labelForm(host,labels,'현장 이름 저장',!!config?.editable,changes=>scene.saveSceneLabels(changes,labels));
  }
}
