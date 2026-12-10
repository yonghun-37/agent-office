import { stackLight } from './stack-light';
import { artifactLabel, artifactMetrics, lotLabel } from './chat';
import { answerMarkup } from './ask-stream';
import { groupChatRuns } from './conversations';
import type { ConversationRow } from './conversations';
import type { ChatMessage, Typing } from './chat';
import type { StepEvent, TeamMember } from './types';

export function element<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}
export function node<T extends keyof HTMLElementTagNameMap>(tag: T, text?: string, className?: string) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
}
export const timeFormat = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const chatTime = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const actionNames: Record<ChatMessage['kind'], string> = {
  context: '질문 기록', question: '질문', assignment: '업무 요청', work: '진행', reply: '결과 공유', error: '실패',
  cancelled: '취소', waiting: '대기', reasoning: '검토', report: '보고', verdict: '최종 판정', acknowledgment: '보고 확인',
};

function artifactDetail(event: StepEvent) {
  const box = node('div', undefined, 'artifact-body');
  const artifact = event.artifact!;
  if (event.summary && event.summary !== artifact.title) box.append(node('p', event.summary));
  if (artifact.error) box.append(node('p', artifact.error, 'error-text'));
  if (artifact.items?.length) {
    const list = node('ul');
    list.append(...artifact.items.map(item => node('li', item)));
    box.append(list);
  }
  const metrics = artifactMetrics(artifact);
  if (metrics.length) {
    const list = node('ul', undefined, 'artifact-metrics');
    list.append(...metrics.map(metric => node('li', metric)));
    box.append(list);
  }
  if (artifact.sql) box.append(node('code', artifact.sql));
  return box;
}

function evidenceRow(event: StepEvent, inVerdict: boolean) {
  const details = node('details', undefined, 'attachment');
  const summary = node('summary');
  summary.append(node('span', event.status === 'failed' ? '오류 기록' : inVerdict ? '근거' : '자료', 'attachment-type'),
    node('strong', artifactLabel(event)));
  details.append(summary, artifactDetail(event));
  return details;
}

function stamp(event: StepEvent) {
  const date = new Date(event.occurred_at);
  const time = node('time', chatTime.format(date));
  time.dateTime = event.occurred_at;
  time.title = date.toLocaleString('ko-KR');
  return time;
}

interface ChatConversations {
  rows: ConversationRow[];
  session: string;
  run?: string;
  earlier: {runId?: string; startedAt: number; question: string; answer?: string}[];
}

// Keep expanded details, speech selection and keyboard focus when new events arrive.
function placeChildren(parent: HTMLElement, children: HTMLElement[]) {
  children.forEach((child, i) => {
    if (parent.children[i] !== child) parent.insertBefore(child, parent.children[i] ?? null);
  });
  while (parent.children.length > children.length) parent.lastElementChild!.remove();
}

export class ChatView {
  private rows = new Map<string, {row: HTMLElement; signature: string; message: ChatMessage}>();
  private sections = new Map<string, HTMLElement>();
  private past = new Map<string, HTMLDetailsElement>();

  private speechSize = new ResizeObserver(entries => {
    for (const { target } of entries) this.updateFold(target as HTMLElement);
    this.followResize();
  });

  private list = element('messages');
  private scroll = element('chat-scroll');
  private newButton = element<HTMLButtonElement>('new-messages');
  private panel = element('messenger');
  private panelUnread = element('chat-unread');
  private unread = 0;
  private pinned = true;
  private pinnedTop = 0;
  private selected?: HTMLElement;
  private activate?: (message: ChatMessage) => void;

  constructor(private memberById: (id: string) => TeamMember | undefined, activate?: (message: ChatMessage) => void) {
    this.activate = activate;
    let width = this.scroll.clientWidth;
    let height = this.scroll.clientHeight;
    this.scroll.addEventListener('scroll', () => {
      // A layout change can dispatch a native scroll before ResizeObserver runs.
      // Preserve the reader's previous position preference through that event.
      if (this.panel.hidden || this.scroll.clientWidth !== width || this.scroll.clientHeight !== height) return;
      this.pinned = this.atBottom();
      if (this.pinned) this.clearUnread();
    });
    new ResizeObserver(() => {
      width = this.scroll.clientWidth;
      height = this.scroll.clientHeight;
      this.followResize();
    }).observe(this.scroll);
    this.newButton.addEventListener('click', () => {
      this.toBottom();
      this.scroll.focus({ preventScroll: true });
    });
    const toggle = element<HTMLButtonElement>('sheet-toggle');
    const narrow = matchMedia('(max-width: 1050px)');
    const preferenceKey = () => 'agent-office.chat.' + (narrow.matches ? 'narrow' : 'wide');
    const apply = (open: boolean) => {
      if (!open && this.panel.contains(document.activeElement)) toggle.focus({ preventScroll: true });
      this.panel.hidden = !open;
      element('team-shift').hidden = open;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.title = open ? '팀 대화 접기' : '팀 대화 펼치기';
      if (open) this.panelUnread.hidden = true;
    };
    const restore = () => {
      let saved;
      try { saved = localStorage.getItem(preferenceKey()); } catch { /* Storage may be disabled. */ }
      apply(saved === 'open' || (saved !== 'closed' && !narrow.matches));
    };
    const setOpen = (open: boolean) => {
      apply(open);
      try { localStorage.setItem(preferenceKey(), open ? 'open' : 'closed'); } catch { /* Session-only toggle. */ }
    };
    restore();
    narrow.addEventListener('change', restore);
    toggle.addEventListener('click', () => setOpen(this.panel.hidden));
    this.panel.addEventListener('keydown', event => {
      if (event.key === 'Escape') setOpen(false);
    });
  }
  private atBottom() {
    return this.scroll.scrollHeight - this.scroll.scrollTop - this.scroll.clientHeight <= 28;
  }
  private clearUnread() { this.unread = 0; this.newButton.hidden = true; }
  private toBottom() {
    this.pinned = true;
    this.scroll.scrollTop = this.scroll.scrollHeight;
    this.pinnedTop = this.scroll.scrollTop;
    this.clearUnread();
  }

  private followResize() {
    if (!this.pinned || this.panel.hidden) return;
    // The user can scroll upwards in the same frame that the composer changes height.
    if (!this.atBottom() && this.scroll.scrollTop < this.pinnedTop - 28) this.pinned = false;
    else this.toBottom();
  }

  private updateFold(body: HTMLElement) {
    const toggle = body.closest('.message-content')?.querySelector<HTMLButtonElement>('.speech-toggle');
    if (!toggle) return;
    toggle.hidden = toggle.getAttribute('aria-expanded') !== 'true' && body.scrollHeight <= body.clientHeight + 1;
  }

  private release(row: HTMLElement) {
    const body = row.querySelector('.speech-body');
    if (body) this.speechSize.unobserve(body);
  }

  private jump(id: string) {
    const source = this.rows.get(id)?.row;
    source?.scrollIntoView({ block: 'nearest' });
    const bubble = source?.querySelector<HTMLElement>('.speaker-follow, .bubble');
    if (bubble instanceof HTMLButtonElement) bubble.click();
    bubble?.focus({ preventScroll: true });
  }

  private createRow(msg: ChatMessage, reference?: ChatMessage, question?: ChatMessage) {
    const row = node('article', undefined, 'message');
    row.dataset.kind = msg.kind;
    if (msg.kind === 'verdict') row.dataset.verdict = msg.text === '이상 확인' ? 'alarm' :
      msg.text === '데이터 이상' ? 'hold' : msg.text === '이상 없음' ? 'clear' : 'other';
    row.dataset.member = msg.memberId;
    row.dataset.run = msg.event.run_id;
    row.dataset.event = msg.event.event_id;
    const member = this.memberById(msg.memberId);
    const meta = node('header', undefined, 'message-meta');
    if (member) {
      const state = msg.kind === 'error' ? 'down' : msg.kind === 'waiting' || msg.kind === 'cancelled' ? 'idle' : 'run';
      meta.append(stackLight(state, actionNames[msg.kind]));
    }
    const select = () => {
      this.selected?.classList.remove('selected');
      row.classList.add('selected');
      this.selected = row;
      this.activate?.(this.rows.get(msg.id)?.message ?? msg);
    };
    const followTitle = '지도에서 ' + (member?.label ?? '리더') + ' 따라가기';
    if (msg.speechKind && this.activate) {
      const follow = node('button', msg.speaker, 'speaker-follow');
      follow.type = 'button';
      follow.title = followTitle;
      follow.setAttribute('aria-label', followTitle);
      follow.addEventListener('click', select);
      meta.append(follow);
    } else meta.append(node('strong', msg.speaker));
    if (msg.kind === 'question' || msg.kind === 'context') {
      const run = node('span', lotLabel(msg.event.run_id), 'run-tag');
      run.title = lotLabel(msg.event.run_id);
      meta.append(run);
    } else if (question) {
      const thread = node('button', lotLabel(msg.event.run_id), 'thread-link');
      thread.title = question.text + ' (' + lotLabel(msg.event.run_id) + ')';
      thread.setAttribute('aria-label', '질문으로 이동. ' + thread.title);
      thread.addEventListener('click', () => this.jump(question.id));
      meta.append(thread);
    }
    meta.append(stamp(msg.event));
    const wrap = node('div', undefined, 'message-content');
    const bubble = node(this.activate && !msg.speechKind ? 'button' : 'div', undefined, 'bubble');
    if (bubble instanceof HTMLButtonElement) {
      bubble.type = 'button';
      bubble.title = followTitle;
      bubble.setAttribute('aria-label', [msg.speaker, msg.text, bubble.title].join('. '));
      bubble.addEventListener('click', select);
    } else bubble.tabIndex = -1;
    const text = msg.speechKind ? node('div', undefined, 'speech-body chat-markdown') : node('span', msg.text, 'message-text');
    if (msg.speechKind) {
      text.innerHTML = answerMarkup(msg.text);
      if (this.activate) bubble.addEventListener('click', event => {
        if (event.target instanceof Element && !event.target.closest('a') && !getSelection()?.toString()) select();
      });
    }
    if (msg.event.agent_id === 'opencode' && msg.event.tool_name) text.title = msg.event.tool_name;
    if (msg.kind === 'verdict' || msg.kind === 'error' || msg.kind === 'cancelled') bubble.append(node('small', actionNames[msg.kind], 'outcome'));
    bubble.append(text);
    if (msg.reason) {
      const reason = node('span', msg.reason, 'verdict-reason');
      reason.title = msg.reason;
      bubble.append(reason);
    }
    wrap.append(meta);
    if (reference && (msg.speechKind || msg.kind === 'reply' || msg.kind === 'error' || msg.kind === 'acknowledgment')) {
      const isReport = reference.kind === 'reply';
      const link = node('button', isReport ? '보고 보기' : '요청 보기', 'reply-link');
      link.title = reference.text;
      link.type = 'button';
      link.setAttribute('aria-label', (isReport ? '보고로 이동. ' : '업무 요청으로 이동. ') + reference.text);
      link.addEventListener('click', () => this.jump(reference.id));
      meta.append(link);
    }
    wrap.append(bubble);
    if (msg.speechKind) {
      const toggle = node('button', '더 보기', 'speech-toggle');
      toggle.type = 'button';
      toggle.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      toggle.addEventListener('click', () => {
        const expanded = text.classList.toggle('expanded');
        toggle.textContent = expanded ? '접기' : '더 보기';
        toggle.setAttribute('aria-expanded', String(expanded));
        this.updateFold(text);
      });
      wrap.append(toggle);
      this.speechSize.observe(text);
    }
    if (msg.evidence) {
      const drawer = node('details', undefined, 'verdict-evidence');
      drawer.append(node('summary', (msg.reason ? '판정 사유와 근거 ' : '조사 근거 ') + msg.evidence.length + '건'));
      if (msg.reason) drawer.append(node('p', msg.reason, 'full-reason'));
      for (const e of msg.evidence) drawer.append(evidenceRow(e, true));
      if (!msg.evidence.length) drawer.append(node('p', '수신한 근거 자료가 없습니다.', 'no-evidence'));
      wrap.append(drawer);
    } else if (msg.event.artifact && ['reply', 'error', 'report', 'reasoning'].includes(msg.kind) &&
      (msg.event.artifact.sql || msg.event.artifact.items?.length || msg.event.artifact.metrics || msg.event.artifact.error)) {
      wrap.append(evidenceRow(msg.event, false));
    }
    row.append(wrap);
    return row;
  }

  private arrange(messages: ChatMessage[], view?: ChatConversations) {
    const groups = groupChatRuns(messages);
    const sectionIds = new Set<string>();
    const pastIds = new Set<string>();
    const selected = view?.session;
    if (selected && !groups.has(selected)) groups.set(selected, new Map());
    const intro = element('ask-intro');
    const result = element('ask-result');
    if (!selected) {
      if (intro.parentElement !== this.scroll) this.scroll.insertBefore(intro, this.list);
      if (result.parentElement !== this.scroll) this.list.after(result);
    }
    for (const [session, runs] of groups) {
      const first = runs.values().next().value?.[0];
      if (session !== selected && first?.event.agent_id !== 'opencode') continue;
      sectionIds.add(session);
      let section = this.sections.get(session);
      if (!section) {
        section = node('section', undefined, 'chat-conversation');
        section.dataset.session = session;
        section.append(node('h3'));
        this.sections.set(session, section);
      }
      const heading = section.firstElementChild as HTMLElement;
      const title = view?.rows.find(row => row.id === session)?.title;
      const label = title ? '대화 · ' + title : '대화 · ' + (first?.kind === 'question' ? first.text : '팀 대화');
      if (heading.textContent !== label) heading.textContent = label;
      const contents = [heading];
      const earlier = selected === session ? view!.earlier : [];
      const last = selected === session && view?.run ? view.run : [...runs.keys()].at(-1);
      // A private answer can arrive even when public plugin events are unavailable.
      const order = new Map([...runs].map(([id, batch]) => [id, Date.parse(batch[0].event.occurred_at)]));
      for (const turn of earlier) if (turn.runId && !order.has(turn.runId)) order.set(turn.runId, turn.startedAt);
      if (last) order.delete(last);
      for (const [run] of [...order].sort((a, b) => a[1] - b[1])) {
        const batch = runs.get(run) ?? [];
        const local = earlier.find(turn => turn.runId === run);
        const key = JSON.stringify([session,run]);
        pastIds.add(key);
        let fold = this.past.get(key);
        if (!fold) {
          fold = node('details', undefined, 'chat-previous-run');
          fold.append(node('summary'), node('div', undefined, 'chat-run'));
          this.past.set(key, fold);
        }
        const question = batch.find(m => m.kind === 'question')?.text ?? local?.question;
        const caption = [lotLabel(run), question].filter(Boolean).join(' · ');
        if (fold.firstElementChild!.textContent !== caption) fold.firstElementChild!.textContent = caption;
        const body = fold.lastElementChild as HTMLElement;
        const entries = batch.map(m => this.rows.get(m.id)!.row);
        if (local?.answer && batch.filter(m => m.speechKind === 'answer').map(m => m.text).join('\n\n') !== local.answer) {
          let answer = body.querySelector<HTMLElement>('.private-previous-answer');
          if (!answer) {
            answer = node('div', undefined, 'private-previous-answer chat-markdown');
            answer.innerHTML = answerMarkup(local.answer);
          }
          entries.push(answer);
        }
        placeChildren(body, entries);
        contents.push(fold);
      }
      if (selected === session) contents.push(intro);
      if (last) contents.push(...(runs.get(last) ?? []).map(m => this.rows.get(m.id)!.row));
      if (selected === session) contents.push(result);
      placeChildren(section, contents);
    }
    // Preserve the existing timeline for events from other office integrations.
    const nodes: HTMLElement[] = [];
    const displayed = new Set<string>();
    for (const message of messages) {
      const session = message.event.session_id;
      if (!sectionIds.has(session)) nodes.push(this.rows.get(message.id)!.row);
      else if (!displayed.has(session)) {
        nodes.push(this.sections.get(session)!);
        displayed.add(session);
      }
    }
    if (selected && !displayed.has(selected)) nodes.push(this.sections.get(selected)!);
    placeChildren(this.list, nodes);
    for (const key of this.sections.keys()) if (!sectionIds.has(key)) this.sections.delete(key);
    for (const key of this.past.keys()) if (!pastIds.has(key)) this.past.delete(key);
  }

  render(messages: ChatMessage[], typing: Typing[], live: boolean, view?: ChatConversations) {
    // A private question can already fill the scroll area before any public event arrives.
    const emptyFeed = !this.rows.size && !this.scroll.classList.contains('private-thread');
    const keepBottom = this.panel.hidden ? this.pinned : this.atBottom() || emptyFeed;
    this.pinned = keepBottom;
    const lookup = new Map(messages.map(m => [m.id, m]));
    const multiple = new Set(messages.map(m => m.event.run_id)).size > 1;
    this.list.classList.toggle('multiple-runs', multiple);
    let added = 0;
    for (const [id, {row}] of this.rows) if (!lookup.has(id)) {
      this.rows.delete(id);
      this.release(row);
      row.remove();
    }
    for (const msg of messages) {
      const reference = msg.replyTo ? lookup.get(msg.replyTo) : undefined;
      const question = msg.questionId ? lookup.get(msg.questionId) : undefined;
      const signature = JSON.stringify([msg.questionId, msg.speechKind || msg.kind === 'work' ? undefined : msg.text, msg.reason, msg.evidence?.map(e => e.event_id), reference?.id, msg.memberId, msg.speaker, msg.color]);
      let item = this.rows.get(msg.id);
      if (!item || item.signature !== signature) {
        const row = this.createRow(msg, reference, question);
        if (item) { this.release(item.row); item.row.replaceWith(row); }
        else {
          added++;
          if (live && msg.kind === 'verdict') row.classList.add('verdict-arrived');
        }
        item = { row, signature, message: msg };
        this.rows.set(msg.id, item);
      } else if (msg.speechKind || msg.kind === 'work') {
        item.row.dataset.kind = msg.kind;
        if (item.message.text !== msg.text) {
          if (msg.speechKind) {
            const body = item.row.querySelector<HTMLElement>('.speech-body')!;
            body.innerHTML = answerMarkup(msg.text);
            this.updateFold(body);
          } else {
            item.row.querySelector('.message-text')!.textContent = msg.text;
            const bubble = item.row.querySelector<HTMLButtonElement>('button.bubble');
            bubble?.setAttribute('aria-label', [msg.speaker, msg.text, bubble.title].join('. '));
          }
        }
        item.message = msg;
      }
    }
    this.arrange(messages, view);
    element('chat-empty').hidden = messages.length > 0 || !!view?.session;
    const actors = [...new Set(typing.map(row => row.speaker))];
    const status = actors.length ? actors.join(', ') + ' 입력 중' : messages.length ? '새 메시지 대기 중' : '질문을 기다리는 중';
    if (element('typing').textContent !== status) element('typing').textContent = status;
    element('chat-status').classList.toggle('typing', !!actors.length);
    if (live && added && this.panel.hidden) this.panelUnread.hidden = false;
    if (keepBottom) this.toBottom();
    else if (live && added) {
      this.unread += added;
      this.newButton.textContent = '새 메시지 ' + this.unread + '개 보기';
      this.newButton.hidden = false;
    }
  }
}
