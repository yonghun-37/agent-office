import { tableFor } from './data-tables.ts';
import { isLegacyEvent, stageLabels, stageOf } from './state.ts';
import { isDelegation, isToolCall } from './team.ts';
import type { memberRouter } from './team';
import type { Artifact, Snapshot, StepEvent, TeamMember } from './types';

type Team = ReturnType<typeof memberRouter>;
type MessageKind = 'context' | 'question' | 'assignment' | 'work' | 'reply' | 'error' |
  'cancelled' | 'waiting' | 'reasoning' | 'report' | 'verdict' | 'acknowledgment';

export interface ChatMessage {
  id: string;
  event: StepEvent;
  kind: MessageKind;
  memberId: string;
  speaker: string;
  color?: string;
  text: string;
  speechKind?: NonNullable<StepEvent['speech']>['kind'];
  replyTo?: string;
  questionId?: string;
  reason?: string;
  evidence?: StepEvent[];
}
export interface Typing { memberId: string; speaker: string; runId: string }

export function lotLabel(runId: string) {
  return runId.replace(/^opencode-([a-f0-9]{8})[a-f0-9]{56}$/i, 'LOT-$1');
}

const builtinLabels: Record<string, string> = {
  todowrite: '할 일 목록', todoread: '할 일 목록', task: '업무 위임', subagent: '업무 위임', read: '파일 읽기',
  grep: '내용 검색', glob: '파일 검색', list: '파일 목록', edit: '파일 수정', write: '파일 작성',
  patch: '패치 적용', apply_patch: '패치 적용', bash: '터미널 명령', shell: '터미널 명령', webfetch: '웹페이지 조회', websearch: '웹 검색',
};
export function artifactLabel(event: StepEvent) {
  const title = event.artifact?.title ?? '';
  if (event.agent_id !== 'opencode' || title !== event.tool_name) return title;
  if (event.mcp_server) return event.mcp_server + ' 도구 결과';
  return Object.hasOwn(builtinLabels, title) ? builtinLabels[title] : '도구 실행 결과';
}

const terminal = (event: StepEvent) => ['succeeded', 'failed', 'cancelled'].includes(event.status);
const runKey = (event: StepEvent) => JSON.stringify([event.session_id, event.run_id]);
const idFor = (event: StepEvent, part: string) => JSON.stringify([event.session_id, event.run_id, event.event_id, part]);

// The SSE snapshot contains the last event for each step plus a short recent window.
// Keep observed openings across reconnection, and drop runs removed by a new snapshot.
export class ChatHistory {
  private records = new Map<string, StepEvent>();
  add(event: StepEvent) {
    if (event.step_type === 'speech') {
      // Keep the position of an utterance and its latest cumulative payload.
      // A reconnect can supply the final step before an older recent sample.
      const key = JSON.stringify([event.session_id, event.run_id, event.step_id]);
      const first = this.records.get(key);
      if (!first) { this.records.set(key, event); return true; }
      const last = this.records.get(key + '/latest') ?? first;
      if (event.seq < first.seq) {
        this.records.set(key, event);
        this.records.set(key + '/latest', last);
      } else if (event.seq > last.seq) this.records.set(key + '/latest', event);
      else return false;
      return true;
    }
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

function message(event: StepEvent, kind: MessageKind, member: Pick<TeamMember, 'id' | 'label'> & { color?: string }, text: string, replyTo?: string): ChatMessage {
  return { id: idFor(event, kind), event, kind, memberId: member.id, speaker: member.label, color: member.color, text, replyTo };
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

function activityWork(event: StepEvent, team: Team, activity: NonNullable<ReturnType<Team['activityFor']>>, assignment?: string) {
  const label = activity.label;
  const performer = team.resolve(event);
  const caller = team.delegator(event);
  const handoff = event.status === 'started' && caller.id !== performer.id ?
    message(event, 'assignment', caller, performer.label + '님, ‘' + label + '’ 작업을 맡아 주세요.') : undefined;
  const work = message(event, 'work', performer, (activity.station.requires_cleanroom ? '팹에서 ' : '') + label + ' 중이에요.', handoff?.id ?? assignment);
  return handoff ? [handoff, work] : [work];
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

// Each stem can end in a polite request or a first-person commitment.
const fileList = ['파일 목록을 찾아', '파일 목록을 확인했어요.'] as const;
const fileEdit = ['파일 수정을 진행해', '파일 수정을 마쳤어요.'] as const;
const shellWork = ['터미널에서 명령을 실행해', '명령 실행이 끝났어요.'] as const;
const codeWork: Record<string, readonly [string, string]> = {
  glob: fileList, list: fileList, read: ['파일 내용을 살펴', '파일을 읽었어요.'],
  grep: ['파일에서 일치하는 내용을 찾아', '파일 안에서 검색을 마쳤어요.'],
  bash: shellWork, shell: shellWork,
  write: ['파일을 작성해', '파일을 작성했어요.'],
  edit: fileEdit, patch: fileEdit, apply_patch: fileEdit,
  webfetch: ['웹페이지를 열어', '웹페이지를 확인했어요.'], websearch: ['웹에서 자료를 찾아', '웹 검색을 마쳤어요.'],
  todowrite: ['할 일 목록을 정리해', '할 일 목록을 정리했어요.'],
  todoread: ['할 일 목록을 확인해', '할 일 목록을 확인했어요.'],
};

function serverWork(tool: string, rule?: string): readonly [string, string] {
  // A shared station describes where the actor stands, not what the MCP call does.
  if (!/(?:^|_)(?:query|lookup|search|fetch|list|get)(?:_|$)/i.test(tool)) return ['도구를 호출해', '응답을 받았어요.'];
  if (/issues?|tickets?/i.test(tool)) return ['이슈 내역을 찾아', '이슈 검색을 마쳤어요.'];
  if (/metrics?|timeseries/i.test(tool)) return ['지표를 조회해', '지표 조회를 마쳤어요.'];
  if (/catalog|metadata/i.test(tool)) return ['카탈로그를 살펴', '카탈로그 확인을 마쳤어요.'];
  if (/docs?|pages?|confluence/i.test(tool)) return ['관련 문서를 찾아', '문서 검색을 마쳤어요.'];
  if (/glossary|terms?/i.test(tool)) return ['용어를 찾아', '용어 확인을 마쳤어요.'];
  // A short operation such as "search" often gets its subject from the configured service.
  if (/^(?:query|lookup|search|fetch|list|get)$/i.test(tool)) {
    if (rule === 'catalog') return ['카탈로그 항목을 찾아', '카탈로그 검색을 마쳤어요.'];
    if (rule === 'docs') return ['관련 문서를 찾아', '문서 검색을 마쳤어요.'];
    if (rule === 'issue') return ['이슈 내역을 찾아', '이슈 검색을 마쳤어요.'];
    if (rule === 'monitor') return ['운영 지표를 조회해', '운영 지표를 확인했어요.'];
    if (rule === 'process') return ['공정 기록을 조회해', '공정 기록을 확인했어요.'];
    if (tool === 'search') return ['관련 항목을 찾아', '검색을 마쳤어요.'];
  }
  return ['요청한 데이터를 조회해', '조회가 끝났어요.'];
}

function readTarget(event: StepEvent) {
  if (event.tool_name !== 'read' || !event.label || event.label === 'read') return;
  const target = event.label.replace(/^read\s+/i, '');
  if (target === event.label && !/[\\/]|^\S+\.\w+$/.test(target)) return;
  return target.split(/[\\/]/).at(-1) || undefined;
}

function todoUpdate({ total, completed, titles }: NonNullable<StepEvent['todo_progress']>) {
  if (total === 0) return '현재 할 일 목록이 비어 있어요.';
  const items = (titles ?? []).slice(0, 2).map(title => '‘' + title + '’');
  const examples = items.length ? items.join(', ') + (items.length < total ? ' 등 ' : ' 항목을 포함해 ') : '';
  const list = examples + '할 일 ' + total + '개';
  if (completed === 0) return list + '를 정리했어요. 아직 끝낸 일은 없어요.';
  if (completed === total) return list + '를 모두 마쳤어요.';
  return list + ' 중 ' + completed + '개를 마쳤어요.';
}

function opencodeToolMessages(event: StepEvent, team: Team, steps: Map<string, StepEvent>, assignment?: string, previousTitle?: string | null) {
  const member = team.resolve(event);
  const requester = team.delegator(event);
  const name = event.tool_name ?? '';
  const title = event.label && event.label !== name ? event.label : undefined;
  const file = readTarget(event);
  const task = isDelegation(event);
  const server = event.mcp_server;
  const location = server ? server + '에서 ' : '';
  const [action, done] = server ? serverWork(name.slice(server.replace(/[^a-zA-Z0-9_-]/g, '_').length + 1), team.serverFor(event)?.id) :
    codeWork[name] ?? ['도구를 실행해', '도구 실행을 마쳤어요.'];
  if (event.status === 'started') {
    // The completed write publishes the updated checklist in a single message.
    if (name === 'todowrite' && event.todo_progress) return [];
    const request = task ? title ? '‘' + title + '’ 건을 맡아' : '이 부분을 맡아' : location + action;
    const ask = server || member.id === requester.id ? undefined : message(event, 'assignment', requester,
      member.label + '님, ' + request + phrase(event, [' 주세요.', ' 주시겠어요?']));
    let speech = location + action + '볼게요.';
    if (task) {
      const anotherDelegate = [...steps.values()].some(other => other.step_id !== event.step_id &&
        other.parent_step_id === event.parent_step_id && isDelegation(other) && !terminal(other));
      speech = anotherDelegate && title ? '그동안 저는 ‘' + title + '’ 건을 살펴볼게요.' :
        phrase(event, ['네, 제가 살펴볼게요.', '맡겨 주세요. 확인해 볼게요.']);
    }
    else if (title) speech = file ?
      '‘' + file + '’ 내용을 읽어볼게요.' : location + '‘' + title + '’부터 확인할게요.';
    return [...(ask ? [ask] : []), message(event, 'work', member, speech, ask?.id ?? assignment)];
  }
  if (event.status === 'succeeded') {
    if (task) {
      const reads = [...steps.values()].filter(step => step.status === 'succeeded' &&
        team.parentTask(step) === event.step_id && step.tool_name === 'read');
      const target = reads.length === 1 && readTarget(reads[0]);
      const detail = target ? '‘' + target + '’ 내용을 읽었어요. ' :
        reads.length ? '파일 읽기 ' + reads.length + '회를 마쳤어요. ' : '';
      const text = detail + (title ? '‘' + title + '’ 건을 마쳤어요.' : '맡은 부분을 확인했어요.');
      const report = message(event, 'reply', member, text, assignment);
      if (member.id === requester.id) return [report];
      return [report, message(event, 'acknowledgment', requester,
        phrase(event, ['고마워요. 답변에 참고할게요.', '확인했어요. 이어서 정리할게요.']), report.id)];
    }
    let text = location + done;
    const todo = event.todo_progress;
    if (name === 'todowrite' && todo) {
      text = todoUpdate(todo);
    } else if (file) {
      text = '‘' + file + '’ 내용을 읽었어요.';
    } else if (title && title !== previousTitle) {
      text = location + '‘' + title + '’ 작업을 마쳤어요.';
    }
    return [message(event, 'reply', member, text, assignment)];
  }
  const subject = title ? '‘' + title + '’' : server ? server + ' 요청' : task ? '맡은 조사' : '이번 작업';
  if (event.status === 'running') return [message(event, 'work', member, subject + ' 진행 중이에요.', assignment)];
  const text = event.status === 'failed' ? phrase(event, [subject + ' 도중 오류가 났어요.', subject + ' 중 오류를 만났어요.']) :
    event.status === 'waiting' ? subject + ' 대기 중이에요.' : subject + ' 도중 취소됐어요.';
  return [message(event, event.status === 'failed' ? 'error' : event.status, member, text, assignment)];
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

// The adapter updates each text part in place and splits oversized final answers
// into numbered frames. Keep its original position even when a say becomes a report.
export function speechPartId(step: string) {
  return step.replace(/-cont-\d+$/, '');
}

function collectSpeech(events: StepEvent[]) {
  const parts = new Map<string, { first: StepEvent; chunks: Map<number, StepEvent> }>();
  for (const event of events) {
    if (event.agent_id !== 'opencode' || event.step_type !== 'speech' || !event.speech) continue;
    const id = speechPartId(event.step_id);
    const number = id === event.step_id ? 1 : Number(event.step_id.slice(id.length + '-cont-'.length));
    let part = parts.get(id);
    if (!part) parts.set(id, part = { first: event, chunks: new Map() });
    part.chunks.set(number, event);
  }
  const utterances = new Map<StepEvent, { id: string; text: string; kind: NonNullable<StepEvent['speech']>['kind'] }>();
  for (const [id, { first, chunks }] of parts) {
    const ordered = [...chunks].sort(([a], [b]) => a - b);
    utterances.set(first, { id, kind: ordered[0][1].speech!.kind,
      text: ordered.map(([, chunk]) => chunk.speech!.text).join('') });
  }
  return utterances;
}

function conversationTurn(events: StepEvent[], team: Team, tables: readonly string[]) {
  const messages: ChatMessage[] = [];
  const steps = new Map<string, StepEvent>();
  const assignments = new Map<string, string>();
  const evidence = new Map<string, StepEvent>();
  const open = events.find(e => e.step_type === 'turn' && !terminal(e) && e.label);
  const utterances = collectSpeech(events);
  const speakers = new Set([...utterances.keys()].map(event => event.parent_step_id ?? 'turn'));
  const reports = new Set([...utterances].filter(([, part]) => part.kind === 'report').map(([event]) => event.parent_step_id));
  const answered = [...utterances.values()].some(part => part.kind === 'answer');
  const showOpening = !utterances.size && events.some(e => isToolCall(e) || e.step_type === 'turn' && terminal(e));
  let verdictSeen = false;
  let closed = false;
  if (!open) messages.push(message(events[0], 'context', system, '질문 원문을 수신하지 못했어요.'));
  for (const event of events) {
    const previous = steps.get(event.step_id);
    const step = { ...event, tool_kind: event.tool_kind ?? previous?.tool_kind, tool_name: event.tool_name ?? previous?.tool_name ?? null,
      mcp_server: event.mcp_server ?? previous?.mcp_server, subagent_type: event.subagent_type ?? previous?.subagent_type,
      parent_step_id: event.parent_step_id ?? previous?.parent_step_id ?? null, label: event.label ?? previous?.label ?? null };
    const opencode = event.agent_id === 'opencode';
    steps.set(event.step_id, step);
    if (event.step_type === 'turn') {
      closed = terminal(event);
      if (event === open) messages.push(message(event, 'question', questioner, (event.agent_id === 'opencode' && event.summary) || event.label!));
    }
    if (event.step_type === 'speech') {
      const part = utterances.get(event);
      if (part) {
        const kinds = { say: 'work', thinking: 'reasoning', report: 'reply', answer: 'report' } as const;
        const row = message(event, kinds[part.kind], team.resolve(step), part.text, assignments.get(step.parent_step_id ?? ''));
        row.id = JSON.stringify([event.session_id, event.run_id, 'speech', part.id]);
        row.speechKind = part.kind;
        messages.push(row);
      }
      continue;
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
      const assignment = assignments.get(event.step_id);
      const activity = team.activityFor(step);
      const thread = assignment ?? assignments.get(team.parentTask(step) ?? '');
      const rows = activity && (step.status === 'started' || step.status === 'running') ?
        activityWork(step, team, activity, thread) :
        opencode ? opencodeToolMessages(step, team, steps, thread, previous?.label) :
          toolMessages(step, team, tables, previous, assignment);
      const assigned = rows.find(row => row.kind === 'assignment');
      if (assigned) assignments.set(event.step_id, assigned.id);
      if (isDelegation(step) && step.status === 'succeeded' && reports.has(step.step_id)) continue;
      const spoken = !activity && isDelegation(step) && speakers.has(step.step_id);
      messages.push(...rows.filter(row => !spoken || row.kind !== 'work'));
      if (event.artifact && terminal(event) && event.status !== 'cancelled') evidence.set(event.step_id, event);
      continue;
    }
    if (opencode) {
      // The adapter emits several synthetic route stamps together when an answer is ready.
      // Speak once for opening and delivery while the route card still receives all stamps.
      if (showOpening && event.step_type === 'thinking' && event.status === 'running' && event.stage === 1) {
        messages.push(message(event, 'reasoning', team.leader, '무엇을 확인해야 할지 먼저 살펴볼게요.'));
      } else if (!answered && event.status === 'succeeded' && (event.step_type === 'answer' ||
          event.step_type === 'turn' && !messages.some(m => m.kind === 'report'))) {
        messages.push(message(event, 'report', team.leader, '정리해서 답변드렸어요.'));
      } else if (event.step_type === 'turn' && (event.status === 'failed' || event.status === 'cancelled')) {
        messages.push(message(event, event.status === 'failed' ? 'error' : 'cancelled', team.leader,
          event.status === 'failed' ? '답변을 마치기 전에 오류가 났어요.' : '요청이 취소돼 여기서 마칠게요.'));
      }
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
      if (step.step_type === 'speech' && !step.speech?.streaming ||
          step.step_type === 'thinking' && step.agent_id === 'opencode' && utterances.size) continue;
      const member = isToolCall(step) || step.step_type === 'speech' ? team.resolve(step) : team.leader;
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
    const turn = event.agent_id === 'opencode' ? 'turn' : event.step_type === 'turn' ? event.step_id :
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
