import { element } from './chat-view';
import { ConversationPicker, contextMeter } from './conversations';
import type { ConversationDetail, ConversationRow } from './conversations';

export const lostConversation = '대화를 찾을 수 없습니다. 새 대화를 시작하세요.';

export class ConversationControls {
  readonly picker = new ConversationPicker();
  private select = element<HTMLSelectElement>('ask-conversation');
  private manage = element<HTMLDetailsElement>('ask-manage');
  private summary = element<HTMLButtonElement>('ask-summarize');
  private details?: ConversationDetail;
  private request = 0;
  private missing = false;
  private editing = false;
  private submitting = false;

  constructor(private token: HTMLInputElement, private selectConversation: () => void,
              private changed: () => void) {
    this.select.addEventListener('change', () => this.choose(this.select.value));
    this.select.addEventListener('focus', () => void this.refreshList());
    this.token.addEventListener('change', () => void this.refresh());
    window.addEventListener('focus', () => {
      if (!this.submitting && !this.editing) void this.refresh();
    });
    element('ask-new').addEventListener('click', () => {
      this.choose('');
      element('ask-question').focus();
    });
    element('ask-rename').addEventListener('click', () => void this.modify('rename'));
    element('ask-delete').addEventListener('click', () => void this.modify('delete'));
    this.summary.addEventListener('click', () => void this.modify('summarize'));
    this.render();
  }

  get id() { return this.picker.id; }
  get blocked() { return this.missing || this.editing; }

  setBusy(busy: boolean, creating: boolean) {
    this.submitting = busy;
    this.select.disabled = this.editing || creating;
    element<HTMLButtonElement>('ask-new').disabled = this.editing || creating;
    this.summary.disabled = this.blocked || busy;
    element<HTMLButtonElement>('ask-rename').disabled = this.blocked || busy;
    element<HTMLButtonElement>('ask-delete').disabled = this.editing || busy;
    const workspace = document.querySelector<HTMLSelectElement>('#ask-composer select[data-workspace]');
    if (workspace) workspace.disabled = !!this.id || busy;
  }

  private notice(message = '') {
    const area = element('ask-notice');
    area.textContent = message;
    area.hidden = !message;
  }

  private render() {
    const rows = this.picker.rows;
    const choices = rows.map(row => new Option(row.title || '대화', row.id));
    if (this.id && !this.picker.current) choices.unshift(new Option('현재 대화', this.id));
    this.select.replaceChildren(new Option('새 대화', ''), ...choices);
    this.select.value = this.id;
    this.select.title = this.select.selectedOptions[0]?.textContent ?? '';
    this.manage.hidden = element('ask-context').hidden = !this.id;
    const context = this.details?.context;
    const {percent, nearLimit, label} = contextMeter(context);
    const meter = element<HTMLMeterElement>('ask-context-meter');
    meter.hidden = percent === null;
    meter.value = percent ?? 0;
    meter.classList.toggle('near-limit', nearLimit);
    meter.setAttribute('aria-valuetext', label);
    element('ask-context-label').textContent = label;
    element('ask-auto-compacted').hidden = !context?.auto_compacted;
  }

  private choose(id: string) {
    this.request++;
    this.picker.select(id);
    this.details = undefined;
    this.missing = false;
    this.manage.open = false;
    this.notice();
    this.render();
    this.selectConversation();
    if (id) void this.refreshDetail();
  }

  started(id: string, runId?: string) {
    this.request++;
    const current = this.picker.rows.find(row => row.id === id);
    this.picker.update({id, title: current?.title || '현재 대화', last_lot: runId, updated: new Date().toISOString()});
    this.picker.select(id);
    this.missing = false;
    this.notice();
    this.render();
  }

  lost() {
    ++this.request;
    this.details = undefined;
    this.missing = true;
    this.notice(lostConversation);
    this.render();
    this.changed();
  }

  private async api(path: string, method = 'GET', body?: unknown) {
    const response = await fetch('/conversations' + path, {
      method, redirect: 'error', cache: 'no-store',
      headers: { 'X-Ask-Token': this.token.value.trim(), ...(body ? {'Content-Type':'application/json'} : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 401 || response.status === 403) {
      element('ask-token-label').hidden = false;
      throw new Error('접속 토큰을 확인하고 다시 보내세요.');
    }
    if (response.status === 409) throw new Error('이 대화에서 진행 중인 작업이 있습니다. 완료 후 다시 시도하세요.');
    if (response.status === 404 || response.status === 410) throw new Error(lostConversation);
    if (!response.ok) throw new Error('대화 요청을 처리하지 못했습니다 (HTTP ' + response.status + ').');
    return response.json();
  }

  private error(error: unknown) {
    if (error instanceof Error && error.message === lostConversation && this.id) this.lost();
    else this.notice(error instanceof Error && !(error instanceof SyntaxError) && !(error instanceof TypeError)
      ? error.message : '대화 정보를 불러오지 못했습니다. 연결을 확인하세요.');
  }

  private async refreshList() {
    if (this.token.required && !this.token.value.trim() || this.editing) return;
    const version = this.request;
    try {
      const data = await this.api('');
      if (version !== this.request) return;
      const previous = this.id;
      if (!Array.isArray(data.conversations)) throw new TypeError();
      this.picker.replace(data.conversations);
      if (previous && !this.id) {
        this.choose('');
        this.notice(lostConversation);
      } else {
        this.render();
        this.changed();
      }
    } catch (error) { if (version === this.request) this.error(error); }
  }

  async refresh() {
    if (this.token.required && !this.token.value.trim()) return;
    await this.refreshList();
    if (this.id) await this.refreshDetail();
  }

  async refreshDetail() {
    const id = this.id;
    if (!id || this.editing) return;
    const version = ++this.request;
    try {
      const detail: ConversationDetail = await this.api('/' + encodeURIComponent(id));
      if (version !== this.request) return;
      this.details = detail;
      this.picker.update(detail);
      this.missing = false;
      this.render();
      this.changed();
    } catch (error) { if (version === this.request) this.error(error); }
  }

  private async modify(action: 'rename' | 'delete' | 'summarize') {
    const id = this.id;
    if (!id || this.editing || this.submitting) return;
    const title = this.picker.current?.title ?? '';
    const newTitle = action === 'rename' ? window.prompt('대화 이름', title)?.trim() : undefined;
    this.manage.open = false;
    if (action === 'rename' && (!newTitle || newTitle === title)) return;
    if (newTitle && newTitle.length > 200) {
      this.notice('대화 이름은 200자 이내로 입력하세요.');
      return;
    }
    if (action === 'delete' && !window.confirm('이 대화와 opencode 세션을 삭제할까요?')) return;
    this.request++;
    this.editing = true;
    this.changed();
    this.notice(action === 'summarize' ? '대화를 요약하고 있습니다.' : '');
    const path = '/' + encodeURIComponent(id);
    try {
      if (action === 'delete') {
        await this.api(path, 'DELETE');
        this.picker.replace(this.picker.rows.filter(row => row.id !== id));
        this.choose('');
      } else if (action === 'rename') {
        const row: ConversationRow = await this.api(path, 'PATCH', {title:newTitle});
        this.picker.update(row);
      } else {
        const detail: ConversationDetail = await this.api(path + '/summarize', 'POST');
        this.details = detail;
        this.picker.update(detail);
        this.notice('대화를 요약했습니다.');
      }
    } catch (error) { this.error(error); }
    finally { this.editing = false; this.render(); this.changed(); }
  }
}
