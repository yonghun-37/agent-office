import type { ChatMessage } from './chat';

export interface ConversationRow {
  id: string;
  title: string;
  last_lot?: string | null;
  updated?: string;
}
export interface ConversationContext {
  used: number | null;
  limit: number | null;
  auto_compacted: boolean;
}
export interface ConversationDetail extends ConversationRow { context: ConversationContext }

const selectionKey = 'agent-office.ask.conversation';

export class ConversationPicker {
  id = '';
  rows: ConversationRow[] = [];
  private storage?: Storage;

  constructor(storage?: Storage) {
    try {
      this.storage = storage ?? window.localStorage;
      this.id = this.storage.getItem(selectionKey) || '';
    } catch { /* Keep selection in memory if storage is unavailable. */ }
  }

  get current() { return this.rows.find(row => row.id === this.id); }

  select(id: string) {
    this.id = id;
    try {
      if (id) this.storage?.setItem(selectionKey, id);
      else this.storage?.removeItem(selectionKey);
    } catch { /* The live selection still works. */ }
  }

  replace(rows: ConversationRow[]) {
    this.rows = rows;
    if (this.id && !this.current) this.select('');
  }

  update(row: ConversationRow) {
    this.rows = [row, ...this.rows.filter(existing => existing.id !== row.id)]
      .sort((a, b) => (b.updated ?? '').localeCompare(a.updated ?? ''));
  }
}

const numbers = new Intl.NumberFormat('ko-KR');
export function contextMeter(context?: Pick<ConversationContext, 'used' | 'limit'>) {
  const { used, limit } = context ?? {};
  const percent = used != null && used >= 0 && limit && limit > 0 ? Math.min(100, 100 * used / limit) : null;
  const count = (n?: number | null) => n == null ? '—' : numbers.format(n);
  return { percent, nearLimit: percent !== null && percent >= 80, label: count(used) + ' / ' + count(limit) + ' 토큰' };
}

export function groupChatRuns(messages: ChatMessage[]) {
  const groups = new Map<string, Map<string, ChatMessage[]>>();
  for (const message of messages) {
    const { session_id, run_id } = message.event;
    let group = groups.get(session_id);
    if (!group) { group = new Map(); groups.set(session_id, group); }
    const run = group.get(run_id);
    if (run) run.push(message);
    else group.set(run_id, [message]);
  }
  return groups;
}
