import './style.css';
import { Cleanroom } from './scene';
import { OfficeState, stageOf } from './state';
import { isFinished } from './team';
import type { Assignment } from './team';
import type { AnalysisReport, Delta, Lot, Manifest, Snapshot, Status, StepEvent } from './types';

function element<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}
function node<T extends keyof HTMLElementTagNameMap>(tag: T, text?: string, className?: string) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
}
const viewport = element('viewport');
const mapMessage = element('map-message');
const route = element('route-stages');
const formatNumber = new Intl.NumberFormat('ko-KR');
const timeFormat = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const stageLabels = ['질문 해석', '데이터 탐색', '조회', '맥락 확인', '구조 연결', '혐의 판단', '공정 인계', '보고'];
const statusText: Record<Status, string> = {
  started: '시작', running: '진행', waiting: '대기', succeeded: '완료', failed: '실패', cancelled: '취소',
};
const readable = (text: string) => text.replace(/\s+·\s+/g, ', ');
const chevron = () => element('sheet-toggle').querySelector('svg')!.cloneNode(true);
const sheetToggle = element<HTMLButtonElement>('sheet-toggle');
const traveler = element('traveler');
function expandSheet(open: boolean) {
  traveler.classList.toggle('expanded', open);
  sheetToggle.setAttribute('aria-expanded', String(open));
  sheetToggle.setAttribute('aria-label', open ? '작업 전표 접기' : '작업 전표 펼치기');
}
sheetToggle.addEventListener('click', () => expandSheet(!traveler.classList.contains('expanded')));
traveler.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && traveler.classList.contains('expanded')) {
    expandSheet(false);
    sheetToggle.focus();
  }
});
const boardToggle = element('board-toggle');
boardToggle.addEventListener('click', () => {
  const columns = element('board-columns');
  columns.hidden = !columns.hidden;
  boardToggle.setAttribute('aria-expanded', String(!columns.hidden));
});

function connectCamera(room: Cleanroom) {
  const follow = element<HTMLButtonElement>('follow-view');
  element('reset-view').addEventListener('click', () => room.view.reset());
  element('zoom-in').addEventListener('click', () => room.view.zoomBy(1.25));
  element('zoom-out').addEventListener('click', () => room.view.zoomBy(0.8));
  follow.addEventListener('click', () => room.view.setFollow(follow.getAttribute('aria-pressed') !== 'true'));
  viewport.addEventListener('camerachange', (event) => {
    const { zoom, follow: active } = (event as CustomEvent<{ zoom: number; follow: boolean }>).detail;
    element('zoom-level').textContent = Math.round(zoom * 100) + '%';
    follow.setAttribute('aria-pressed', String(active));
  });
}

for (const [index, label] of stageLabels.entries()) {
  const row = node('li');
  row.dataset.stamp = 'waiting';
  row.append(node('span', String(index + 1).padStart(2, '0'), 'stage-number'), node('strong', label), node('small', '대기'));
  route.append(row);
}

function setConnection(state: string, text: string) {
  const connection = element('connection');
  connection.dataset.state = state;
  connection.querySelector('span')!.textContent = text;
}

function showRoute(state: OfficeState, lot: Lot | undefined, tasks: Assignment[]) {
  const openStages = new Set(tasks.filter((task) => !isFinished(task))
    .map((task) => stageOf(task.event, state.route(task.event))));
  let completed = 0;
  for (const stamp of state.routeCard(lot?.runId)) {
    const row = route.children[stamp.stage - 1] as HTMLElement;
    const current = !!lot?.active && (stamp.current || openStages.has(stamp.stage));
    row.dataset.stamp = current ? 'current' : stamp.visits ? 'done' : 'waiting';
    row.dataset.revisited = String(stamp.visits > 1);
    row.querySelector('small')!.textContent = current ? '진행 중' : stamp.visits > 1
      ? '재방문\n' + (stamp.visits - 1) : stamp.visits ? '완료' : lot && !lot.active ? '미실행' : '대기';
    if (current) row.setAttribute('aria-current', 'step');
    else row.removeAttribute('aria-current');
    if (!current && stamp.visits) completed++;
  }
  element('route-progress').textContent = completed + ' / 8';
}

function showVerdict(runId: string | undefined, evidence: StepEvent[], live: boolean) {
  const verdict = evidence.find((event) => event.artifact?.kind === 'verdict' && event.status === 'succeeded');
  const title = verdict?.artifact?.title;
  const rationale = evidence.find((event) => event.artifact?.kind === 'verdict' && event.summary)?.summary
    ?? verdict?.artifact?.items?.at(-1);
  element('verdict-rationale').hidden = !rationale;
  element('verdict-rationale').textContent = rationale ? readable(rationale) : '';
  const host = element('verdict');
  const key = JSON.stringify([runId, title]);
  if (key === host.dataset.key) return;
  host.dataset.key = key;
  host.dataset.ink = title === '이상 확인' ? 'alarm' : title === '데이터 이상' ? 'hold' :
    title === '이상 없음' ? 'clear' : title ? 'other' : 'pending';
  const stamp = node('strong', title ?? '판정 대기');
  stamp.id = 'verdict-stamp';
  if (live && title) stamp.classList.add('land');
  element('verdict-stamp').replaceWith(stamp);
}

function evidenceDetails(event: StepEvent) {
  const content = node('div', undefined, 'evidence-detail');
  const artifact = event.artifact!;
  if (event.summary) content.append(node('p', readable(event.summary)));
  if (artifact.sql) content.append(node('code', artifact.sql));
  if (artifact.error) content.append(node('p', readable(artifact.error), 'error-text'));
  const items = artifact.items?.filter((value) => value !== event.summary);
  if (items?.length) {
    const list = node('ul');
    list.append(...items.map((item) => node('li', readable(item))));
    content.append(list);
  }
  if (artifact.metrics) {
    const metrics = node('dl', undefined, 'artifact-metrics');
    for (const [field, label, unit] of [
      ['rows', '결과', '행'], ['rows_scanned', '스캔', '행'], ['ms', '소요 시간', 'ms'],
      ['score', '검색 점수', ''], ['freshness_hours', '갱신 경과', '시간'],
    ] as const) {
      const value = artifact.metrics[field];
      if (value != null) {
        const pair = node('div');
        pair.append(node('dt', label), node('dd', formatNumber.format(value) + unit));
        metrics.append(pair);
      }
    }
    content.append(metrics);
  }
  return content;
}

const evidenceKind: Record<string, string> = {
  sql: '조회', catalog: '카탈로그', glossary: '용어', rag: '문서', structure: '구조',
  handoff: '인계', report: '공정 보고', verdict: '판정',
};
function showEvidence(events: StepEvent[], reports: AnalysisReport[], state: OfficeState) {
  const list = element('evidence-content');
  const previous = new Map([...list.children].map((el) => [(el as HTMLElement).dataset.key, el as HTMLLIElement]));
  const rows = events.filter((event) => !!event.artifact && !['verdict', 'report'].includes(event.artifact.kind)
    && ['succeeded', 'failed'].includes(event.status))
    .map((event) => ({
      id: JSON.stringify([event.run_id, event.step_id]), title: readable(event.artifact!.title),
      type: evidenceKind[event.artifact!.kind] ?? '근거', time: Date.parse(event.occurred_at),
      detail: () => evidenceDetails(event), signature: JSON.stringify(event),
    }));
  for (const report of reports) {
    if (rows.some((row) => row.id === report.id)) continue;
    const name = state.team.members.find((member) => member.target_zone === report.zone)?.label ?? report.zone;
    rows.push({ id: report.id, title: name + ' / ' + readable(report.title), type: '공정 보고',
      time: report.time, detail: () => node('p', readable(report.summary ?? report.title), 'evidence-detail'),
      signature: JSON.stringify(report) });
  }
  rows.sort((a, b) => b.time - a.time);
  for (const [index, item] of rows.entries()) {
    let row = previous.get(item.id);
    previous.delete(item.id);
    if (!row || row.dataset.signature !== item.signature) {
      const open = row?.querySelector('details')?.open ?? false;
      row?.remove();
      row = node('li');
      row.dataset.key = item.id;
      row.dataset.signature = item.signature;
      const details = node('details');
      details.open = open;
      const summary = node('summary');
      summary.append(node('span', item.type), node('strong', item.title), chevron());
      details.append(summary, item.detail());
      row.append(details);
    }
    if (list.children[index] !== row) list.insertBefore(row, list.children[index] ?? null);
  }
  for (const row of previous.values()) row.remove();
  element('evidence-count').textContent = rows.length + '건';
  element('evidence-empty').hidden = rows.length > 0;
}

function showEvents(state: OfficeState) {
  element('events').replaceChildren(...[...state.recent].reverse().map((event) => {
    const row = node('li');
    const report = event.step_type === 'report' && ['succeeded', 'failed'].includes(event.status);
    row.dataset.status = report ? 'report' : event.status;
    const stamp = node('time', timeFormat.format(new Date(event.occurred_at)));
    stamp.dateTime = event.occurred_at;
    const source = event.parent_run_id ?? event.run_id;
    const name = event.artifact?.title ?? event.label ?? event.tool_name ?? statusText[event.status];
    const member = state.team.resolve(event);
    const title = node('strong', readable(name));
    const agent = node('small', member.label);
    agent.title = source;
    row.append(stamp, agent, title, node('span', report ? event.status === 'succeeded' ? '이상 확인' : '이상 없음' : statusText[event.status]));
    return row;
  }));
  element('event-count').textContent = String(state.recent.length);
  element('event-empty').hidden = state.recent.length > 0;
}
function showTasks(tasks: Assignment[]) {
  for (const column of ['waiting', 'progress', 'done'] as const) {
    const matching = tasks.filter((task) => column === 'done' ? isFinished(task) : task.status === column);
    if (column === 'done') matching.sort((a, b) => b.result.occurred_at.localeCompare(a.result.occurred_at));
    element(column + '-count').textContent = String(matching.length);
    element(column + '-list').replaceChildren(...matching.map((task) => {
      const row = node('li');
      row.dataset.assignee = task.member.id;
      row.dataset.status = task.status;
      row.style.setProperty('--member', task.member.color);
      const title = readable(task.status === 'done' ? task.result.artifact?.title ?? task.title : task.title);
      const outcome = task.status === 'failed' ? '실패, ' : task.status === 'cancelled' ? '취소, ' : '';
      row.title = task.member.label + ', ' + outcome + title;
      row.append(node('span', task.member.badge, 'assignee'), node('strong', outcome + title));
      return row;
    }));
  }
}

function showState(state: OfficeState, room: Cleanroom | undefined, live?: StepEvent) {
  const lot = state.displayLot();
  const runId = lot?.runId;
  const evidence = runId ? state.evidence(runId) : [];
  const reports = state.reports().filter((report) => report.runId === runId);
  const tasks = state.assignments(runId);
  const engineerTasks = state.engineerQueries(runId);
  const engineers = state.engineers().filter((engineer) => engineer.parentRunId === runId);
  room?.update(lot, tasks, state.leaderStep(runId), runId ? state.finding(runId) : undefined, engineers,
    live, engineerTasks, state.staleTables(runId));
  showTasks([...tasks, ...engineerTasks]);
  const question = state.question(runId);
  const lotState = lot?.active ? '조사 중' : lot?.complete ? '보고 완료' : '조사 종료';
  element('lot-id').textContent = runId ?? 'LOT 대기';
  element('header-question').textContent = question ?? (lot ? '접수된 질문' : '질문 대기 중');
  element('paper-question').textContent = question ?? (lot ? '접수된 질문' : '질문을 기다리고 있습니다.');
  const focus = lot?.focus;
  element('scene-caption').textContent = !lot ? 'Open WebUI에서 질문하면 여기에서 진행 과정이 보입니다' :
    lot.active && focus ? readable(focus.summary ?? focus.label ?? lotState) : lotState;
  showRoute(state, lot, tasks);
  showVerdict(runId, evidence, !!live);
  showEvidence([...evidence, ...engineers.flatMap((engineer) => state.evidence(engineer.runId))], reports, state);
  showEvents(state);
  for (const [key, value] of Object.entries(state.metrics(runId))) element('metric-' + key).textContent = formatNumber.format(value);
}

async function start() {
  const response = await fetch('./manifest.json');
  if (!response.ok) throw new Error('현장 설정을 불러오지 못했습니다.');
  const manifest: Manifest = await response.json();
  let room: Cleanroom | undefined;
  try {
    room = new Cleanroom(viewport, manifest);
    connectCamera(room);
    mapMessage.hidden = true;
  } catch (error) {
    mapMessage.textContent = '3D 지도를 불러오지 못했습니다. 작업 전표에서 진행 상황을 확인하세요.';
    for (const button of document.querySelectorAll<HTMLButtonElement>('.camera-controls button')) button.disabled = true;
    console.error(error);
  }
  const state = new OfficeState(manifest);
  const stream = new EventSource('/stream');
  stream.onopen = () => setConnection('live', '연결됨');
  stream.onerror = () => setConnection('retry', '연결이 끊겼습니다. 다시 연결하는 중');
  stream.addEventListener('snapshot', (message: MessageEvent<string>) => {
    state.reset(JSON.parse(message.data) as Snapshot);
    showState(state, room);
  });
  stream.addEventListener('delta', (message: MessageEvent<string>) => {
    const { event, replay } = JSON.parse(message.data) as Delta;
    if (!replay && state.apply(event)) showState(state, room, event);
  });
}
void start().catch((error: unknown) => {
  setConnection('retry', '연결할 수 없습니다');
  mapMessage.textContent = '현장 지도를 불러오지 못했습니다.';
  console.error(error);
});
