import {api, button, el, field, message, select, status} from './forms';
import type {Runtime, Workspace} from './forms';

export function showComposerWorkspace(workspace: Workspace) {
  const header = document.getElementById('header-workspace');
  if (header) {
    header.textContent = workspace.current.split('/').filter(Boolean).at(-1) || workspace.current;
    header.title = workspace.current;
  }
  const composer = document.getElementById('ask-composer');
  if (!composer) return;
  let picker = composer.querySelector<HTMLSelectElement>('select[data-workspace]');
  if (!picker) {
    picker = el('select');
    picker.dataset.workspace = '';
    const label = field('작업 폴더', picker);
    label.classList.add('composer-workspace');
    composer.prepend(label);
  }
  const dirs = [...new Set([workspace.current, ...workspace.recent, ...workspace.roots])];
  picker.replaceChildren(...dirs.map(dir => new Option(dir, dir)));
  picker.value = workspace.current;
  picker.title = picker.value;
  picker.onchange = () => {picker.title = picker.value;};
}

export async function workspacePage(host: HTMLElement) {
  const data = await api<Runtime>('runtime');
  let workspace = data.workspace;
  let directory = workspace.current;
  const current = el('p', '', 'studio-current-path');
  const list = el('div', '', 'studio-folders');
  const picker = select([...new Set([workspace.current, ...workspace.recent, ...workspace.roots])], directory);
  const feedback = status();
  const save = button('이 폴더 사용', async () => {
    save.disabled = true;
    try {
      await api('workspace', 'PUT', {directory});
      workspace = (await api<Runtime>('runtime')).workspace;
      showComposerWorkspace(workspace);
      feedback.textContent = '작업 폴더를 저장했습니다. 다음 질문부터 적용합니다.';
      update();
    } catch (e) {feedback.textContent = message(e); save.disabled = !data.editable;}
  });
  save.className = 'studio-primary';
  function update() {
    current.textContent = workspace.current;
    save.disabled = !data.editable || directory === workspace.current;
  }
  let request = 0;
  async function browse(path: string) {
    const latest = ++request;
    save.disabled = true;
    try {
      const result = await api<Workspace>('workspace?directory=' + encodeURIComponent(path));
      if (latest !== request) return;
      directory = path;
      const choices = [...new Set([directory, ...workspace.recent, ...workspace.roots])];
      picker.replaceChildren(...choices.map(p => new Option(p,p)));
      picker.value = directory;
      list.replaceChildren();
      const parent = directory.slice(0, directory.lastIndexOf('/')) || '/';
      if (parent !== directory && workspace.roots.some(root => parent === root || parent.startsWith(root.replace(/\/$/, '') + '/'))) {
        list.append(button('상위 폴더', () => void browse(parent)));
      }
      for (const child of result.children ?? []) list.append(button(child.split('/').pop() ?? child, () => void browse(child)));
      if (!list.childElementCount) list.append(el('p', '선택할 하위 폴더가 없습니다.'));
      update();
    } catch (e) {if (latest === request) {feedback.textContent = message(e); update();}}
  }
  picker.onchange = () => void browse(picker.value);
  const card = el('section', '', 'studio-resource');
  const folder = el('section', '', 'studio-resource');
  card.append(el('h3','현재 작업 폴더'), current);
  const group = el('div','','studio-folder-group');
  group.append(el('h3','폴더 탐색'),list);
  folder.append(field('최근 폴더와 허용 경로', picker), group, save, feedback);
  host.replaceChildren(card, folder);
  await browse(directory);
}
