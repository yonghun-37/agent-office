import './style.css';
import { Cleanroom } from './scene';
import { OfficeState } from './state';
import type { Delta, Manifest, Snapshot, Status } from './types';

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
const timeFormat = new Intl.DateTimeFormat('en-GB', { timeStyle: 'medium', hour12: false });
const statusClass: Record<Status, string> = {
  started: 'running', running: 'running', waiting: 'waiting',
  succeeded: 'succeeded', failed: 'failed', cancelled: 'idle',
};

function setConnection(state: string, text: string) {
  connection.dataset.state = state;
  connection.querySelector('span')!.textContent = text;
}

function showState(state: OfficeState, room: Cleanroom | undefined, manifest: Manifest) {
  const lots = state.lots();
  room?.setLots(lots);
  const active = lots.filter((lot) => lot.active);
  count.textContent = String(active.length);
  const verifyYield = state.yield();
  const total = document.createElement('span');
  total.textContent = `/ ${verifyYield.executed}`;
  yieldCount.replaceChildren(String(verifyYield.passed), ' ', total);

  for (const entry of processStations.children) {
    const station = entry as HTMLElement;
    const statuses = active.filter((lot) => lot.zone === station.dataset.zone);
    const focused = statuses.find((lot) => ['running', 'started'].includes(lot.status)) ??
      statuses.find((lot) => lot.status === 'waiting') ?? statuses[0];
    station.dataset.status = focused ? statusClass[focused.status] : 'idle';
  }

  events.replaceChildren(...[...state.recent].reverse().map((event) => {
    const row = document.createElement('li');
    row.dataset.status = statusClass[event.status];
    const time = document.createElement('time');
    time.dateTime = event.occurred_at;
    time.textContent = timeFormat.format(new Date(event.occurred_at));
    const identity = document.createElement('div');
    identity.className = 'event-identity';
    const lot = document.createElement('strong');
    lot.textContent = event.run_id;
    const status = document.createElement('span');
    status.className = 'event-status';
    status.textContent = event.status;
    identity.append(lot, status);
    const details = document.createElement('p');
    const zone = manifest.zones[state.route(event)]?.label ?? event.step_type;
    const detail = event.tool_name ?? event.label;
    details.textContent = detail ? `${zone} · ${detail}` : zone;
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
    room = new Cleanroom(viewport, manifest);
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
    if (event.status === 'failed') room?.flash(state.route(event));
    showState(state, room, manifest);
  });
}

void start().catch((error: unknown) => {
  setConnection('retry', 'Unavailable');
  mapMessage.textContent = 'Could not load the floor map.';
  console.error(error);
});
