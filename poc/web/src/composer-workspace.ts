import type {Workspace} from './studio/forms';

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
    picker = document.createElement('select');
    picker.dataset.workspace = '';
    const label = document.createElement('label');
    label.append('작업 폴더', picker);
    label.classList.add('composer-workspace');
    composer.prepend(label);
  }
  const dirs = [...new Set([workspace.current, ...workspace.recent, ...workspace.roots])];
  picker.replaceChildren(...dirs.map(dir => new Option(dir, dir)));
  picker.value = workspace.current;
  picker.title = picker.value;
  picker.onchange = () => {picker.title = picker.value;};
}

