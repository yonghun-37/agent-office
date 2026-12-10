import { element, node } from './chat-view';
import { answerMarkup, readAskEvents } from './ask-stream';
import type { ChatMessage } from './chat';

interface AskTurn {
  question: string;
  status: string;
  id?: string;
  session?: string;
  answer?: string;
}

const tokenKey = 'agent-office.ask.token';
const outcomes: Record<string, string> = {
  completed: '세션 종료 · 답변을 전달했습니다.', cancelled: '요청을 취소했습니다.',
  timeout: '응답 대기 시간이 초과되었습니다.', error: '분석 중 오류가 발생했습니다.',
};

export class AskView {
  private turns: AskTurn[] = [];
  private thread = element<HTMLSelectElement>('ask-thread');
  private form = element<HTMLFormElement>('ask-composer');
  private question = element<HTMLTextAreaElement>('ask-question');
  private token = element<HTMLInputElement>('ask-token');
  private cancel = element<HTMLButtonElement>('ask-cancel');
  private send = element<HTMLButtonElement>('ask-send');
  private copy = element<HTMLButtonElement>('ask-copy');
  private active?: AskTurn;
  private controller?: AbortController;
  private shownAnswer?: string;
  private changed: () => void;

  private tokenRequired: boolean;

  constructor(changed: () => void, tokenRequired = true) {
    this.changed = changed;
    this.tokenRequired = tokenRequired;
    this.token.required = tokenRequired;
    if (tokenRequired) {
      try { this.token.value = sessionStorage.getItem(tokenKey) ?? ''; } catch { /* Private browsing. */ }
    }
    element('ask-token-label').hidden = !tokenRequired || !!this.token.value;
    this.form.hidden = false;
    this.form.addEventListener('submit', event => { event.preventDefault(); void this.submit(); });
    this.form.addEventListener('input', () => this.controls());
    this.question.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (!this.send.disabled && !this.active) this.form.requestSubmit();
    });
    this.thread.addEventListener('change', () => { this.display(); this.changed(); });
    this.cancel.addEventListener('click', () => void this.stop());
    this.copy.addEventListener('click', async () => {
      const text = this.selected?.answer;
      if (!text) return;
      try { await navigator.clipboard.writeText(text); this.copy.textContent = '복사됨'; }
      catch {
        // A plain HTTP deployment may lack the Clipboard API. The private answer
        // can be folded away when the same reply is visible in the team chat.
        const answer = element('ask-answer');
        const wasHidden = answer.hidden;
        answer.hidden = false;
        const range = document.createRange();
        range.selectNodeContents(answer);
        const selection = getSelection();
        selection?.removeAllRanges(); selection?.addRange(range);
        if (document.execCommand('copy')) {
          this.copy.textContent = '복사됨';
          answer.hidden = wasHidden;
        } else this.copy.textContent = '선택한 답변을 복사하세요';
      }
    });
    window.addEventListener('pagehide', () => this.controller?.abort());
    this.controls();
  }

  get selected() { return this.thread.value ? this.turns[Number(this.thread.value) - 1] : undefined; }

  get receiving() { return this.selected === this.active && !!this.active?.session && !this.active.answer; }

  syncSharedText(messages: ChatMessage[]) {
    const turn = this.selected;
    if (!turn) return;
    element('ask-intro').hidden = messages.some(msg => msg.kind === 'question' && msg.text === turn.question);
    const sharedAnswer = messages.filter(msg => msg.speechKind === 'answer').map(msg => msg.text).join('\n\n');
    element('ask-answer').hidden = !!turn.answer && sharedAnswer === turn.answer;
  }

  private controls() {
    const busy = !!this.active;
    this.question.disabled = this.token.disabled = busy;
    this.send.hidden = busy;
    this.cancel.hidden = !busy;
    this.send.disabled = busy || !this.question.value.trim() || this.tokenRequired && !this.token.value.trim();
  }

  private display() {
    const turn = this.selected;
    const scroll = element('chat-scroll');
    const nearBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= 28;
    element('ask-intro').hidden = element('ask-result').hidden = !turn;
    element('chat-scroll').classList.toggle('private-thread', !!turn);
    element('ask-private-question').textContent = turn?.question ?? '';
    const session = element('ask-session');
    session.textContent = turn?.session ? '새 세션 · 리더가 질문을 접수했습니다.' : '';
    session.hidden = !session.textContent;
    element('ask-response').hidden = !turn?.answer;
    if (turn?.answer !== this.shownAnswer) {
      this.shownAnswer = turn?.answer;
      element('ask-answer').innerHTML = turn?.answer ? answerMarkup(turn.answer) : '';
      this.copy.textContent = '답변 복사';
    }
    const status = element('ask-status');
    if (status.textContent !== (turn?.status ?? '')) status.textContent = turn?.status ?? '';
    if (nearBottom) scroll.scrollTop = scroll.scrollHeight;
  }

  private async submit() {
    const question = this.question.value.trim();
    const token = this.token.value.trim();
    if (this.active || !question || this.tokenRequired && !token) return;
    const turn: AskTurn = { question, status: '새 세션을 요청하고 있습니다.' };
    this.active = turn;
    const controller = this.controller = new AbortController();
    const index = this.turns.push(turn);
    const option = node('option', `내 질문 ${index}`);
    option.value = String(index);
    this.thread.add(option);
    this.thread.value = option.value;
    this.thread.hidden = this.cancel.disabled = false;
    this.question.value = '';
    this.controls();
    this.cancel.focus({ preventScroll: true });
    this.display();
    this.changed();
    try {
      const directory = document.querySelector<HTMLSelectElement>('#ask-composer [data-workspace]')?.value;
      const response = await fetch('/ask', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ask-Token': token },
        body: JSON.stringify({ question, directory }), signal: controller.signal, redirect: 'error' });
      if (response.status === 401 || response.status === 403) {
        try { sessionStorage.removeItem(tokenKey); } catch { /* Storage unavailable. */ }
        element('ask-token-label').hidden = false;
        this.token.value = '';
        throw new Error('접속 토큰을 확인하고 다시 보내세요.');
      }
      if (!response.ok || !response.body) throw new Error(`질문을 접수하지 못했습니다 (HTTP ${response.status}).`);
      try { sessionStorage.setItem(tokenKey, token); } catch { /* Keep the accepted token in memory. */ }
      element('ask-token-label').hidden = true;
      await readAskEvents(response.body, (name, data) => {
        if (name === 'queued' && typeof data.id === 'string') {
          turn.id = data.id;
          turn.status = Number(data.position) > 0 ? `대기 순서 ${data.position}번` : '새 세션을 준비하고 있습니다.';
        } else if (name === 'started' && typeof data.session_id === 'string') {
          turn.session = data.session_id;
          turn.status = '분석팀이 작업하고 있습니다.';
        } else if (name === 'progress' && typeof data.label === 'string') turn.status = data.label;
        else if (name === 'answer' && typeof data.text === 'string') turn.answer = data.text;
        else if (name === 'done') {
          const outcome = typeof data.status === 'string' && Object.hasOwn(outcomes, data.status) ? data.status : 'error';
          turn.status = outcome === 'completed' || !turn.session ? outcomes[outcome] : '세션 종료 · ' + outcomes[outcome];
        }
        if (this.selected === turn) {
          this.display();
          this.changed();
          if (element('messenger').hidden && (name === 'answer' || name === 'done')) element('chat-unread').hidden = false;
        }
      });
    } catch (error) {
      turn.status = controller.signal.aborted ? outcomes.cancelled :
        error instanceof Error && !(error instanceof TypeError) && !(error instanceof SyntaxError) ? error.message : '응답 연결을 확인하고 다시 시도하세요.';
      if (!turn.id) this.question.value = question;
    } finally {
      this.active = this.controller = undefined;
      this.controls();
      this.display();
      this.changed();
      if (document.activeElement === this.cancel || document.activeElement === document.body && !element('messenger').hidden) {
        (this.token.value || !this.tokenRequired ? this.question : this.token).focus({ preventScroll: true });
      }
    }
  }

  private async stop() {
    const turn = this.active;
    if (!turn) return;
    this.cancel.disabled = true;
    turn.status = '취소 요청 중입니다.';
    this.display();
    if (!turn.id) { this.controller?.abort(); return; }
    try {
      const response = await fetch(`/ask/${encodeURIComponent(turn.id)}/cancel`, { method: 'POST',
        headers: { 'X-Ask-Token': this.token.value.trim() }, redirect: 'error' });
      if (!response.ok) throw new Error();
    } catch {
      if (this.active !== turn) return;
      turn.status = '취소 요청을 전달하지 못했습니다. 다시 시도하세요.';
      this.cancel.disabled = false;
      this.display();
    }
  }
}
