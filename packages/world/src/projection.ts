import { matches, zoneOf } from './geometry.js';
import { compileOfficeRule } from './rules.js';
import { cardActivity } from './motion-cards.js';
import type { Activity, MotionCardId, Office, Motions } from './types.js';

const metricLabels = {
  rows: ['결과', '행'],
  rows_scanned: ['스캔', '행'],
  ms: ['소요 시간', 'ms'],
  score: ['검색 점수', ''],
  freshness_hours: ['갱신 경과', '시간'],
} as const;
type Metrics = Partial<Record<keyof typeof metricLabels, number>>;
const numbers = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 6 });
interface InputStep {
  id: string;
  stepId?: string;
  kind: string;
  sessionID: string;
  created: number;
  agent?: string;
  childAgent?: string;
  partId?: string;
  tool?: string;
  server?: string;
  messageID?: string;
  callID?: string;
  inboxID?: string;
  lot?: string;
  text?: string;
  status?: string;
  parentStep?: string;
  timelineKind?: string;
  metrics?: Metrics;
  description?: string;
  todo?: { status: string; content?: string }[];
}
export interface Assignment {
  id: string;
  session: string;
  actor: string;
  caller: string;
  partId?: string;
  activity: string;
  label?: string;
  tool?: string;
  place: string | null;
  spot: string | null;
  tour: string[];
  status: string;
  motion: string;
  gowning?: { gown: string; ungown: string; entryShower: string; exitShower: string };
}
export interface ChatLine {
  id: string;
  session: string;
  kind: string;
  speaker: string;
  text: string;
}
export interface SceneSnapshot {
  assignments: Assignment[];
  chat: ChatLine[];
  lights: Record<string, 'run' | 'down' | 'idle'>;
}
export function sceneHash(text: string) {
  let value = 2166136261;
  for (const c of text) value = Math.imul(value ^ c.charCodeAt(0), 16777619);
  return value >>> 0;
}
export function defaultActorId(office: Office): string | undefined {
  const part = office.parts.find(p => p.id === office.routing.defaultPartId);
  return part?.leadAgent ?? part?.memberIds[0] ?? office.parts.find(p => p.memberIds.length)?.memberIds[0];
}
function namedEventActor(office: Office, name?: string): string | undefined {
  // Older recordings used this literal when the adapter had no agent metadata.
  if (!name || (name === 'unknown' && !office.parts.some(p => p.memberIds.includes('agent/unknown'))))
    return undefined;
  return name === 'user' ? 'user' : 'agent/' + name;
}
export function eventActorId(office: Office, name?: string) {
  return namedEventActor(office, name) ?? defaultActorId(office);
}
function selected(office: Office, definition: Activity, selectors: string[], bays?: Set<string>) {
  const out = new Set<string>();
  for (const s of selectors) {
    const byRoom = s.startsWith('room-type:') || s.startsWith('room-tag:');
    const value = s.slice(s.indexOf(':') + 1);
    const representatives = new Map<string, { id: string; rank: number }>();
    for (const [id, item] of Object.entries(office.world.items)) {
      if (bays && (!item.bay || !bays.has(item.bay))) continue;
      if (item.visitable === false || zoneOf(office, item.room) !== definition.zone) continue;
      if (definition.motionCard && !item.workSpots.length) continue;
      if (!byRoom) {
        if (matches(id, item, s)) out.add(id);
        continue;
      }
      const room = office.world.rooms[item.room],
        bay = item.bay && office.world.bays[item.bay];
      const matchesRoom = s.startsWith('room-type:') ? room.kind === value : room.tags?.includes(value);
      const matchesBay =
        bay && (s === 'room-type:bay' || (s.startsWith('room-tag:') && bay.tags?.includes(value)));
      if (!matchesRoom && !matchesBay) continue;
      const roomId = matchesBay ? item.bay! : item.room;
      const rank = item.workSpots.some((spot) => spot.use === 'report')
        ? 3
        : item.capabilities.includes('seat')
          ? 2
          : item.workSpots.length
            ? 1
            : 0;
      const prior = representatives.get(roomId);
      if (!prior || rank > prior.rank) representatives.set(roomId, { id, rank });
    }
    for (const { id } of representatives.values()) out.add(id);
  }
  return [...out];
}
function activityPool(office: Office, a: Activity, bays?: Set<string>) {
  return selected(office, a, a.tour === 'ordered' ? a.places : [...(a.main ? [a.main] : []), ...a.places], bays);
}
export function tourPool(office: Office, activity: string, bays?: Set<string>) {
  const a = office.activities[activity];
  return a ? activityPool(office, a, bays) : [];
}

function activityLines(office: Office, a: Activity, part?: Office['parts'][number]) {
  if (a.zone !== 'cleanroom' || (a.motionCard && a.motionCard !== 'equipment')) return [];
  return part?.lineIds.flatMap(id => office.lines.filter(line => line.id === id)) ?? [];
}

function activityBays(a: Activity, lines: Office['lines']) {
  if (lines.length || a.motionCard === 'equipment') return new Set(lines.flatMap(line => line.bayIds));
}

function eligiblePool(office: Office, a: Activity, bays?: Set<string>) {
  const pool = activityPool(office, a, bays);
  // A legacy cleanroom activity may name a station outside the selected part's lines.
  return !a.motionCard && bays && !pool.length ? selected(office, a, ['cap:inspect'], bays) : pool;
}

export function assignmentPlaces(office: Office, assignment: Assignment) {
  const a = office.activities[assignment.activity];
  const part = office.parts.find(p => p.id === assignment.partId);
  const pool = eligiblePool(office, a, activityBays(a, activityLines(office, a, part)));
  return pool.length ? pool : assignment.place ? [assignment.place] : [];
}

function ownedDesk(office: Office, actor?: string) {
  return actor && Object.entries(office.world.items).find(([, i]) => i.deskOwner === actor && i.visitable !== false && i.workSpots.length)?.[0];
}

export function motionCardPlaces(office: Office, card: MotionCardId, actorId = defaultActorId(office)) {
  const a = Object.values(office.activities).find(a => a.motionCard === card) ?? cardActivity(card);
  if (card === 'desk' && !a.places.length && !a.main) {
    const desk = ownedDesk(office, actorId);
    return desk ? [desk] : [];
  }
  const part = office.parts.find(p => !!actorId && p.memberIds.includes(actorId));
  return activityPool(office, a, activityBays(a, activityLines(office, a, part)));
}

export function motionCardAvailable(office: Office, card: MotionCardId, actorId = defaultActorId(office)) {
  return motionCardPlaces(office, card, actorId).length > 0;
}
/** Show an equipment tour from a part that can actually perform it in this layout. */
export function motionPreviewActor(office: Office, card: MotionCardId) {
  const primary = defaultActorId(office);
  if (card !== 'equipment' || motionCardAvailable(office, card, primary)) return primary;
  return office.parts.map(part => part.leadAgent ?? part.memberIds[0])
    .find(actor => actor && actor !== primary && motionCardAvailable(office, card, actor)) ?? primary;
}
/** Rotate equivalent visits across available lines and alternate additional analysis stops. */
function mappedVisit(
  office: Office,
  lines: Office['lines'],
  next: number,
  pool: string[],
  main: string[],
  nearest: (ids: string[]) => string[],
  full: (id: string) => number,
  occupied: Map<string, number>,
) {
  const offset = next % lines.length;
  const ordered = [...lines.slice(offset), ...lines.slice(0, offset)];
  const load = (id: string) => occupied.get(id) ?? 0;
  const groups = ordered
    .flatMap((line) => {
      const accepts = (id: string) => line.bayIds.includes(office.world.items[id].bay ?? '');
      const stops = nearest(pool.filter(accepts));
      const primary = nearest(main.filter(accepts));
      const best = [primary[0], stops[0]]
        .filter((id): id is string => !!id)
        .sort((a, b) => full(a) - full(b) || load(a) - load(b))[0];
      return best ? [{ line, best, stops }] : [];
    })
    .sort((a, b) => full(a.best) - full(b.best) || load(a.best) - load(b.best));
  if (!groups.length) return { place: null, stops: [], next };
  const first = groups[0];
  const alternating = [...groups.slice(1), first];
  const stops: string[] = [];
  for (let i = 0; i < Math.max(...alternating.map((group) => group.stops.length)); i++)
    for (const group of alternating) if (group.stops[i]) stops.push(group.stops[i]);
  return { place: first.best, stops, next: lines.indexOf(first.line) + 1 };
}
const finished = (v: string) => ['succeeded', 'failed', 'cancelled'].includes(v);
interface Work {
  assignment: Assignment;
  label: string;
  motions: Motions;
  order: number;
  started: number;
  metrics?: Metrics;
  burst: ChatLine;
  bays?: Set<string>;
  status: string;
}
function summarize(work: Work[]) {
  const labels = new Map<string, number>();
  for (const w of work) labels.set(w.label, (labels.get(w.label) ?? 0) + 1);
  const failed = work.filter((w) => w.status === 'failed').length,
    cancelled = work.filter((w) => w.status === 'cancelled').length;
  const counts = [...labels].slice(0, 3).map(([label, count]) => label + ' ' + count + '건');
  if (labels.size > 3) counts.push('외 ' + (labels.size - 3) + '종');
  const detail = counts.join(', ');
  const summary = work.some((w) => !finished(w.status))
    ? '조사 중인 작업은 ' + detail + '이에요'
    : detail + (failed || cancelled ? '을 기록했어요' : '을 마쳤어요');
  const successful = work.filter((w) => w.status === 'succeeded' && w.metrics).map((w) => w.metrics!);
  const rows = successful.flatMap((m) => (m.rows === undefined ? [] : [m.rows]));
  let detailMetric: string | undefined;
  for (const m of successful) {
    const key = (Object.keys(metricLabels) as (keyof Metrics)[]).find((k) => Number.isFinite(m[k]));
    if (key) detailMetric = metricLabels[key][0] + ' ' + numbers.format(m[key]!) + metricLabels[key][1];
  }
  return [
    summary,
    failed && failed + '건 실패',
    cancelled && cancelled + '건 취소',
    rows.length ? '결과 ' + numbers.format(rows.reduce((a, b) => a + b, 0)) + '행' : detailMetric,
  ]
    .filter(Boolean)
    .join('. ');
}
export function createInterpreter(office: Office, seed: string | number = 0) {
  const work = new Map<string, Work>(),
    seen = new Set<string>(),
    usage = new Map<string, number>();
  const desks = new Map<string, string>(),
    delegations = new Map<string, ChatLine>();
  const chat: ChatLine[] = [],
    lastBurst = new Map<string, ChatLine>();
  const rules = office.rules.map((rule) => ({ rule, test: compileOfficeRule(rule) }));
  const nextLine = new Map<string, number>();
  const codeModeWrappers = new Set<string>();
  // Once native metadata identifies inner calls, the outer execute row carries
  // their lifecycle but no independent physical task or work-spot reservation.
  function releaseWrapper(a: Assignment) {
    a.place = null;
    a.spot = null;
    a.tour = [];
    delete a.gowning;
    if (!finished(a.status)) {
      a.status = 'running';
      a.motion = 'idle';
    }
  }
  let order = 0;
  function reserve(assignment: Assignment) {
    if (!assignment.place) return;
    const item = office.world.items[assignment.place];
    const ids = item.workSpots.length ? item.workSpots.map((s) => s.id) : ['work'];
    const active = [...work.values()].filter(
      (w) => w.assignment !== assignment && !finished(w.status) && w.assignment.spot,
    );
    const free =
      !active.some((w) => w.assignment.actor === assignment.actor) &&
      ids.find((s) => !active.some((w) => w.assignment.spot === assignment.place + '/' + s));
    if (free) assignment.spot = assignment.place + '/' + free;
  }
  function releaseWaiting() {
    for (const candidate of work.values())
      if (candidate.assignment.status === 'waiting') {
        reserve(candidate.assignment);
        if (candidate.assignment.spot) {
          candidate.assignment.status = 'running';
          candidate.assignment.motion = candidate.motions.working ?? 'think';
        }
      }
  }
  function finish(w: Work, status: string, metrics?: Metrics) {
    w.status = status;
    w.order = ++order;
    w.metrics = metrics;
    w.assignment.status = status;
    w.assignment.motion =
      status === 'failed'
        ? (w.motions.error ?? 'error_shock')
        : status === 'cancelled'
          ? 'idle'
          : (w.motions.success ?? 'cheer');
  }
  function snapshot(): SceneSnapshot {
    const lights: SceneSnapshot['lights'] = {};
    const affected = new Map<string, Work[]>();
    for (const [id, item] of Object.entries(office.world.items))
      if (zoneOf(office, item.room) === 'cleanroom') lights[id] = 'idle';
    for (const w of work.values()) {
      const a = w.assignment;
      if (!a.place || (!a.spot && !finished(w.status))) continue;
      const group = new Set([a.place]);
      for (const i of office.activities[a.activity].indicators ?? [])
        if (matches(a.place, office.world.items[a.place], i.at))
          for (const [id, item] of Object.entries(office.world.items))
            if (
              (!w.bays || (item.bay && w.bays.has(item.bay))) &&
              i.targets.some((s) => matches(id, item, s))
            )
              group.add(id);
      for (const id of group) {
        const ar = affected.get(id) ?? [];
        ar.push(w);
        affected.set(id, ar);
      }
    }
    for (const [id, ws] of affected) {
      const last = ws.reduce((a, b) => (a.order > b.order ? a : b));
      const failure = ws.some((w) => w.status === 'failed' && w.order >= last.started);
      lights[id] = failure ? 'down' : ws.some((w) => !finished(w.status)) ? 'run' : 'idle';
    }
    return {
      assignments: [...work.values()].map((w) => ({
        ...w.assignment,
        ...(w.assignment.gowning ? { gowning: { ...w.assignment.gowning } } : {}),
        tour: [...w.assignment.tour],
      })),
      chat: chat.map((c) => ({ ...c })),
      lights,
    };
  }
  function advance(s: InputStep) {
    if (seen.has(s.id)) return;
    seen.add(s.id);
    // Separate events for concurrent sessions can use the same message/call IDs.
    const scope = s.lot ?? s.sessionID;
    const id = s.stepId ?? JSON.stringify([s.sessionID, s.messageID ?? '', s.callID ?? s.id]);
    const routed = office.parts.find((part) => part.id === s.partId);
    const nativeActor = namedEventActor(office, s.agent);
    const speaker = nativeActor ?? defaultActorId(office);
    const add = (kind: string, who: string, text: string) => {
      const row = { id: s.id + '/' + kind, kind, speaker: who, text, session: s.sessionID };
      chat.push(row);
      return row;
    };
    function closeBursts(actor: string) {
      for (const [id, row] of lastBurst)
        if (row.session === s.sessionID && row.speaker === actor) lastBurst.delete(id);
    }
    const matched = rules.find(r => r.test(s.server, s.tool ?? '', s.description ?? ''))?.rule;
    if (
      s.kind === 'tool.start' ||
      s.kind === 'tool.end' ||
      (s.kind === 'delegation' && (matched || work.has(id)))
    ) {
      let w = work.get(id);
      if (w && finished(w.status)) return;
      if (!w) {
        if (s.parentStep && id.startsWith(s.parentStep + ':')) {
          codeModeWrappers.add(s.parentStep);
          const wrapper = work.get(s.parentStep);
          if (wrapper) releaseWrapper(wrapper.assignment);
        }
        const rule = matched;
        const activity = rule?.activity ?? 'other',
          a = office.activities[activity];
        const actor = speaker;
        if (!actor || actor === 'user') return;
        const membership = office.parts.find(part => part.memberIds.includes(actor));
        const part = a.motionCard ? membership : (routed ?? membership);
        const lines = activityLines(office, a, part);
        const bays = activityBays(a, lines);
        let desk = ownedDesk(office, actor) ?? desks.get(actor);
        if (!desk && (!rule || a.motionCard)) {
          desk = Object.entries(office.world.items).find(
            ([id, i]) =>
              !i.deskOwner && i.visitable !== false && i.workSpots.length && ['desk', 'workstation'].includes(i.type) && ![...desks.values()].includes(id),
          )?.[0];
          if (desk) desks.set(actor, desk);
        }
        const pool = eligiblePool(office, a, bays);
        const main = a.main ? selected(office, a, [a.main], bays) : [];
        const previous = [...work.values()]
          .reverse()
          .find((w) => w.assignment.actor === actor && w.assignment.place);
        const originId = previous?.assignment.place ?? desk;
        const origin = originId && office.world.items[originId]?.pose;
        const occupied = new Map<string, number>();
        for (const w of work.values()) {
          const { place, spot } = w.assignment;
          if (place && (spot || bays) && !finished(w.status))
            occupied.set(place, (occupied.get(place) ?? 0) + 1);
        }
        const full = (id: string) =>
          Number((occupied.get(id) ?? 0) >= Math.max(1, office.world.items[id].workSpots.length));
        const distance = (id: string) => {
          const p = office.world.items[id].pose;
          return origin ? Math.hypot(origin[0] - p[0], origin[2] - p[2]) : 0;
        };
        const nearestFree = (ids: string[]) =>
          [...ids].sort(
            (a, b) =>
              full(a) - full(b) ||
              (bays ? (occupied.get(a) ?? 0) - (occupied.get(b) ?? 0) : 0) ||
              distance(a) - distance(b) ||
              (usage.get(a) ?? 0) - (usage.get(b) ?? 0),
          );
        const choices = pool
          .slice()
          .sort(
            (l, r) =>
              (usage.get(l) ?? 0) - (usage.get(r) ?? 0) ||
              sceneHash(seed + '/' + scope + '/' + id + '/' + l) -
                sceneHash(seed + '/' + scope + '/' + id + '/' + r),
          );
        let place = !rule
          ? (desk ?? null)
          : (nearestFree(main)[0] ?? (a.tour ? choices[0] : nearestFree(pool)[0]) ?? null);
        let tourChoices = choices;
        if (lines.length && part) {
          const mapped = mappedVisit(
            office,
            lines,
            nextLine.get(part.id) ?? 0,
            pool,
            main,
            nearestFree,
            full,
            occupied,
          );
          place = mapped.place;
          tourChoices = mapped.stops;
          nextLine.set(part.id, mapped.next);
        }
        const deskFallback = !!a.motionCard && !place;
        if (deskFallback) place = desk ?? null;
        const draw = sceneHash(seed + '/' + scope + '/' + id) % 16;
        const extra = tourChoices.filter((v) => v !== place).slice(0, draw === 0 ? 1 : draw < 3 ? 2 : 3);
        let tour = place ? [place] : [];
        if (!deskFallback && a.tour === 'ordered') tour = pool;
        else if (!deskFallback && place && a.zone === 'cleanroom' && (!a.motionCard || a.tour))
          tour = [...extra, place];
        for (const stop of tour) usage.set(stop, (usage.get(stop) ?? 0) + 1);
        const type = place ? office.world.items[place].type : '';
        const defaults: Record<string, string> = {
          queryTool: 'typing',
          kiosk: 'mouse_click',
          validation: 'take_notes',
          other: 'typing',
          workstation: 'typing',
          desk: 'typing',
        };
        const working =
          type.startsWith('pkg-') || type.startsWith('hbm-') || type.startsWith('rt-')
            ? 'operate_panel'
            : /board|visualization/i.test(type)
              ? 'write_whiteboard'
              : /shelf|library|bookcase/i.test(type)
                ? 'read_screen'
                : (defaults[type] ?? 'think');
        const motions = { working, success: 'nod_yes', error: 'error_shock', ...a.motions, ...rule?.motions };
        if (deskFallback && a.motionCard !== 'desk') motions.working = 'typing';
        const label = rule?.label ?? a.verb;
        const burstKey = JSON.stringify([scope, actor, s.parentStep ?? '']);
        let row = lastBurst.get(burstKey);
        if (!row) {
          row = add('work', actor, '');
          lastBurst.set(burstKey, row);
        }
        const assignment: Assignment = {
          id,
          actor,
          caller: actor,
          ...(part && { partId: part.id }),
          session: s.sessionID,
          activity,
          label,
          ...(s.tool && { tool: s.tool }),
          place,
          spot: null,
          tour,
          status: 'running',
          motion: motions.working ?? 'think',
        };
        if (place && !deskFallback && a.zone === 'cleanroom') {
          const variants = ['gown_classic', 'gown_hop', 'gown_check', 'gown_boots', 'gown_wave'];
          const showers = ['air_shower_turn', 'air_shower_jog', 'air_shower_shake'];
          const ticket = JSON.stringify([actor, scope, id, seed]);
          const selected = office.avatars[actor]?.gowning;
          const gown =
            selected && selected !== 'random'
              ? selected
              : variants[sceneHash(ticket + '/gown') % variants.length];
          assignment.gowning = {
            gown,
            ungown: 'de' + gown,
            entryShower: showers[sceneHash(ticket + '/entry') % showers.length],
            exitShower: showers[sceneHash(ticket + '/exit') % showers.length],
          };
        }
        w = {
          assignment,
          status: 'running',
          label,
          motions,
          order: ++order,
          started: order,
          burst: row,
          bays,
        };
        if (codeModeWrappers.has(id)) releaseWrapper(assignment);
        else {
          reserve(assignment);
          if (!assignment.spot) {
            assignment.status = 'waiting';
            assignment.motion = 'idle';
          }
        }
        work.set(id, w);
      }
      if (s.kind === 'tool.end' || (s.kind === 'delegation' && finished(s.status ?? ''))) {
        const status = s.status ?? 'succeeded';
        finish(w, status, s.metrics);
        if (status === 'failed' || status === 'cancelled')
          add(
            status,
            w.assignment.actor,
            status === 'failed' ? '이번 작업 중 오류를 만났어요.' : '이번 작업 도중 취소됐어요.',
          );
        releaseWaiting();
      }
      w.burst.text = summarize([...work.values()].filter((v) => v.burst === w.burst));
    } else if (s.timelineKind === 'execution' && (s.status === 'cancelled' || s.status === 'failed')) {
      for (const w of work.values())
        if (w.assignment.session === s.sessionID && !finished(w.status)) {
          finish(w, s.status);
          w.burst.text = summarize([...work.values()].filter((other) => other.burst === w.burst));
        }
      releaseWaiting();
      if (!speaker) return;
      add(s.status, speaker, s.status === 'cancelled' ? '요청이 취소됐어요.' : '실행 오류');
      closeBursts(speaker);
    } else if (s.kind === 'delegation' && s.childAgent) {
      const delegationKey = s.stepId ?? JSON.stringify([scope, s.sessionID, s.childAgent, s.callID ?? '']);
      const report = finished(s.status ?? '');
      const key = delegationKey + (report ? '/report' : '/start');
      const person = namedEventActor(office, s.childAgent);
      const from = report ? person : speaker;
      if (!delegations.has(key) && person && from) {
        const name = office.avatars[person]?.displayName ?? s.childAgent;
        const label = report
          ? s.status === 'failed'
            ? '위임 작업 실패'
            : s.status === 'cancelled'
              ? '위임 작업 취소'
              : '위임 작업 완료'
          : name + '님, 이 부분을 맡아 주세요.';
        delegations.set(key, add(report ? 'reply' : 'delegation', from, label));
        closeBursts(person);
        if (speaker) closeBursts(speaker);
      }
    } else if (
      s.kind === 'text' ||
      s.kind === 'error' ||
      s.kind === 'todo' ||
      (s.kind === 'session.status' && s.text)
    ) {
      const text =
        s.text ??
        (s.kind === 'todo' && s.todo
          ? '할 일 ' + s.todo.filter((t) => t.status === 'completed').length + '/' + s.todo.length
          : s.kind === 'error'
            ? '실행 오류'
            : '');
      if (text && speaker) {
        add(s.timelineKind === 'prompt' ? 'question' : s.kind, speaker, text);
        if (s.timelineKind === 'prompt' && routed?.leadAgent)
          add('receipt', routed.leadAgent, routed.name + '에서 확인하겠습니다.');
        closeBursts(speaker);
      }
    }
  }
  function apply(s: InputStep) {
    advance(s);
    return snapshot();
  }
  function applyMany(steps: readonly InputStep[]) {
    for (const step of steps) advance(step);
    return snapshot();
  }
  return { apply, applyMany, snapshot };
}
