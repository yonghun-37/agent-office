import {api, button, el, field, input, listHeading, masterDetail, message, recordRow, restartMessage, select, status} from './forms';
import type {Mcp, Provider, Runtime} from './forms';

function form(title: string, editable: boolean) {
  const wrap = el('form', '', 'studio-form');
  const fields = el('fieldset');
  fields.disabled = !editable;
  fields.append(el('legend', title));
  const feedback = status();
  wrap.append(fields, feedback);
  return {wrap, fields, feedback};
}

function actions(...buttons: HTMLButtonElement[]) {
  const row = el('div', '', 'studio-actions');
  row.append(...buttons);
  return row;
}

function submit(text: string) {
  const btn = button(text);
  btn.type = 'submit';
  btn.className = 'studio-primary';
  return btn;
}

// Every mutation operates on the selected record. Navigate back only after success.
function saving(wrap: HTMLFormElement, fields: HTMLFieldSetElement, feedback: HTMLElement,
                save: () => Promise<void>) {
  wrap.onsubmit = async event => {
    event.preventDefault();
    if (fields.disabled) return;
    fields.disabled = true;
    try { await save(); }
    catch (e) { feedback.textContent = message(e); }
    finally { fields.disabled = false; }
  };
}

function deletion(id: string, remove: () => Promise<void>, feedback: HTMLElement) {
  const btn = button('삭제', async () => {
    if (!confirm(id + ' 설정을 삭제할까요?')) return;
    btn.disabled = true;
    try { await remove(); } catch (e) { feedback.textContent = message(e); }
    finally { btn.disabled = false; }
  });
  return btn;
}

export async function connections(host: HTMLElement, mode: 'providers'|'mcp') {
  const data = await api<Runtime>('runtime');
  const {master,body,openDetail} = masterDetail(host);
  const notice = status();
  const editor = el('section');
  const aliases = el('section');
  const modelsByProvider = new Map<string, string[]>();
  body.append(notice, editor, aliases);
  let aliasMode = false;
  const tested = new Map<string, boolean>();
  function renderList(selected: string) {
    const provider = mode === 'providers';
    const records = provider ? data.providers : data.mcp;
    const add = button('추가', () => {
      aliasMode = false;
      if (provider) editProvider(''); else editMcp('');
      openDetail();
    });
    add.setAttribute('aria-label', provider ? '공급자 추가' : '서버 추가');
    add.disabled = !data.editable;
    master.replaceChildren(listHeading(provider ? '공급자' : '서버', records.length, add));
    if (!records.length) master.append(el('p', provider ? '등록한 공급자가 없습니다.' : '등록한 서버가 없습니다.', 'studio-list-empty'));
    for (const item of records) {
      const {row, info} = recordRow(item.id, !aliasMode && selected === item.id, () => {
        aliasMode = false;
        if (provider) editProvider(item.id); else editMcp(item.id);
        openDetail();
      });
      const line = el('span','','studio-inline-state');
      if ('key_set' in item) {
        const actual = tested.get(item.id);
        line.dataset.state = actual === false ? 'down' : actual ? 'run' : item.key_set ? 'ready' : 'idle';
        line.textContent = actual === false ? '연결 실패' : actual ? '연결됨' : item.key_set ? '키 등록됨' : '키 없음';
      } else {
        line.dataset.state = item.enabled ? 'run' : 'idle';
        line.textContent = item.enabled ? '사용 중' : '사용 중지';
      }
      info.append(line); master.append(row);
    }
    if (provider) {
      const {row, info} = recordRow('모델 별칭', aliasMode, () => {
        aliasMode = true; renderList(selected); editModels(); openDetail();
      });
      info.append(el('small', Object.keys(data.models).length + '개 등록'));
      row.classList.add('studio-alias-row');
      master.append(row);
    }
    editor.hidden = aliasMode;
    aliases.hidden = !aliasMode;
  }

  async function reload(text: string) {
    Object.assign(data, await api<Runtime>('runtime'));
    notice.textContent = text;
  }

  function editProvider(id: string) {
    const current: Provider|undefined = data.providers.find(p => p.id === id);
    const {wrap, fields, feedback} = form(current ? '공급자 편집' : '공급자 추가', data.editable);
    const name = input(id); name.required = true; name.readOnly = !!current;
    const url = input(current?.base_url); url.required = true; url.placeholder = 'https://…/v1';
    const key = input('', 'password'); key.autocomplete = 'new-password';
    const forgetKey = input('', 'checkbox');
    forgetKey.onchange = () => { key.disabled = forgetKey.checked; if (forgetKey.checked) key.value = ''; };
    const keyState = el('small', current?.key_set ? '설정됨' : '미설정');
    const keyField = field('API 키', key); keyField.append(keyState);
    const path = () => 'providers/' + encodeURIComponent(name.value.trim());
    const body = () => ({base_url: url.value.trim(), ...(forgetKey.checked || key.value ? {api_key: key.value} : {})});
    wrap.addEventListener('input', () => {
      if (tested.delete(name.value.trim())) renderList(id);
    });
    const test = button('연결 테스트', async () => {
      if (!wrap.reportValidity()) return;
      fields.disabled = true;
      feedback.textContent = '모델 목록을 불러오는 중…';
      try {
        const response = await api<{models:string[]}>(path() + '/test', 'POST', body());
        modelsByProvider.set(name.value.trim(), response.models);
        tested.set(name.value.trim(), true); renderList(id);
        feedback.textContent = '연결했습니다. 사용 가능한 모델은 ' + response.models.length + '개입니다.';
        updateSuggestions();
      } catch (e) { tested.set(name.value.trim(), false); renderList(id); feedback.textContent = message(e); }
      finally { fields.disabled = false; }
    });
    const save = async () => {
      await api(path(), 'PUT', body());
      key.value = '';
      await reload(restartMessage);
      editProvider(name.value.trim());
      editModels();
    };
    const buttons = actions(test, submit('공급자 저장'));
    if (current) buttons.append(deletion(id, async () => {
      await api(path(), 'DELETE'); tested.delete(id); modelsByProvider.delete(id); await reload(restartMessage); editProvider(''); editModels();
    }, feedback));
    const address = el('div','','studio-address');
    address.append(field('공급자 ID',name),field('기본 URL',url));
    fields.append(address,keyField);
    if (current?.key_set) fields.append(field('이 공급자에서 키 해제', forgetKey));
    fields.append(buttons);
    saving(wrap, fields, feedback, save);
    renderList(id);
    editor.replaceChildren(wrap);
  }

  function updateSuggestions() {
    const list = aliases.querySelector('datalist');
    const known = new Set([...Object.values(data.models), ...Array.from(modelsByProvider).flatMap(([id,models]) =>
      models.map(model => id + '/' + model))]);
    list?.replaceChildren(...[...known].map(model => new Option(model,model)));
  }

  function editModels() {
    const {wrap, fields, feedback} = form('모델 별칭', data.editable);
    const rows = el('div', '', 'studio-models');
    const list = el('datalist'); list.id = 'studio-model-options';
    const fallback = select(['', ...Object.keys(data.models)], data.fallback_model ?? '');
    fallback.options[0].text = '사용 안 함';
    function syncFallback() {
      const old = fallback.value;
      const values = [...rows.querySelectorAll<HTMLInputElement>('[data-alias]')].map(i => i.value.trim()).filter(Boolean);
      fallback.replaceChildren(new Option('사용 안 함', ''), ...values.map(v => new Option(v,v)));
      if (values.includes(old)) fallback.value = old;
    }
    function row(alias = '', model = '') {
      const item = el('div', '', 'studio-model-row');
      const name = input(alias); name.required = true; name.dataset.alias = ''; name.oninput = syncFallback;
      const value = input(model); value.required = true; value.setAttribute('list', list.id);
      value.placeholder = '공급자/모델 ID';
      const remove = button('제거', () => {item.remove(); syncFallback();});
      item.append(field('별칭', name), field('모델 검색 또는 입력', value), remove);
      rows.append(item);
    }
    Object.entries(data.models).forEach(([a,m]) => row(a,m));
    fields.append(rows, list, button('별칭 추가', () => row()), field('대체 모델', fallback), actions(submit('모델 저장')));
    saving(wrap, fields, feedback, async () => {
      const models: Record<string,string> = Object.create(null);
      for (const item of rows.children) {
        const [name, value] = item.querySelectorAll('input');
        if (name.value.trim() in models) throw new Error('별칭은 중복될 수 없습니다.');
        models[name.value.trim()] = value.value.trim();
      }
      await api('models', 'PUT', {models, fallback_model: fallback.value || null});
      await reload(restartMessage);
      renderList(''); editModels();
    });
    aliases.replaceChildren(wrap);
    updateSuggestions();
  }

  function editMcp(id: string) {
    const current: Mcp|undefined = data.mcp.find(m => m.id === id);
    const {wrap, fields, feedback} = form(current ? 'MCP 서버 편집' : 'MCP 서버 추가', data.editable);
    const name = input(id); name.required = true; name.readOnly = !!current;
    const url = input(current?.url); url.required = true;
    const enabled = input('', 'checkbox'); enabled.checked = current?.enabled ?? true;
    const header = input('Authorization');
    const env = input(); env.placeholder = 'OFFICE_…';
    const secret = input('', 'password'); secret.autocomplete = 'new-password';
    const bearer = input('', 'checkbox'); bearer.checked = true;
    const clearAuth = input('', 'checkbox');
    clearAuth.onchange = () => {
      for (const field of [header, env, secret, bearer]) field.disabled = clearAuth.checked;
      if (clearAuth.checked) {env.value = ''; secret.value = '';}
    };
    const auth = el('details'); auth.append(el('summary', '인증 설정: ' + (current?.auth_set ? '설정됨' : '미설정')),
      field('헤더 이름', header), field('인증 환경 변수', env), field('새 인증값', secret), field('Bearer 접두사', bearer));
    if (current?.auth_set) auth.append(field('이 서버에서 인증 해제', clearAuth));
    const path = () => 'mcp/' + encodeURIComponent(name.value.trim());
    const btns = actions(submit('서버 저장'));
    if (current) btns.append(deletion(id, async () => {
      await api(path(), 'DELETE'); await reload(restartMessage); editMcp('');
    }, feedback));
    const address = el('div','','studio-address');
    address.append(field('서버 ID',name),field('MCP URL',url));
    fields.append(address,field('서버 활성화',enabled),auth,btns);
    saving(wrap, fields, feedback, async () => {
      await api(path(), 'PUT', {url:url.value.trim(), enabled:enabled.checked,
        ...(clearAuth.checked ? {auth_header:''} : env.value || secret.value ? {auth_header: header.value, auth_env: env.value || undefined,
          auth_value: secret.value || undefined, bearer: bearer.checked} : {})});
      secret.value = '';
      await reload(restartMessage);
      editMcp(name.value.trim());
    });
    const discover = button('도구 불러오기', async () => {
      discover.disabled = true;
      try {
        const res = await api<{source:string;tools:unknown[]}>('tools');
        notice.textContent = (res.source === 'opencode' ? 'opencode에서' : '팀 설정과 최근 이벤트에서') + ' 도구 ' + res.tools.length + '개를 불러왔습니다.';
      } catch (e) {notice.textContent = message(e);}
      finally {discover.disabled = false;}
    });
    renderList(id);
    btns.prepend(discover);
    editor.replaceChildren(wrap);
  }
  if (mode === 'providers') {editProvider(data.providers[0]?.id ?? ''); editModels();}
  else editMcp(data.mcp[0]?.id ?? '');
}
