import './style.css';
import type { connectLayoutEditor } from './editor';
import { fetchLayout, initialViewerLayout, loadLayout } from './editor/store';
import { ShiftRoster } from './shift-roster';
import { ChatHistory, conversation, lotLabel, speechPartId } from './chat';
import { ChatView, element, node, timeFormat } from './chat-view';
import type { AskView } from './ask-view';
import { PlaybackDirector } from './playback';
import { TimingDebug } from './timing';
import { Cleanroom } from './scene';
import { OfficeState, stageLabels, stageOf } from './state';
import { agentOptionLabels, loadOfficeConfig } from './office-config';
import type { OfficeConfig } from './office-config';
import {formatMemberCount, stageKeys, titleDefaults, type Titles} from './display-settings';
import {showComposerWorkspace} from './composer-workspace';
import {fetchActivities} from './editor/activities';
import type {installStudio} from './studio';
import { isFinished, memberRouter } from './team';
import { loadRoster, TeamCard } from './team-card';
import { ManifestError, validateManifest } from './manifest';
import type { Assignment } from './team';
import type { Delta, Lot, Snapshot, StepEvent } from './types';

const isAdmin = /^\/admin\/?$/.test(location.pathname);
const viewport = element('viewport');
const mapMessage = element('map-message');
const route = element('route-stages');
let titles: Titles = {};
const sharedRefreshMs = 2000;
const title = (key: keyof typeof titleDefaults) => titles[key] ?? titleDefaults[key];
function showTitles(next: Titles = {}) {
  titles = next;
  document.title = isAdmin ? '관리 · ' + (next.browserTitle ?? title('product')) : title('browserTitle');
  if (!isAdmin) element('map-title').textContent = title('pageTitle');
  element('product-name').textContent = title('product');
  element('chat-title').textContent = element('chat-toggle-title').textContent = title('chatTitle');
  const toggle = element('sheet-toggle');
  toggle.title = title('chatTitle') + (toggle.getAttribute('aria-expanded') === 'true' ? ' 접기' : ' 펼치기');
  element('chat-scroll').setAttribute('aria-label', title('chatTitle')+' 내역');
  element('messages').setAttribute('aria-label', title('teamName')+' 메시지');
  element('ask-thread').querySelector('option[value=""]')!.textContent = '전체 '+title('chatTitle');
  const askLabel = title('teamName')+'에 질문하기';
  element('ask-composer').setAttribute('aria-label',askLabel);
  element('ask-composer').querySelector('label[for="ask-question"]')!.textContent = askLabel;
  if (!element('ask-composer').hidden)
    element('chat-empty').querySelector('p')!.textContent = '아래에서 질문을 보내면 '+title('teamName')+'의 대화가 여기에 표시됩니다.';
  for (const [i,key] of stageKeys.entries()) route.children[i].lastElementChild!.textContent = title(key);
}

function setConnection(state: string, text: string) {
  const connection = element('connection');
  connection.dataset.state = state;
  connection.querySelector('span')!.textContent = text;
}

function connectCamera(room: Cleanroom, release: () => void) {
  const follow = element<HTMLButtonElement>('follow-view');
  follow.setAttribute('aria-pressed', String(room.view.following));
  const preset = element<HTMLSelectElement>('camera-preset');
  preset.value = room.view.preset ?? '';
  element('zoom-level').textContent = Math.round(room.view.zoom * 100) + '%';
  preset.addEventListener('change', () => {
    const key = preset.value;
    if (key === 'front' || key === 'iso' || key === 'top') room.view.setPreset(key);
  });
  element('reset-view').addEventListener('click', () => room.view.reset());
  element('zoom-in').addEventListener('click', () => room.view.zoomBy(1.25));
  element('zoom-out').addEventListener('click', () => room.view.zoomBy(0.8));
  follow.addEventListener('click', () => room.view.setFollow(follow.getAttribute('aria-pressed') !== 'true'));
  viewport.addEventListener('camerachange', event => {
    const { zoom, follow: active } = (event as CustomEvent<{ zoom: number; follow: boolean }>).detail;
    element('zoom-level').textContent = Math.round(zoom * 100) + '%';
    follow.setAttribute('aria-pressed', String(active));
    preset.value = room.view.preset ?? '';
    if (!active) release();
  });
}

for (const [i, key] of stageKeys.entries()) {
  const stage = node('li');
  stage.append(node('span', String(i + 1), 'stage-index'), node('span', title(key)));
  route.append(stage);
}

function showRoute(state: OfficeState, lot: Lot | undefined, tasks: Assignment[]) {
  const openStages = new Set(tasks.filter(task => !isFinished(task)).map(task => stageOf(task.event, state.route(task.event))));
  const stamps = state.routeCard(lot?.runId);
  const current: string[] = [];
  for (const stamp of stamps) {
    const row = route.children[stamp.stage - 1] as HTMLElement;
    const active = lot?.active && (stamp.current || openStages.has(stamp.stage));
    row.dataset.stamp = active ? 'current' : stamp.visits ? 'done' : 'waiting';
    const status = active ? '진행 중' : stamp.visits ? '방문' : lot && !lot.active ? '미실행' : '대기';
    const name = titles[stageKeys[stamp.stage - 1]] ?? stageLabels[stamp.stage - 1];
    row.title = name + ', ' + status + (stamp.visits > 1 ? ', ' + stamp.visits + '회 방문' : '');
    row.setAttribute('aria-label', row.title);
    if (active) { current.push(name); row.setAttribute('aria-current', 'step'); }
    else row.removeAttribute('aria-current');
  }
  const progress = stamps.find(stamp => stamp.current)?.stage ??
    (lot?.complete ? stageLabels.length : stamps.findLast(stamp => stamp.visits)?.stage ?? 0);
  element('route-progress').textContent = progress + ' / 7단계';
  element('route-current').textContent = !lot ? title('stage1')+' 대기' : !lot.active ? lot.complete ? title('stage7')+' 완료' : '조사 종료' :
    current.length ? current.join(', ') : '조사 중';
}

function showEvents(events: StepEvent[]) {
  const list = element('events');
  const seen = new Map([...list.children].map(row => [(row as HTMLElement).dataset.id, row]));
  for (const [i, event] of events.toReversed().entries()) {
    let row = seen.get(event.event_id);
    seen.delete(event.event_id);
    if (!row) {
      row = node('li');
      (row as HTMLElement).dataset.id = event.event_id;
      const detail = node('details');
      const title = node('summary');
      const time = node('time', timeFormat.format(new Date(event.occurred_at)));
      time.dateTime = event.occurred_at;
      title.append(time, node('span', event.step_type + ' / ' + event.status), node('strong', event.label ?? event.tool_name ?? lotLabel(event.run_id)));
      detail.append(title, node('pre', JSON.stringify(event, null, 2)));
      row.append(detail);
    }
    if (list.children[i] !== row) list.insertBefore(row, list.children[i] ?? null);
  }
  for (const old of seen.values()) old.remove();
  element('event-count').textContent = String(events.length);
  element('event-empty').hidden = !!events.length;
}

async function start() {
  async function loadConfig(path: string) {
    const response = await fetch(path);
    if (!response.ok) throw new ManifestError([`${path} HTTP ${response.status}`]);
    try {
      return await response.json();
    } catch {
      throw new ManifestError([`${path} JSON을 읽을 수 없습니다.`]);
    }
  }
  const reportConfigError = (error: unknown) => {
    const status = element('office-config-error');
    status.textContent = error instanceof Error ? error.message : '팀 구성 설정을 읽을 수 없습니다.';
    status.hidden = false;
    return undefined;
  };
  const [config, schema, roster, initialOffice] = await Promise.all([
    loadConfig('/manifest.json'), loadConfig('/manifest.schema.json'), loadRoster(), loadOfficeConfig().catch(reportConfigError),
  ]);
  const base = validateManifest(config, schema);
  let layout = await loadLayout(base);
  let office = initialOffice;
  showTitles(office?.titles);
  const viewer = initialViewerLayout(base, layout, office?.roster);
  const manifest = viewer.manifest;
  let deskIssue = viewer.issue;
  if (deskIssue) reportConfigError(new Error(deskIssue));
  const state = new OfficeState(manifest, roster, initialOffice);
  const shift = new ShiftRoster();
  const teamCard = new TeamCard(state.team.cards, state.team.members, shift.stateFor);
  const history = new ChatHistory();
  const tables = manifest.cleanroom.stocker.slots.map(slot => slot.table);
  let model = conversation([], state.team, tables);
  let ask: AskView | undefined;
  let selectedRun: string | undefined;
  let displayedRun: string | undefined;
  let room: Cleanroom | undefined;
  let editor: ReturnType<typeof connectLayoutEditor>;
  const regulars = () => state.team.members.filter(state.team.isRegular).map(member => member.id);
  const memberCount = element('member-count');
  memberCount.textContent = formatMemberCount(titles,regulars().length);
  try {
    room = new Cleanroom(viewport, manifest, state.team, teamCard, viewer.items);
    room.setDisplay(initialOffice?.display);
    room.view.setDefaultPreset(initialOffice?.display?.cameraPreset ?? 'front');
    if (isAdmin) editor = (await import('./editor')).connectLayoutEditor(base, room, layout, viewer, {
      roster: () => office?.roster,
      occupants: () => state.team.deskOccupants,
      agents: () => {
        const agents = state.team.members.filter(state.team.isRegular).map(member => ({
          id: state.team.cards.get(member.id)?.name ?? member.id,
          label: member.displayName ?? state.team.cards.get(member.id)?.name ?? member.label,
        }));
        const labels = agentOptionLabels(agents);
        return agents.map(({id}, i) => [id, labels[i]]);
      },
      apply: (updated, items, issue) => {
        if (deskIssue || issue) {
          deskIssue = issue;
          if (issue) reportConfigError(new Error(issue));
          else element('office-config-error').hidden = true;
        }
        state.configure(roster, office, updated);
        teamCard.update(state.team.cards, state.team.members);
        room!.applyLayout(updated, items, state.team, state.assignments(displayedRun));
        render();
      },
    });
    connectCamera(room, () => {
      if (selectedRun) { selectedRun = undefined; showOffice(); }
    });
    mapMessage.hidden = true;
  } catch (error) {
    mapMessage.textContent = '3D 지도를 불러오지 못했습니다. 팀 대화에서 조사 과정을 확인하세요.';
    for (const button of document.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('.camera-controls button, .camera-controls select')) button.disabled = true;
    console.error(error);
  }
  const chat = new ChatView(id => state.team.memberById(id), room ? msg => {
    selectedRun = msg.event.run_id;
    showOffice();
    const speaker = state.team.memberById(msg.memberId);
    room?.focusMember(speaker?.id ?? state.team.leader.id, speaker ? msg.text : undefined);
  } : undefined);
  function showOffice(live?: StepEvent, snapshot = false) {
    const turn = ask?.selected;
    const followedRun = turn ? model.messages.find(m => m.event.session_id === turn.session)?.event.run_id : selectedRun;
    const followedLot = followedRun ? state.lots().find(lot => lot.runId === followedRun) : undefined;
    const lot = followedLot ?? (turn ? undefined : state.displayLot());
    const run = lot?.runId;
    const tasks = state.assignments(run);
    const otherTasks = state.lots().filter(other => other.active && other.runId !== run)
      .flatMap(other => state.assignments(other.runId).filter(task => !isFinished(task)));
    room?.reserveOtherRuns(otherTasks);
    if (snapshot || displayedRun !== run || (live && live.run_id === run)) {
      room?.update(lot, tasks, state.leaderStep(run), live, state.staleTables(run), state.verdict(run));
    }
    const lots = state.lots();
    const liveTasks = lots.filter(item => item.active).flatMap(item => state.assignments(item.runId));
    const members = room?.presentMembers ?? state.team.members.filter(member =>
      state.team.isRegular(member) || liveTasks.some(task => task.member.id === member.id));
    shift.update(members, state.team.cards, lots, liveTasks, state.team.leader.id);
    memberCount.textContent = formatMemberCount(titles,members.length);
    displayedRun = run;
    const inRun = model.messages.filter(msg => msg.event.run_id === run);
    const freshPart = live?.run_id === run && live?.speech ? speechPartId(live.step_id) : undefined;
    const speaking = (freshPart && inRun.find(msg => msg.speechKind && speechPartId(msg.event.step_id) === freshPart)) ??
      inRun.findLast(msg => state.team.memberById(msg.memberId));
    room?.setChatSpeech(speaking || (ask?.receiving ? { memberId: state.team.leader.id, text: '새 세션의 질문을 접수했어요.' } : undefined));
    const question = element('header-question');
    question.textContent = turn?.question ?? inRun.findLast(msg => msg.kind === 'question')?.text ?? '';
    question.title = question.textContent;
    question.parentElement!.hidden = !question.textContent;
    const source = element('lot-source');
    source.textContent = lot?.agentId === 'opencode' ? 'opencode' :
      lot?.agentId === 'agent_office_anomaly_analyst' ? 'Open WebUI' : '';
    source.hidden = !source.textContent;
    element('lot-caption').textContent = !lot ? turn?.status ?? title('subtitle') :
      lotLabel(lot.runId);
    showRoute(state, lot, tasks);
  }
  function showChat(live = false) {
    const turn = ask?.selected;
    if (!turn) { chat.render(model.messages, model.typing, live); return; }
    const messages = model.messages.filter(m => m.event.session_id === turn.session);
    const runs = new Set(messages.map(m => m.event.run_id));
    ask?.syncSharedText(messages);
    chat.render(messages, model.typing.filter(t => runs.has(t.runId)), live);
  }
  let tokenRequired = true;
  async function enableAsking() {
    try {
      const response = await fetch('/ask/config', { cache: 'no-store', redirect: 'error' });
      if (!response.ok) return;
      const config = await response.json();
      if (config.enabled !== true) return;
      tokenRequired = config.token_required !== false;
    } catch { return; }
    const { AskView } = await import('./ask-view');
    element('chat-empty').querySelector('p')!.textContent = '아래에서 질문을 보내면 '+title('teamName')+'의 대화가 여기에 표시됩니다.';
    ask = new AskView(() => { selectedRun = undefined; showChat(); showOffice(); }, tokenRequired);
  }
  showOffice();
  const replaySession = new URLSearchParams(location.search).get('replay');
  if (!replaySession) {
    if (!isAdmin) void enableAsking();
    window.addEventListener('studio-applied', () => { if (!ask) void enableAsking(); });
  }
  function render(live?: StepEvent, snapshot = false) {
    model = conversation(history.events(), state.team, tables, stageKeys.map(key=>titles[key]));
    showChat(!!live);
    showOffice(live, snapshot);
    showEvents(state.recent);
  }
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const playback = new PlaybackDirector(({ event, replay }) => {
    const observed = history.add(event);
    const advanced = !replay && state.apply(event);
    if (observed || advanced) render(advanced ? event : undefined);
  }, event => state.team.stationFor(event)?.requires_cleanroom ?? event.tool_kind === 'sql', () => motion.matches);
  const hint = element('playback-hint');
  const timing = new URLSearchParams(location.search).get('debug') === 'timing' ?
    new TimingDebug(element('timing-debug')) : undefined;
  let frame = 0;
  function showPending() {
    room?.setCatchingUp(playback.pending > 0);
    hint.hidden = !playback.pending;
    hint.textContent = playback.pending ? '재생할 기록 ' + playback.pending + '건' : '';
    if (playback.pending && !frame) frame = requestAnimationFrame(tick);
  }
  function tick(now: number) {
    frame = 0;
    const before = playback.pending;
    playback.advance(now);
    if (before !== playback.pending) showPending();
    else if (before) frame = requestAnimationFrame(tick);
  }
  const castingSignature = (config: OfficeConfig) => JSON.stringify([config.catalog, config.mapping, config.choices, config.roster, config.tool_descriptions]);
  // An appearance-only edit must preserve live routes, held props and animation time.
  const teamSignature = (config: OfficeConfig) => castingSignature({...config, choices:
    Object.fromEntries(Object.entries(config.choices).map(([id, {avatar, ...choice}]) => [id, choice]))});
  let teamKey = initialOffice ? teamSignature(initialOffice) : '';
  let signature = initialOffice ? castingSignature(initialOffice) : '';
  let panel: Awaited<ReturnType<typeof installStudio>> | undefined;
  if (isAdmin) {
    const [{installStudio},{OfficePanel}] = await Promise.all([import('./studio'),import('./office-panel')]);
    panel = await installStudio({
      labels:editor, world:()=>room?.currentManifest ?? manifest, office:()=>office, saved:applyConfig,
      reload:async()=>{const saved = await loadOfficeConfig(); if (saved) applyConfig(saved);},
      state:shift.stateFor, editor:section=>editor?.showSection(section) ?? !section,
      legacy:config=>new OfficePanel(config,memberRouter(manifest),roster,name=>state.team.roleForAgent(name),applyConfig),
    });
  } else {
    // Viewers track saved layout changes without constructing editing controls or draft history.
    let activityKey = '';
    async function refreshLayout() {
      try {
        const next = await fetchLayout(base,layout);
        if (next.overlay !== layout.overlay && JSON.stringify(next.overlay) !== JSON.stringify(layout.overlay)) {
          layout = next;
          rebuildViewerLayout();
        } else layout = next;
        const activities = await fetchActivities();
        if (activities && JSON.stringify(activities.list) !== activityKey) {
          activityKey = JSON.stringify(activities.list);
          room?.setActivities(activities.list);
        }
      } catch { /* Keep the current map while the collector is unavailable. */ }
      window.setTimeout(refreshLayout,sharedRefreshMs);
    }
    void refreshLayout();
    void fetch('/studio/runtime', {cache:'no-store'}).then(async response=>{
      if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
        const runtime = await response.json();
        if (runtime.workspace) showComposerWorkspace(runtime.workspace);
      }
    }).catch(()=>{});
  }
  function rebuildViewerLayout() {
    const next = initialViewerLayout(base,layout,office?.roster);
    deskIssue = next.issue;
    state.configure(roster,office,next.manifest);
    teamCard.update(state.team.cards,state.team.members);
    room?.applyLayout(next.manifest,next.items,state.team,state.assignments(displayedRun));
    render(undefined,true);
    return true;
  }
  function applyConfig(config: OfficeConfig) {
    const previousRoster = office?.roster;
    office = config;
    if (JSON.stringify(config.titles ?? {}) !== JSON.stringify(titles)) {
      showTitles(config.titles);
      render();
    }
    room?.setDisplay(config.display);
    room?.view.setDefaultPreset(config.display?.cameraPreset ?? 'front');
    const next = castingSignature(config);
    if (next !== signature) {
      const nextTeamKey = teamSignature(config);
      const rebuilt = JSON.stringify(previousRoster) !== JSON.stringify(config.roster) && (isAdmin ? editor?.refreshTeam() : rebuildViewerLayout());
      if (!rebuilt) {
        state.configure(roster, config, room?.currentManifest ?? manifest);
        teamCard.update(state.team.cards, state.team.members);
        if (nextTeamKey !== teamKey || !room?.updateAvatars(state.team)) {
          room?.replaceTeam(state.team);
          render(undefined, true);
        }
      }
      editor?.refreshPicker();
      signature = next;
      teamKey = nextTeamKey;
    }
    if (deskIssue) reportConfigError(new Error(deskIssue));
    else element('office-config-error').hidden = true;
    panel?.refresh(config);
  }
  if (initialOffice) applyConfig(initialOffice);
  async function refreshConfig() {
    try {
      const previous = office;
      const config = await loadOfficeConfig();
      if (config && office === previous) applyConfig(config);
    } catch (error) { reportConfigError(error); }
    window.setTimeout(refreshConfig, sharedRefreshMs);
  }
  window.setTimeout(refreshConfig, sharedRefreshMs);
  if (replaySession) {
    const {playSession} = await import('./session-replay');
    await playSession(replaySession, event => {
      playback.push({event, replay:false}, performance.now());
      showPending();
    });
    return;
  }
  const stream = new EventSource('/stream');
  stream.onopen = () => setConnection('live', '연결됨');
  stream.onerror = () => setConnection('retry', '재연결 중');
  stream.addEventListener('snapshot', (message: MessageEvent<string>) => {
    const snapshot = JSON.parse(message.data) as Snapshot;
    for (const event of playback.reset()) history.add(event);
    timing?.reset();
    showPending();
    state.reset(snapshot);
    history.reset(snapshot);
    for (const run of snapshot.runs) for (const event of run.steps) panel?.observe(event);
    render(undefined, true);
  });
  stream.addEventListener('delta', (message: MessageEvent<string>) => {
    const now = performance.now();
    const delta = JSON.parse(message.data) as Delta;
    panel?.observe(delta.event);
    timing?.observe(delta, now);
    playback.push(delta, now);
    showPending();
  });
}

void start().catch((error: unknown) => {
  setConnection('retry', '연결 실패');
  mapMessage.textContent = import.meta.env.DEV && error instanceof ManifestError ?
    error.message : '현장 지도를 불러오지 못했습니다.';
  if (import.meta.env.DEV && error instanceof ManifestError) mapMessage.classList.add('manifest-error');
  console.error(error);
});
