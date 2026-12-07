import { tableFor } from './data-tables.ts';
import { isLegacyEvent, stageLabels, stageOf } from './state.ts';
import { isToolCall } from './team.ts';
import type { memberRouter } from './team';
import type { Artifact, Snapshot, StepEvent, TeamMember } from './types';

type Team = ReturnType<typeof memberRouter>;
type MessageKind = 'context' | 'question' | 'assignment' | 'work' | 'reply' | 'error' |
  'cancelled' | 'waiting' | 'reasoning' | 'report' | 'verdict';

export interface ChatMessage {
  id: string;
  event: StepEvent;
  kind: MessageKind;
  memberId: string;
  speaker: string;
  text: string;
  replyTo?: string;
  questionId?: string;
  reason?: string;
  evidence?: StepEvent[];
}
export interface Typing { memberId: string; speaker: string; runId: string }

const terminal = (event: StepEvent) => ['succeeded', 'failed', 'cancelled'].includes(event.status);
const runKey = (event: StepEvent) => JSON.stringify([event.session_id, event.run_id]);
const idFor = (event: StepEvent, part: string) => JSON.stringify([event.session_id, event.run_id, event.event_id, part]);

// The SSE snapshot contains the last event for each step plus a short recent window.
// Keep observed openings across reconnection, and drop runs removed by a new snapshot.
export class ChatHistory {
  private records = new Map<string, StepEvent>();
  add(event: StepEvent) {
    const id = idFor(event, 'event');
    if (this.records.has(id)) return false;
    this.records.set(id, event);
    return true;
  }
  reset(snapshot: Snapshot) {
    const records = [...snapshot.runs.flatMap(run => run.finding ? [...run.steps, run.finding] : run.steps), ...snapshot.recent];
    const runs = new Set(records.map(runKey));
    for (const [id, event] of this.records) if (!runs.has(runKey(event))) this.records.delete(id);
    for (const event of records) this.add(event);
  }
  events() { return [...this.records.values()]; }
}

// Python emits microseconds. Date.parse alone collapses distinct parallel events
// into the same millisecond, which would order them by the unrelated run ID.
const fraction = (time: string) => time.match(/\.(\d+)/)?.[1].padEnd(9, '0') ?? '000000000';
const byTime = (a: StepEvent, b: StepEvent) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at) ||
  fraction(a.occurred_at).localeCompare(fraction(b.occurred_at)) || a.run_id.localeCompare(b.run_id) || a.seq - b.seq || a.event_id.localeCompare(b.event_id);

function phrase(event: StepEvent, choices: readonly string[]) {
  let hash = 0;
  for (const c of event.event_id) hash = (Math.imul(hash, 31) + c.charCodeAt(0)) >>> 0;
  return choices[hash % choices.length];
}

const workText = {
  glossary: ['질문에 나온 용어를 표준 용어집에서 찾아볼게요.', '용어집에서 정의와 코드를 확인할게요.'],
  catalog: ['데이터 카탈로그를 열어 볼게요.', '카탈로그에서 관련 데이터를 찾아볼게요.'],
  sql: ['조회 장비에서 쿼리를 실행할게요.', '요청한 데이터 조회를 시작할게요.'],
  rag: ['관련 문서를 찾아볼게요.', '문서 라이브러리를 살펴볼게요.'],
  structure: ['제품 구조를 확인할게요.', '제품 구조 자료를 열어 볼게요.'],
  other: ['요청하신 작업을 시작할게요.', '네, 제가 확인할게요.'],
};
const requests = {
  glossary: '질문에 나온 용어를 확인해', catalog: '데이터 카탈로그를 살펴봐',
  sql: '데이터를 조회해', rag: '관련 문서를 찾아', structure: '제품 구조를 확인해', other: '이 작업을 맡아',
};
const completed = {
  glossary: '용어 조회', catalog: '카탈로그 확인', sql: '데이터 조회', rag: '문서 검색', structure: '구조 조회', other: '도구 실행',
};
const metricLabels = { rows: ['결과', '행'], rows_scanned: ['스캔', '행'], ms: ['소요 시간', 'ms'],
  score: ['검색 점수', ''], freshness_hours: ['갱신 경과', '시간'] } as const;
const numbers = new Intl.NumberFormat('ko-KR', {maximumFractionDigits: 6});
export function artifactMetrics(artifact: Artifact) {
  return (Object.keys(metricLabels) as (keyof typeof metricLabels)[]).flatMap(key => {
    const value = artifact.metrics?.[key];
    return value == null ? [] : [metricLabels[key][0] + ' ' + numbers.format(value) + metricLabels[key][1]];
  });
}

const chatPunctuation = (text: string) => text.replace(/\s+·\s+/g, ', ');

function publicResult(event: StepEvent) {
  if (event.summary) return chatPunctuation(event.summary);
  const artifact = event.artifact;
  if (!artifact) return undefined;
  const metrics = artifactMetrics(artifact);
  return [artifact.title, artifact.items?.[0], metrics[0]].filter(part => part != null).map(chatPunctuation).join(', ');
}

function toolResult(event: StepEvent, kind: keyof typeof workText) {
  const artifact = event.artifact;
  const item = artifact?.items?.[0];
  if (!event.summary && artifact) {
    if (kind === 'sql' && artifact.metrics?.rows != null) {
      const rows = numbers.format(artifact.metrics.rows);
      const count = phrase(event, ['조회 결과는 ' + rows + '행이에요.', rows + '행을 조회했어요.']);
      return item ? `${count} 결과에 ‘${chatPunctuation(item)}’라고 나와요.` : count;
    }
    if (kind === 'catalog' && artifact.metrics?.freshness_hours != null) {
      return artifact.title + ' 갱신 이후 ' + numbers.format(artifact.metrics.freshness_hours) + '시간이 지났어요.';
    }
    if (item && kind === 'rag') return phrase(event, [`‘${item}’ 문서를 찾았어요.`, `검색 결과에 ‘${item}’ 문서가 있어요.`]);
    if (item && kind === 'glossary') return phrase(event, [`용어집에 ‘${item}’라고 나와요.`, `용어집에서 ‘${item}’ 항목을 찾았어요.`]);
    const details = artifact.items?.slice(0, 2).map(chatPunctuation).join(', ');
    if (details && kind === 'structure') return `구조 자료에 ‘${details}’라고 나와요.`;
    if (details && kind === 'catalog') return `카탈로그에서 ‘${details}’ 항목을 찾았어요.`;
  }
  const detail = publicResult(event) ?? event.label;
  return detail ? `${completed[kind]} 결과에 ‘${detail}’라고 나와요.` : `${completed[kind]} 작업을 마쳤어요.`;
}

function message(event: StepEvent, kind: MessageKind, member: Pick<TeamMember, 'id' | 'label'>, text: string, replyTo?: string): ChatMessage {
  return { id: idFor(event, kind), event, kind, memberId: member.id, speaker: member.label, text, replyTo };
}

function specialty(event: StepEvent) {
  const kind = event.tool_kind ?? event.artifact?.kind;
  return kind && Object.hasOwn(workText, kind) ? kind as keyof typeof workText : 'other';
}

function stateNotice(event: StepEvent, subject: string) {
  if (event.status === 'failed') {
    const detail = event.artifact?.error ?? event.summary ?? event.label;
    const notice = phrase(event, [subject + '에 실패했어요.', subject + ' 중 오류가 났어요.']);
    return detail ? `${notice} 기록에는 ‘${chatPunctuation(detail)}’라고 나와요.` : notice;
  }
  if (event.status === 'waiting') return phrase(event, [subject + ' 대기 상태예요.', '지금은 ' + subject + ' 대기 중이에요.']);
  return phrase(event, [subject + ' 작업이 취소됐어요.', subject + ' 단계에서 취소됐어요.']);
}

function toolMessages(event: StepEvent, team: Team, tables: readonly string[], previous?: StepEvent, assignment?: string) {
  // Sparse status updates retain identity, but never inherit a prior outcome.
  const source = { ...event, tool_kind: event.tool_kind ?? previous?.tool_kind, tool_name: event.tool_name ?? previous?.tool_name ?? null };
  const member = team.resolve(source);
  const station = team.stationFor(source);
  const chatKind = station?.chat_kind && team.stationFor(source, false)?.chat_kind;
  if (station && !chatKind) {
    const subject = source.tool_name ? `${station.label} · ${source.tool_name}` : station.label;
    if (event.status === 'started') {
      const ask = member.id === team.leader.id ? undefined : message(event, 'assignment', team.leader,
        `${member.label}님, ${station.label}에서 ‘${event.label ?? source.tool_name ?? '도구 실행'}’ 작업을 맡아 주세요.`);
      return [...(ask ? [ask] : []), message(event, 'work', member, `${subject} 작업을 시작할게요.`, ask?.id)];
    }
    if (event.status === 'succeeded') {
      const detail = publicResult(event);
      return [message(event, 'reply', member,
        `${subject} 작업을 마쳤어요.${detail ? ' ' + detail : ''}`, assignment)];
    }
    if (event.status === 'running') return [message(event, 'work', member, `${subject} 작업을 진행하고 있어요.`, assignment)];
    return [message(event, event.status === 'failed' ? 'error' : event.status,
      member, stateNotice(event, subject), assignment)];
  }
  const kind = chatKind ?? specialty(source);
  const subject = completed[kind];
  if (event.status === 'started') {
    const retry = previous?.status === 'failed' || /재시도|재조회|다시 (?:시도|조회)/.test(event.label ?? '');
    const table = tableFor(event.artifact, tables);
    const label = event.label ?? event.artifact?.title;
    const job = table && kind === 'sql' ? table + ' 테이블을 ' + (retry ? '재조회해' : '조회해') :
      source.tool_name === 'glossary_lookup' || label === '표준 용어 확인' ? '이 용어의 표준 코드를 찾아' :
      source.tool_name === 'catalog_search' || label === '카탈로그 검색' ? '분석에 쓸 테이블을 찾아' :
      kind === 'sql' && label === 'ClickHouse 조회' ? 'ClickHouse에서 데이터를 조회해' :
      source.tool_name === 'catalog_table' || label === '스키마와 계보 확인' ? '테이블 스키마와 계보를 확인해' :
      source.tool_name === 'doc_search' && label?.includes('4M') ? '4M 관련 문서 근거를 찾아' :
      source.tool_name === 'product_structure' && label?.includes('FBGA') ? 'FBGA 구성품을 확인해' :
      label && label !== '조사 요청' ? '‘' + label + '’ 작업을 맡아' : requests[kind];
    const ask = member.id === team.leader.id ? undefined : message(event, 'assignment', team.leader,
      member.label + '님, ' + job + phrase(event, [' 주세요.', ' 주시겠어요?']));
    const text = retry ? (table ? table + ' 테이블 조회를 다시 시도할게요.' : '앞선 작업을 다시 시도할게요.') :
      table && kind === 'sql' ? phrase(event, [table + ' 테이블에서 조회를 시작할게요.', table + ' 데이터를 조회할게요.']) :
      phrase(event, workText[kind]);
    return [...(ask ? [ask] : []), message(event, 'work', member, text, ask?.id)];
  }
  if (event.status === 'succeeded') {
    return [message(event, 'reply', member, toolResult(event, kind), assignment)];
  }
  if (event.status === 'running') return [message(event, 'work', member,
    phrase(event, [subject + ' 진행 중이에요.', subject + ' 작업을 진행하고 있어요.']), assignment)];
  const state = event.status === 'failed' ? 'error' : event.status;
  return [message(event, state, member, stateNotice(event, subject), assignment)];
}

const questioner = { id: 'user', label: '질문자' };
const system = { id: 'system', label: '질문' };

function leaderUpdate(event: StepEvent, subject: string) {
  const done = event.status === 'succeeded';
  const stage = stageOf(event);
  const review = event.step_type === 'thinking' && stage === 6;
  const detail = publicResult(event);
  if (detail) {
    if (!done) return `지금은 ‘${detail}’ 내용을 살펴보고 있어요.`;
    if (review) return phrase(event, [
      `근거를 대조한 결과, ‘${detail}’로 정리했어요.`, `근거를 맞춰 본 결과는 ‘${detail}’예요.`,
    ]);
    return phrase(event, [`${subject} 결과는 ‘${detail}’예요.`, `${subject} 결과를 ‘${detail}’로 정리했어요.`]);
  }
  if (review) {
    if (done) return phrase(event, ['근거를 맞춰 봤어요.', '근거를 대조했어요.']);
    if (event.label === '조회·문서·구조 근거 대조') return phrase(event, [
      '조회, 문서, 구조 결과를 맞춰 볼게요.', '조회, 문서, 구조에서 나온 결과를 서로 대조해 볼게요.',
    ]);
    return phrase(event, ['근거를 맞춰 볼게요.', '근거를 하나씩 살펴볼게요.']);
  }
  if (event.step_type === 'answer') {
    if (done) return phrase(event, ['조사 결과를 정리했어요.', '조사 결과를 공유했어요.']);
    if (event.label === '근거표와 최종 판정 정리') return phrase(event, [
      '근거표와 판정을 정리해서 보고드릴게요.', '근거표와 판정을 정리해서 공유할게요.',
    ]);
    return phrase(event, ['조사 결과를 정리해서 공유할게요.', '확인한 내용을 정리해서 보고드릴게요.']);
  }
  if (stage === 1) return done
    ? phrase(event, ['질문을 읽고 조사할 내용을 정리했어요.', '질문의 요점을 확인했어요.'])
    : phrase(event, ['질문을 읽고 조사할 내용을 짚어 볼게요.', '질문의 요점을 먼저 확인할게요.']);
  return done ? `${subject} 작업을 마쳤어요.` : `${subject} 작업을 진행할게요.`;
}

function conversationTurn(events: StepEvent[], team: Team, tables: readonly string[]) {
  const messages: ChatMessage[] = [];
  const steps = new Map<string, StepEvent>();
  const assignments = new Map<string, string>();
  const evidence = new Map<string, StepEvent>();
  const open = events.find(e => e.step_type === 'turn' && !terminal(e) && e.label);
  let verdictSeen = false;
  let closed = false;
  if (!open) messages.push(message(events[0], 'context', system, '질문 원문을 수신하지 못했어요.'));
  for (const event of events) {
    const previous = steps.get(event.step_id);
    const step = { ...event, tool_kind: event.tool_kind ?? previous?.tool_kind, tool_name: event.tool_name ?? previous?.tool_name ?? null };
    steps.set(event.step_id, step);
    if (event.step_type === 'turn') {
      closed = terminal(event);
      if (event === open) messages.push(message(event, 'question', questioner, event.label!));
    }
    if (event.status === 'succeeded' && event.artifact?.kind === 'verdict' && ['answer', 'turn'].includes(event.step_type)) {
      if (!verdictSeen) {
        const row = message(event, 'verdict', team.leader, event.artifact.title);
        const reason = event.summary ?? event.artifact.items?.join(', ');
        row.reason = reason && chatPunctuation(reason);
        row.evidence = [...evidence.values()];
        messages.push(row);
        verdictSeen = true;
      }
      continue;
    }
    if (event.step_type === 'tool' || isToolCall(step)) {
      const rows = toolMessages(event, team, tables, previous, assignments.get(event.step_id));
      const assigned = rows.find(row => row.kind === 'assignment');
      if (assigned) assignments.set(event.step_id, assigned.id);
      messages.push(...rows);
      if (event.artifact && terminal(event) && event.status !== 'cancelled') evidence.set(event.step_id, event);
      continue;
    }
    if (event.step_type === 'turn' && event.status !== 'failed' && event.status !== 'cancelled') {
      if (event.status === 'succeeded' && ![...steps.values()].some(step => step.step_type === 'answer' && step.status === 'succeeded')) {
        messages.push(message(event, 'report', team.leader, event.summary ? leaderUpdate(event, '조사') : '조사를 마쳤어요.'));
      }
      continue;
    }
    const thinking = event.stage === 6 ? '근거 검토' : stageLabels[(event.stage ?? 0) - 1] ?? '분석';
    const subject = { thinking, verify: '검증', answer: '최종 보고', user_input: '질문 확인',
      retrieval: '자료 검색', turn: '분석', handoff: '인계', report: '보고' }[event.step_type];
    if (['waiting', 'failed', 'cancelled'].includes(event.status)) {
      const kind = event.status === 'failed' ? 'error' : event.status === 'waiting' ? 'waiting' : 'cancelled';
      messages.push(message(event, kind, team.leader, stateNotice(event, subject)));
      continue;
    }
    messages.push(message(event, event.step_type === 'answer' ? 'report' : 'reasoning', team.leader, leaderUpdate(event, subject)));
    if (event.artifact && event.status === 'succeeded') evidence.set(event.step_id, event);
  }
  const typing: Typing[] = [];
  if (!closed) {
    for (const step of steps.values()) {
      if (step.step_type === 'turn' || !['running', 'started'].includes(step.status)) continue;
      const member = isToolCall(step) ? team.resolve(step) : team.leader;
      typing.push({ memberId: member.id, speaker: member.label, runId: step.run_id });
    }
  }
  const question = messages.find(m => m.kind === 'question' || m.kind === 'context');
  for (const msg of messages) if (question && msg !== question) msg.questionId = question.id;
  return { messages, typing };
}

export function conversation(events: StepEvent[], team: Team, tables: readonly string[] = []) {
  const unique = new Map(events.filter(e => !isLegacyEvent(e)).map(e => [idFor(e, 'event'), e]));
  const sorted = [...unique.values()].sort((a, b) => a.seq - b.seq || byTime(a, b));
  const turns = new Map<string, StepEvent[]>();
  const turnOfStep = new Map<string, string>();
  const currentTurn = new Map<string, string>();
  for (const event of sorted) {
    const run = runKey(event);
    const stepKey = JSON.stringify([run, event.step_id]);
    const parent = JSON.stringify([run, event.parent_step_id]);
    const turn = event.step_type === 'turn' ? event.step_id :
      turnOfStep.get(parent) ?? event.parent_step_id ?? turnOfStep.get(stepKey) ?? currentTurn.get(run) ?? 'turn';
    if (event.step_type === 'turn') currentTurn.set(run, turn);
    turnOfStep.set(stepKey, turn);
    const key = JSON.stringify([run, turn]);
    if (!turns.has(key)) turns.set(key, []);
    turns.get(key)!.push(event);
  }
  const messages: ChatMessage[] = [];
  const typing = new Map<string, Typing>();
  for (const turn of turns.values()) {
    const result = conversationTurn(turn, team, tables);
    messages.push(...result.messages);
    for (const row of result.typing) typing.set(JSON.stringify([row.runId, row.memberId]), row);
  }
  messages.sort((a, b) => byTime(a.event, b.event));
  return { messages, typing: [...typing.values()] };
}
