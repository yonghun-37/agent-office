import './style.css';
import { Cleanroom } from './scene';
import { displayRun, OfficeState, stageOf } from './state';
import { isFinished } from './team';
import type { Assignment } from './team';
import type { AnalysisReport, Delta, Lot, Manifest, Snapshot, Status, StepEvent } from './types';

function element<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}
function node<T extends keyof HTMLElementTagNameMap>(tag: T, text?: string, className?: string) {
  const value = document.createElement(tag);
  if (text) value.textContent = text;
  if (className) value.className = className;
  return value;
}
const connection = element('connection');
const viewport = element('viewport');
const mapMessage = element('map-message');
const events = element('events');
const reports = element('reports');
const route = element('route-stages');
const evidencePanel = element('evidence-content');
const retryNote = element('retry-note');
const formatNumber = new Intl.NumberFormat('ko-KR');
const timeFormat = new Intl.DateTimeFormat('en-GB', { timeStyle: 'medium', hour12: false });
const stageLabels = ['질문 해석', '데이터 탐색', '조회', '맥락 확인', '구조 연결', '혐의 판단', '공정 인계', '보고'];
const statusText: Record<Status, string> = {
  started: '시작', running: '진행', waiting: '대기', succeeded: '완료', failed: '실패', cancelled: '취소',
};
let lastReports = '';
let lastEvidence = '';
let lastTasks = '';

const telemetryToggle = element<HTMLButtonElement>('telemetry-toggle');
const telemetry = element('telemetry');
telemetryToggle.addEventListener('click', () => {
  telemetry.hidden = !telemetry.hidden;
  telemetryToggle.setAttribute('aria-expanded', String(!telemetry.hidden));
  telemetry.closest('.dashboard')?.classList.toggle('wide', telemetry.hidden);
});
const mapScroll = element('map-scroll');
function positionMap(fraction: number) {
  mapScroll.scrollLeft = (mapScroll.scrollWidth - mapScroll.clientWidth) * fraction;
}
element('office-view').addEventListener('click', () => positionMap(0.18));
element('cleanroom-view').addEventListener('click', () => positionMap(1));
requestAnimationFrame(() => positionMap(0.18));

for (const [index, label] of stageLabels.entries()) {
  const row = node('li');
  row.append(node('span', String(index + 1), 'stage-number'), node('strong', label), node('small', '대기'));
  route.append(row);
}

function setConnection(state: string, text: string) {
  connection.dataset.state = state;
  connection.querySelector('span')!.textContent = text;
}

function zoneTitle(manifest: Manifest, id: string) {
  return manifest.office.zones[id]?.label ?? manifest.zones[id]?.label ??
    (id === 'terminal' ? manifest.cleanroom.terminal.label : undefined) ?? id;
}

function showReports(items: AnalysisReport[], manifest: Manifest) {
  const signature = JSON.stringify(items);
  if (lastReports === signature) return;
  lastReports = signature;
  reports.replaceChildren(...items.map((report) => {
    const row = node('li');
    row.dataset.confirmed = String(report.confirmed);
    const top = node('div', undefined, 'report-meta');
    const disposition = report.confirmed ? '이상 확인' : '이상 없음';
    top.append(node('small', zoneTitle(manifest, report.zone)), node('span', disposition));
    row.append(top);
    if (report.title !== disposition) row.append(node('strong', report.title));
    if (report.summary) row.append(node('p', report.summary));
    return row;
  }));
  element('report-count').textContent = items.length ? `${items.length}건` : '';
  element('report-empty').hidden = items.length > 0;
}

function showRoute(state: OfficeState, lot: Lot | undefined, tasks: Assignment[]) {
  const openStages = new Set(tasks.filter((task) => !isFinished(task))
    .map((task) => stageOf(task.event, state.route(task.event))));
  for (const stamp of state.routeCard(lot?.runId)) {
    const row = route.children[stamp.stage - 1] as HTMLElement;
    const current = stamp.current || openStages.has(stamp.stage);
    row.dataset.stamp = current ? 'current' : stamp.visits ? 'done' : 'waiting';
    row.dataset.visits = String(stamp.visits);
    row.querySelector('small')!.textContent = stamp.visits > 1 ? `↶ 재방문 ${stamp.visits - 1}` :
      current ? '진행 중' : stamp.visits ? '완료' : '대기';
    if (stamp.current) row.setAttribute('aria-current', 'step');
    else row.removeAttribute('aria-current');
  }
}

function showEvidence(lot: Lot | undefined, evidence: StepEvent[], finding: StepEvent | undefined, manifest: Manifest) {
  const focus = lot?.focus;
  const item = evidence.find((step) => step.step_id === focus?.step_id) ??
    (lot?.complete ? evidence.find((step) => step.artifact?.kind === 'verdict') : undefined);
  const artifact = item?.artifact;
  const retry = lot?.active && (focus?.tool_kind === 'sql' || focus?.tool_kind === 'catalog')
    ? evidence.find((event) => event.tool_kind === 'sql' && event.status === 'failed' &&
      event.step_id !== focus.step_id) : undefined;
  const signature = JSON.stringify([item, finding, retry, focus]);
  if (signature === lastEvidence) return;
  lastEvidence = signature;
  evidencePanel.replaceChildren();
  retryNote.hidden = !retry;
  retryNote.textContent = retry ? `이전 SQL 오류 · ${retry.artifact?.error ?? retry.label ?? '조회 실패'}` : '';
  evidencePanel.dataset.kind = artifact?.kind ?? '';
  evidencePanel.dataset.status = item?.status ?? '';
  if (!lot) {
    element('evidence-zone').textContent = '';
    evidencePanel.append(node('p', 'LOT이 들어오면 최신 조사 근거를 표시합니다.', 'empty'));
    return;
  }
  element('evidence-zone').textContent = zoneTitle(manifest, lot.zone);
  const headline = node('div', undefined, 'evidence-headline');
  const fresh = artifact?.metrics?.freshness_hours;
  headline.append(node('h3', artifact?.title ?? finding?.summary ?? focus?.label ?? '조사 근거 대기'));
  if (fresh != null) {
    headline.append(node('span', fresh > 24 ? `갱신 지연 · ${fresh}h` : `최근 갱신 · ${fresh}h`,
      fresh > 24 ? 'stamp-warning' : 'stamp'));
  }
  if (item?.status === 'failed') headline.append(node('span', '실패', 'stamp-error'));
  evidencePanel.append(headline);

  const lineage = artifact?.items?.filter((text) => /[←→]/.test(text)) ?? [];
  if (item?.tool_kind === 'catalog' && lineage.length) {
    const chain = node('div', undefined, 'lineage');
    chain.setAttribute('aria-label', '테이블 계보');
    const upstream = lineage.filter((entry) => entry.startsWith('←'));
    const downstream = lineage.filter((entry) => entry.startsWith('→'));
    if (upstream.length) chain.append(node('span', upstream.map((str) => str.slice(1).trim()).join(' / ')), node('b', '→'));
    chain.append(node('strong', artifact?.title));
    if (downstream.length) chain.append(node('b', '→'), node('span', downstream.map((str) => str.slice(1).trim()).join(' / ')));
    evidencePanel.append(chain);
  }
  if (artifact?.sql) evidencePanel.append(node('code', artifact.sql, 'sql-text'));
  if (artifact?.error) evidencePanel.append(node('p', artifact.error, 'error-detail'));
  const metrics = artifact?.metrics;
  const counters = metrics && [
    ['결과', metrics.rows, '행'], ['스캔', metrics.rows_scanned, '행'],
    ['소요', metrics.ms, 'ms'], ['검색 점수', metrics.score, ''],
  ].filter(([, value]) => value != null);
  if (counters?.length) {
    const counts = node('ul', undefined, 'artifact-metrics');
    for (const [name, value, unit] of counters) {
      const row = node('li');
      row.append(node('span', String(name)), node('strong', `${formatNumber.format(Number(value))}${unit ? ` ${unit}` : ''}`));
      counts.append(row);
    }
    evidencePanel.append(counts);
  }
  const notes = artifact?.items?.filter((text) => item?.tool_kind !== 'catalog' || !/^[←→]/.test(text));
  if (notes?.length) {
    const list = node('ul', undefined, `artifact-items ${item?.tool_kind === 'rag' ? 'doc-items' : ''}`);
    list.append(...notes.map((note) => node('li', note)));
    evidencePanel.append(list);
  }
}

function showEvents(state: OfficeState, manifest: Manifest) {
  events.replaceChildren(...[...state.recent].reverse().map((event) => {
    const row = node('li');
    const reached = ['succeeded', 'failed'].includes(event.status);
    const isReport = event.step_type === 'report' && reached;
    row.dataset.status = isReport ? 'succeeded' : event.status;
    const stamp = node('time', timeFormat.format(new Date(event.occurred_at)));
    stamp.dateTime = event.occurred_at;
    const column = node('div', undefined, 'event-text');
    const meta = node('div', undefined, 'event-meta');
    const part = event.target_zone && zoneTitle(manifest, event.target_zone);
    const id = node('strong', displayRun(event.run_id, event.parent_run_id, part ?? undefined));
    id.title = event.run_id;
    meta.append(id, node('span', isReport ? (event.status === 'succeeded' ? '이상 확인' : '이상 없음') :
      statusText[event.status]));
    const name = event.artifact?.title ?? event.label ?? event.tool_name ?? zoneTitle(manifest, state.route(event));
    const visualAssignment = event.role !== 'engineer' && ['tool', 'handoff'].includes(event.step_type);
    const member = visualAssignment ? state.team.resolve(event) : undefined;
    const leader = state.team.leader;
    const caption = member ? member.id === leader.id ? `${leader.label} · ${name}` :
      `${leader.label} → ${member.label} · ${name}` : name;
    const detail = node('p', caption);
    detail.title = [event.tool_name, event.artifact?.error ?? event.artifact?.sql].filter(Boolean).join(' · ') || caption;
    column.append(meta, detail);
    row.append(stamp, column);
    return row;
  }));
  element('event-empty').hidden = state.recent.length > 0;
}

const columns = ['waiting', 'progress', 'done'] as const;
function showTasks(tasks: Assignment[]) {
  const signature = JSON.stringify(tasks.map((task) => [task.id, task.status, task.member.id, task.title,
    task.result.artifact?.title]));
  if (signature === lastTasks) return;
  lastTasks = signature;
  const pending = tasks.filter((task) => !isFinished(task)).length;
  element('kanban-pending').textContent = pending ? `보고 대기 ${pending}` : '';
  for (const column of columns) {
    const list = element(`${column}-list`);
    const matching = tasks.filter((task) => column === 'done' ? isFinished(task) : task.status === column);
    if (column === 'done') matching.sort((a, b) => b.result.occurred_at.localeCompare(a.result.occurred_at) ||
      b.event.seq - a.event.seq);
    element(`${column}-count`).textContent = String(matching.length);
    list.replaceChildren(...matching.map((task) => {
      const row = node('li');
      row.dataset.task = task.id;
      row.dataset.assignee = task.member.id;
      row.dataset.status = task.status;
      row.style.setProperty('--member', task.member.color);
      const title = task.status === 'done' ? task.result.artifact?.title ?? task.title : task.title;
      row.title = `${task.member.label} · ${title}`;
      const badge = node('span', task.member.badge, 'assignee');
      const outcome = task.status === 'failed' ? '실패 · ' : task.status === 'cancelled' ? '종료 · ' : '';
      row.append(badge, node('strong', outcome + title));
      return row;
    }));
  }
}

function showState(state: OfficeState, room: Cleanroom | undefined, manifest: Manifest, live?: StepEvent) {
  const lots = state.lots();
  const lot = lots.findLast((item) => item.active) ?? lots.at(-1);
  const evidence = lot ? state.evidence(lot.runId) : [];
  const finding = lot && state.finding(lot.runId);
  const allReports = state.reports();
  const items = lot ? allReports.filter((report) => report.runId === lot.runId) : [];
  const tasks = state.assignments(lot?.runId);
  room?.update(lot, tasks, state.leaderStep(lot?.runId), finding, state.engineers(), items, live);
  showTasks(tasks);
  const lotLabel = element('lot-id');
  lotLabel.textContent = lot ? `${displayRun(lot.runId)} / ${lot.active ? '조사 중' : (lot.complete ? '보고 완료' : '조사 종료')}` : 'LOT 대기';
  if (lot) lotLabel.title = lot.runId;
  showRoute(state, lot, tasks);
  showEvidence(lot, evidence, finding, manifest);
  showReports(items, manifest);
  showEvents(state, manifest);
  for (const [key, value] of Object.entries(state.metrics(lot?.runId))) {
    element(`metric-${key}`).textContent = formatNumber.format(value);
  }
}

async function start() {
  const response = await fetch('./manifest.json');
  if (!response.ok) throw new Error('현장 매니페스트를 불러오지 못했습니다.');
  const manifest: Manifest = await response.json();
  let room: Cleanroom | undefined;
  try {
    room = new Cleanroom(viewport, manifest);
    mapMessage.hidden = true;
  } catch (error) {
    mapMessage.textContent = '3D 지도를 불러오지 못했습니다. 조사 경로와 이벤트 로그는 계속 갱신됩니다.';
    console.error(error);
  }

  const state = new OfficeState(manifest);
  const stream = new EventSource('/stream');
  stream.onopen = () => setConnection('live', '수집기 연결됨');
  stream.onerror = () => setConnection('retry', '수집기 다시 연결 중');
  stream.addEventListener('snapshot', (message: MessageEvent<string>) => {
    state.reset(JSON.parse(message.data) as Snapshot);
    showState(state, room, manifest);
  });
  stream.addEventListener('delta', (message: MessageEvent<string>) => {
    const { event, replay } = JSON.parse(message.data) as Delta;
    if (!replay && state.apply(event)) showState(state, room, manifest, event);
  });
}

void start().catch((error: unknown) => {
  setConnection('retry', '사용할 수 없음');
  mapMessage.textContent = '현장 지도를 불러오지 못했습니다.';
  console.error(error);
});
