import './style.css';
import { Cleanroom } from './scene';
import { OfficeState } from './state';
import type { AnalysisReport, Delta, Manifest, Snapshot, Status, StepEvent } from './types';

function element<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}

const connection = element('connection');
const viewport = element('viewport');
const mapMessage = element('map-message');
const count = element('active-count');
const yieldCount = element('yield-count');
const events = element('events');
const eventEmpty = element('event-empty');
const processStations = element('process-stations');
const reportsList = element('reports');
const reportEmpty = element('report-empty');
const pageTitle = element('page-title');
const scenarioTitle = element('scenario-title');
const timeFormat = new Intl.DateTimeFormat('en-GB', { timeStyle: 'medium', hour12: false });
const statusClass: Record<Status, string> = {
  started: 'running', running: 'running', waiting: 'waiting',
  succeeded: 'succeeded', failed: 'failed', cancelled: 'idle',
};
let lastReports = '';

function setConnection(state: string, text: string) {
  connection.dataset.state = state;
  connection.querySelector('span')!.textContent = text;
}

function showReports(reports: AnalysisReport[], manifest: Manifest) {
  const signature = JSON.stringify(reports);
  if (lastReports === signature) return;
  lastReports = signature;
  reportsList.replaceChildren(...reports.map((report) => {
    const row = document.createElement('li');
    row.dataset.confirmed = String(report.confirmed);
    const meta = document.createElement('small');
    meta.textContent = `${manifest.zones[report.zone]?.label ?? report.zone}  /  ${report.runId}`;
    const title = document.createElement('strong');
    title.textContent = report.title;
    row.append(meta, title);
    if (report.summary) {
      const summary = document.createElement('p');
      summary.textContent = report.summary;
      row.append(summary);
    }
    return row;
  }));
  element('report-count').textContent = reports.length ? `${reports.length}건` : '';
  reportEmpty.hidden = reports.length > 0;
}

function showState(state: OfficeState, room: Cleanroom | undefined, manifest: Manifest, live?: StepEvent) {
  const lots = state.lots();
  const analyst = lots.findLast((lot) => lot.role === 'analyst' && lot.active) ??
    lots.findLast((lot) => lot.role === 'analyst');
  const engineers = state.engineers();
  const reports = state.reports();
  room?.setLots(lots.filter((lot) => lot.role !== 'analyst' || lot === analyst));
  const sceneReports = room?.setAnalysis(
    analyst, analyst && state.finding(analyst.runId), engineers, state.handoffs(), reports, live,
  );
  document.title = analyst || !lots.length ? 'Agent Office | 이상감지 이력 분석' : 'Agent Office | Back-end line';
  pageTitle.lang = scenarioTitle.lang = analyst ? 'ko' : 'en';
  pageTitle.textContent = analyst ? '이상감지 이력 분석' : 'Back-end line';
  scenarioTitle.textContent = analyst ? 'Open WebUI 요청에 대한 공정별 조사 진행 상황' :
    'Follow agent runs through packaging and final test.';
  if (!sceneReports) showReports(reports, manifest);
  const active = lots.filter((lot) => lot.active);
  count.textContent = String(active.length);
  const verifyYield = state.yield();
  const total = document.createElement('span');
  total.textContent = `/ ${verifyYield.executed}`;
  yieldCount.replaceChildren(String(verifyYield.passed), ' ', total);

  const activeStations = [...active, ...engineers.filter((lot) => lot.active)];
  for (const entry of processStations.children) {
    const station = entry as HTMLElement;
    const statuses = activeStations.filter((lot) => lot.zone === station.dataset.zone);
    const focused = statuses.find((lot) => ['running', 'started'].includes(lot.status)) ??
      statuses.find((lot) => lot.status === 'waiting') ?? statuses[0];
    station.dataset.status = focused ? statusClass[focused.status] : 'idle';
  }

  events.replaceChildren(...[...state.recent].reverse().map((event) => {
    const row = document.createElement('li');
    const isReport = event.step_type === 'report' && ['succeeded', 'failed'].includes(event.status);
    row.dataset.status = isReport ? 'idle' : statusClass[event.status];
    if (isReport) row.dataset.confirmed = String(event.status === 'succeeded');
    const time = document.createElement('time');
    time.dateTime = event.occurred_at;
    time.textContent = timeFormat.format(new Date(event.occurred_at));
    const identity = document.createElement('div');
    identity.className = 'event-identity';
    const lot = document.createElement('strong');
    lot.textContent = event.run_id;
    const status = document.createElement('span');
    status.className = 'event-status';
    status.textContent = isReport ? (event.status === 'succeeded' ? '이상 확인' : '이상 없음') : event.status;
    identity.append(lot, status);
    const details = document.createElement('p');
    const route = state.route(event);
    const isAnalystTool = event.step_type === 'tool' && Object.hasOwn(manifest.analysis_room?.spots ?? {}, route);
    const target = event.step_type === 'handoff' ? event.target_zone : route;
    const zone = (target && manifest.zones[target]?.label) ??
      (Object.hasOwn(manifest.analysis_room?.spots ?? {}, route) ? 'ANALYSIS ROOM' : event.step_type);
    const detail = event.tool_name ?? event.label;
    details.textContent = detail ? (isAnalystTool ? detail : `${zone} · ${detail}`) : zone;
    details.title = details.textContent;
    row.append(time, identity, details);
    return row;
  }));
  eventEmpty.hidden = state.recent.length > 0;
}

async function start() {
  const response = await fetch('./manifest.json');
  if (!response.ok) throw new Error('Could not load the floor manifest.');
  const manifest: Manifest = await response.json();
  const zones = Object.entries(manifest.zones);
  element('station-count').textContent = `${zones.length} stations`;
  zones.forEach(([zone, spec], index) => {
    const item = document.createElement('li');
    item.dataset.zone = zone;
    const number = document.createElement('span');
    number.textContent = String(index + 1).padStart(2, '0');
    const name = document.createElement('strong');
    name.textContent = spec.label;
    item.append(number, name);
    processStations.append(item);
  });

  let room: Cleanroom | undefined;
  try {
    room = new Cleanroom(viewport, manifest, (reports) => showReports(reports, manifest));
    mapMessage.hidden = true;
  } catch (error) {
    mapMessage.textContent = '3D floor unavailable. The event log is still live.';
    console.error(error);
  }

  const state = new OfficeState(manifest);
  const stream = new EventSource('/stream');
  stream.onopen = () => setConnection('live', 'Collector live');
  stream.onerror = () => setConnection('retry', 'Reconnecting');
  stream.addEventListener('snapshot', (message: MessageEvent<string>) => {
    state.reset(JSON.parse(message.data) as Snapshot);
    showState(state, room, manifest);
  });
  stream.addEventListener('delta', (message: MessageEvent<string>) => {
    const { event, replay } = JSON.parse(message.data) as Delta;
    if (replay || !state.apply(event)) return;
    if (event.status === 'failed' && event.step_type !== 'report') room?.flash(state.route(event));
    showState(state, room, manifest, event);
  });
}

void start().catch((error: unknown) => {
  setConnection('retry', 'Unavailable');
  mapMessage.textContent = 'Could not load the floor map.';
  console.error(error);
});
