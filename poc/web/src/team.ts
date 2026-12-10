import { itemSpotId } from './editor/catalog.ts';
import { globMatcher, compileRule, toolKey } from './studio/rules.ts';
import { activityPlaces, choosePlace, placeMotion } from './studio/places.ts';
import type { CastRule, Manifest, RosterAgent, ServerRule, Station, StepEvent, TeamMember, TeamRoster } from './types';
import { agentChoiceKey, type OfficeConfig } from './office-config.ts';

type TeamConfig = Pick<Partial<Manifest>, 'team' | 'cleanroom' | 'office' | 'spare_members' | 'characters' | 'mcp_servers' | 'subagents' | 'stations' | 'default_station' | 'tool_routing' | 'legacy_tool_routing'>;

const defaultLeader: TeamMember = {
  id: 'leader', label: '리더', badge: '리더', color: '#f3bb69', desk: [-7, 0, -0.5],
};

export function isToolCall(event: StepEvent) {
  return event.step_type === 'tool' ||
    (event.step_type === 'retrieval' && Boolean(event.tool_name || event.tool_kind));
}

export function nameRouter(routes: Record<string, string>) {
  const patterns = Object.entries(routes)
    .filter(([pattern]) => pattern.includes('*'))
    .map(([pattern, zone]) => ({ matches: globMatcher(pattern), zone }));
  return (name: string) => Object.hasOwn(routes, name) ? routes[name] :
    patterns.find(({ matches }) => matches(name))?.zone;
}

export function isDelegation(event: StepEvent) {
  return event.agent_id === 'opencode' && isToolCall(event) && !event.mcp_server &&
    (event.tool_name === 'task' || event.tool_name === 'subagent');
}

function castMatcher<T extends CastRule>(rules: T[] = []) {
  const compiled = rules.map(rule => ({
    rule, matches: nameRouter(Object.fromEntries([rule.match].flat().map(glob => [glob.toLowerCase(), 'match']))),
  }));
  return (name?: string | null) => name ? compiled.find(entry => entry.matches(name.toLowerCase()))?.rule : undefined;
}

export function hash(text: string) {
  let value = 2166136261;
  for (const char of text) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return value >>> 0;
}

export type WardrobeRole = Pick<TeamMember, 'id' | 'label' | 'badge' | 'color' | 'character' | 'suit' | 'recolor'>;

interface Cast {
  member: TeamMember;
  parent?: string;
}

export function memberRouter(manifest: TeamConfig, roster?: TeamRoster, config?: OfficeConfig) {
  const studio = Boolean(config?.roster);
  roster = config?.roster ?? roster;
  const configured = (manifest.team?.members ?? []).map(member => ({ ...member }));
  const leader = configured.find((member) => member.id === 'leader') ?? { ...defaultLeader };
  const spares: TeamMember[] = (manifest.spare_members ?? []).map(spare => ({
    ...spare, character: spare.id, suit: spare.id + '-suit',
    desk: manifest.office!.navigation.nodes[spare.home],
  }));
  const members = [leader, ...configured.filter(member => member.id !== leader.id), ...spares];
  const patterns = nameRouter(Object.fromEntries(members.flatMap((member) =>
    (member.tool_name_patterns ?? []).map((pattern) => [pattern, member.id]))));
  const ids = new Map(members.map((member) => [member.id, member]));
  // Physical desks and actor IDs belong to the agent. Only the costume and
  // presentation fields come from its selected role, which other agents may share.
  const roles = new Map<string, WardrobeRole>(members.map(member => [member.id, { ...member }]));
  const genericBase = { ...(ids.get('generic') ?? leader) };
  for (const [id, spec] of Object.entries(manifest.characters ?? {})) {
    if (!spec.label || roles.has(id) || id === 'default' || id.endsWith('-suit')) continue;
    const suit = id + '-suit';
    if (!manifest.characters?.[suit]) continue;
    roles.set(id, { id, character: id, suit, label: spec.label, badge: spec.label, color: spec.color ?? genericBase.color });
  }
  const stations = manifest.stations ?? [];
  const byId = new Map(stations.map(station => [station.id, station]));
  const explicitNames = nameRouter(Object.fromEntries(stations.flatMap(station =>
    station.tool_name_patterns.map(pattern => [pattern, station.id]))));
  const overrides = nameRouter(manifest.tool_routing ?? {});
  const legacy = nameRouter(manifest.legacy_tool_routing ?? {});
  const serverRule = castMatcher(manifest.mcp_servers);
  const agentRule = castMatcher(manifest.subagents);
  const reserved = new Set(manifest.mcp_servers?.map(rule => rule.member));
  const pool = spares.filter(member => member.id !== 'generic' && !reserved.has(member.id));
  const cards = new Map<string, RosterAgent>();
  const permanent = new Set(configured.map(member => member.id));
  permanent.add('leader');
  const keyForName = (name: string) => agentChoiceKey(name, roster?.default_agent, permanent);
  const agentMembers = new Map<string, TeamMember>();
  function assign(agent: RosterAgent, member: TeamMember) {
    cards.set(member.id, agent);
    agentMembers.set(keyForName(agent.name), member);
  }
  const agents = roster?.agents ?? [];
  const primary = agents.find(agent => agent.name === roster?.default_agent);
  if (primary) assign(primary, leader);
  // Permanents retain their actor IDs for routing. Extra studio agents have
  // independent actors; legacy spares still represent visiting delegates.
  const seats = studio ? configured : pool;
  // Claim named manifest matches before allocating unclaimed spares to new agents.
  for (const agent of agents) {
    const preferred = ids.get(agentRule(agent.name)?.member ?? '');
    if (!studio && agent !== primary && preferred && !cards.has(preferred.id)) assign(agent, preferred);
  }
  for (const agent of agents) {
    if (agentMembers.has(keyForName(agent.name))) continue;
    let member = seats.find(candidate => !cards.has(candidate.id));
    if (!member) {
      const spare = ids.get('generic') ?? (studio ? leader : spares[0]);
      if (!spare) continue;
      member = { ...spare, id: 'agent/' + agent.name, label: agent.name };
      members.push(member);
      ids.set(member.id, member);
    }
    assign(agent, member);
  }
  // Assign physical seats separately from roles, event routing and the leader
  // identity so even the leader can move to a user-placed desk.
  const desks = [
    ...configured.map(m => ({ id: 'desk-' + m.id, position: m.desk, spot: 'home-' + m.id, owner: m.desk_owner })),
    ...(manifest.office?.layout?.furniture ?? [])
      .filter(f => f.prop.type === 'desk' || f.prop.type === 'workstation')
      .map(f => ({ id: f.id, position: f.position, spot: itemSpotId(f.id), owner: f.desk_owner })),
  ];
  const occupants = new Map<string, TeamMember>();
  for (const member of members) {
    const card = cards.get(member.id);
    if (card) occupants.set(card.name, member);
    else if (!studio && permanent.has(member.id)) occupants.set(member.id, member);
  }
  const deskOccupants = new Map<string, string>();
  function seat(name: string, member: TeamMember, desk: typeof desks[number]) {
    deskOccupants.set(desk.id, name);
    member.deskId = desk.id;
    member.desk = desk.position;
    member.home = desk.spot === 'home-' + member.id ? undefined : desk.spot;
  }
  for (const desk of desks) {
    const member = desk.owner && occupants.get(desk.owner);
    if (desk.owner && member) seat(desk.owner, member, desk);
  }
  const regulars = [...occupants].filter(([, member]) => studio || permanent.has(member.id));
  // A manual assignment displaces only the actor whose seat was claimed.
  // Keep every available default before handing out the other free seats.
  for (const [name, member] of regulars) {
    if (member.deskId) continue;
    const own = desks.find(d => !d.owner && d.id === 'desk-' + member.id);
    if (own) seat(name, member, own);
  }
  const free = desks.filter(d => !deskOccupants.has(d.id));
  // When someone leaves, keep their explicitly assigned desk vacant until
  // another member needs it. An obsolete owner never reserves capacity.
  free.sort((a, b) => Number(!!a.owner) - Number(!!b.owner));
  for (const [name, member] of regulars) {
    if (member.deskId) continue;
    const desk = free.shift();
    if (desk) seat(name, member, desk);
  }
  const choices = new Map(Object.entries(config?.choices ?? {}));
  const owners = new Map<string, TeamMember>();
  const claimed = new Set(cards.keys());
  for (const member of configured) {
    if (!agentMembers.has(member.id) && choices.has(member.id)) agentMembers.set(member.id, member);
  }
  function memberForAgent(key: string, discovered = false) {
    if (studio) return agentMembers.get(key) ?? leader;
    const assigned = agentMembers.get(key) ?? configured.find(member => member.id === key);
    if (assigned) return assigned;
    if (key === 'leader') return leader;
    const name = key.replace(/^agent:/, '');
    const preferred = ids.get(agentRule(name)?.member ?? '');
    let member = preferred && !claimed.has(preferred.id) ? preferred :
      discovered ? undefined : pool.find(slot => !claimed.has(slot.id));
    if (!member) {
      const spare = genericBase;
      member = { ...spare, id: 'agent/' + key, label: name, home: spare.home ?? 'home-' + spare.id };
      members.push(member);
      ids.set(member.id, member);
    }
    claimed.add(member.id);
    agentMembers.set(key, member);
    return member;
  }
  for (const [name, choice] of choices) {
    if (studio && !agentMembers.has(name)) continue;
    const member = memberForAgent(name);
    const role = roles.get(choice.role);
    if (role) {
      const { label, badge, color, character, suit, recolor } = role;
      Object.assign(member, { label, badge, color, character, suit, recolor });
    }
    if (choice.suit) member.suit = choice.suit;
    if (choice.avatar) member.avatar = choice.avatar;
    if (choice.gowning) member.gowning = choice.gowning;
    if (choice.recolor) member.recolor = choice.recolor;
    if (choice.name) {
      member.displayName = choice.name;
      member.label = choice.name;
    }
    for (const activity of choice.activities) owners.set(activity, member);
  }
  const catalog = new Map(config?.catalog.map(activity => [activity.id, activity]));
  const places = activityPlaces(manifest);
  const prepared = new Map(Array.from(catalog, ([id, activity]) => [id, {
    activity, matches: places.filter(place => place.clean === activity.requires_cleanroom &&
      activity.places?.some(key => place.selectors.has(key))),
  }]));
  const rules = (config?.mapping ?? []).map(rule => ({ rule, matches: compileRule(rule.match) }));
  function activityFor(event: StepEvent) {
    if (!config || !event.tool_name || !isToolCall(event)) return;
    const key = toolKey(event.mcp_server, event.tool_name);
    const description = config.tool_descriptions?.[key] ?? '';
    const rule = rules.find(r => r.matches(key, description))?.rule;
    // Delegation and handoff have their own timeline unless explicitly mapped.
    if (!rule && (!catalog.get('other')?.places || isDelegation(event) || event.tool_kind === 'handoff')) return;
    const entry = prepared.get(rule?.activity ?? 'other');
    if (!entry) return;
    const {activity, matches} = entry;
    const selected = choosePlace(matches, hash(event.run_id + '/' + event.step_id));
    const base = selected?.station ?? byId.get(activity.station);
    if (!base) return;
    const station = selected?.clean ? {...base, fab_pool: matches.map(place => place.station.id)} : base;
    const working = activity.motion ?? placeMotion(station.prop.type);
    return { ...activity, station, label: rule?.label ?? activity.label,
      chat_verb: rule?.label ?? activity.chat_verb ?? activity.label,
      motions: { ...activity.motions, ...(working && {working}), ...rule?.motions },
      owner: owners.get(activity.id) };
  }
  const runs = new Map<string, Map<string, Cast>>();
  const observedRoles = new Map<string, string>();
  function serverFor(event: StepEvent): ServerRule | undefined {
    return event.agent_id === 'opencode' ? serverRule(event.mcp_server) : undefined;
  }
  function serverMember(event: StepEvent) {
    const rule = serverFor(event);
    const member = rule && ids.get(rule.member);
    return member && rule?.tint ? { ...member, color: rule.tint } : member;
  }
  // The collector retains each step's first global index and its latest status.
  // This restores discovery order even when several LOTs were open together.
  function indexRuns(runSteps: Iterable<Iterable<StepEvent>>) {
    runs.clear();
    observedRoles.clear();
    const events = new Map<string, Map<string, StepEvent>>();
    const ordered: StepEvent[] = [];
    for (const steps of runSteps) {
      for (const step of steps) {
        if (step.agent_id !== 'opencode') continue;
        let run = events.get(step.run_id);
        if (!run) events.set(step.run_id, run = new Map());
        run.set(step.step_id, step);
        ordered.push(step);
      }
    }
    // Older snapshots retain run and step insertion order only.
    ordered.sort((a, b) => (a.first_index ?? -1) - (b.first_index ?? -1));
    const servers = new Map<string, TeamMember>();
    const serverSlots = new Set<string>();
    const delegates = new Map<string, Map<string, number>>();
    for (const step of ordered) {
      let cast = runs.get(step.run_id);
      if (!cast) runs.set(step.run_id, cast = new Map());
      const ancestors = events.get(step.run_id)!;
      const visited = new Set([step.step_id]);
      let parent = step.parent_step_id;
      while (parent && !visited.has(parent)) {
        visited.add(parent);
        const ancestor = ancestors.get(parent);
        if (!ancestor) { parent = null; break; }
        if (isDelegation(ancestor)) break;
        parent = ancestor.parent_step_id;
      }
      const delegation = isDelegation(step);
      if (parent && ancestors.has(parent) && isDelegation(ancestors.get(parent)!)) {
        // Resolve child rows in a second pass. Old snapshots can lack opening indexes.
        cast.set(step.step_id, { member: leader, parent });
      }
      if (!delegation && (cast.has(step.step_id) || !step.mcp_server || activityFor(step))) continue;
      const server = step.mcp_server;
      let member = delegation ? agentMembers.get(keyForName(step.subagent_type ?? '')) :
        server ? serverMember(step) ?? servers.get(server) : undefined;
      if (studio && (!member || !cards.has(member.id))) member = leader;
      if (!member) {
        const key = delegation ? 'task/' + step.step_id : 'server/' + server;
        const value = hash(key);
        let busy = delegates.get(step.run_id);
        if (!busy) delegates.set(step.run_id, busy = new Map());
        const free = (m: TeamMember) => !claimed.has(m.id) && !serverSlots.has(m.id) && (busy.get(m.id) ?? -1) < (step.first_seq ?? 0);
        const preferred = delegation && ids.get(agentRule(step.subagent_type)?.member ?? '');
        if (preferred && free(preferred)) member = preferred;
        for (let i = 0; !member && i < pool.length; i++) {
          const candidate = pool[(value % pool.length + i) % pool.length];
          if (free(candidate)) member = candidate;
        }
        if (!member) {
          const fallback = ids.get('generic') ?? leader;
          const rgb = [0, 8, 16].map(shift => (64 + ((value >>> shift) & 127)).toString(16)).join('');
          member = { ...fallback, color: '#' + rgb, recolor: { primary: '#' + rgb } };
        }
        if (delegation) {
          const done = ['succeeded', 'failed', 'cancelled'].includes(step.status);
          busy.set(member.id, done ? step.seq : Infinity);
        } else if (server) {
          servers.set(server, member);
          serverSlots.add(member.id);
        }
      }
      cast.set(step.step_id, { member, parent: cast.get(step.step_id)?.parent });
      if (delegation && step.subagent_type) observedRoles.set(keyForName(step.subagent_type), member.character ?? member.id);
    }
    for (const step of ordered) {
      const cast = runs.get(step.run_id)!;
      const entry = cast.get(step.step_id);
      if (entry?.parent && !isDelegation(step)) entry.member = cast.get(entry.parent)?.member ?? leader;
    }
  }
  function stationFor(event: StepEvent, allowFallback = true): Station | undefined {
    if (!isToolCall(event)) return;
    const activity = activityFor(event);
    if (activity) return activity.station;
    if (isDelegation(event) || event.tool_kind === 'handoff' || event.tool_name === 'handoff_to_engineer') return;
    const server = serverFor(event);
    if (server) return byId.get(server.station);
    const name = event.tool_name;
    const explicit = name ? byId.get(explicitNames(name) ?? overrides(name) ?? '') : undefined;
    const byKind = stations.find(station => event.tool_kind && station.tool_kinds.includes(event.tool_kind));
    const byLegacyName = name ? byId.get(legacy(name) ?? '') : undefined;
    return explicit ?? byKind ?? byLegacyName ??
      (allowFallback ? byId.get(manifest.default_station ?? '') : undefined);
  }
  function delegator(event: StepEvent) {
    const cast = runs.get(event.run_id);
    const parent = cast?.get(event.step_id)?.parent;
    if (parent) return cast?.get(parent)?.member ?? leader;
    return activityFor(event) ? memberForAgent(event.agent_id === 'opencode' ? 'leader' : keyForName(event.agent_id), true) : leader;
  }
  return {
    isRegular: (member: TeamMember) => cards.has(member.id) || (!studio && permanent.has(member.id)),
    hasStudioRoster: studio,
    leader, members, roles, cards, deskOccupants, stationFor, serverFor, indexRuns, activityFor, delegator,
    memberById(id: string) { return ids.get(id); },
    roleForAgent(key: string) {
      return choices.get(key)?.role ?? agentMembers.get(key)?.character ??
        observedRoles.get(key) ?? configured.find(member => member.id === key)?.character ?? agentRule(key.replace(/^agent:/, ''))?.member ?? 'generic';
    },
    parentTask(event: StepEvent) { return runs.get(event.run_id)?.get(event.step_id)?.parent; },
    resolve(event: StepEvent): TeamMember {
      const cast = runs.get(event.run_id);
      if (event.step_type === 'speech') return cast?.get(event.parent_step_id ?? '')?.member ?? leader;
      const activity = activityFor(event);
      if (activity) return activity.owner ?? delegator(event);
      const assigned = cast?.get(event.step_id)?.member ?? serverMember(event);
      if (studio) return assigned && cards.has(assigned.id) ? assigned : leader;
      if (assigned) return assigned;
      const station = stationFor(event);
      if (station) return ids.get(station.member) ?? leader;
      const byKind = members.find((member) => event.tool_kind && member.tool_kinds?.includes(event.tool_kind));
      if (event.tool_kind === 'sql') return byKind ?? leader;
      return (event.tool_name ? ids.get(patterns(event.tool_name) ?? '') : undefined) ?? byKind ?? leader;
    },
  };
}

export interface Assignment {
  id: string;
  member: TeamMember;
  title: string;
  zone: string;
  station?: Station;
  motions?: ServerRule['motions'];
  /** The caller of a configured activity, including work it performs directly. */
  caller?: TeamMember;
  workSpot?: string;
  parentTask?: string;
  delegator?: TeamMember;
  status: 'waiting' | 'progress' | 'done' | 'failed' | 'cancelled';
  event: StepEvent;
  result: StepEvent;
}

export function requiresCleanroom(task: Assignment) {
  return task.station?.requires_cleanroom ?? task.zone === 'terminal';
}

export const isFinished = (task: Assignment) => task.status === 'done' || task.status === 'failed' || task.status === 'cancelled';

export const ASSIGN_MS = 1100;
const COMPRESSED_ASSIGN_MS = 240;

export interface AssignmentFrame {
  task: Assignment;
  phase: 'dispatch' | 'work' | 'report';
  elapsed: number;
  compressed: boolean;
  queued: number;
}

interface Cue {
  task: Assignment;
  start?: number;
  report?: number;
  arrivedToReport?: number;
  compressed: boolean;
}

export class AssignmentQueue {
  private queues = new Map<string, Cue[]>();
  private seen = new Map<string, Cue>();

  sync(tasks: Assignment[], now: number, restore: boolean, newTaskId?: string) {
    if (restore) {
      this.queues.clear();
      this.seen.clear();
    }
    for (const task of tasks) {
      const cue = this.seen.get(task.id);
      if (cue?.task.member.id === task.member.id && !(isFinished(cue.task) && !isFinished(task))) {
        cue.task = task;
        continue;
      }
      if (cue) {
        const previous = this.queues.get(cue.task.member.id);
        if (previous) this.queues.set(cue.task.member.id, previous.filter((item) => item !== cue));
      }
      const restored = restore && task.id !== newTaskId && !isFinished(task);
      const queue = this.queues.get(task.member.id) ?? [];
      const next = { task, compressed: restored, start: queue.length ? undefined : restored ? now - 1850 : now };
      this.seen.set(task.id, next);
      if (restore && isFinished(task)) continue;
      queue.push(next);
      if (queue.length >= 3) {
        for (const pending of queue) pending.compressed = true;
      }
      this.queues.set(task.member.id, queue);
    }
  }

  keepCurrent() {
    for (const queue of this.queues.values()) queue.splice(1);
  }

  frames(now: number, reduced: boolean, performed = (_task: Assignment) => true,
    atDelegator = (_task: Assignment) => true): AssignmentFrame[] {
    const frames: AssignmentFrame[] = [];
    for (const queue of this.queues.values()) {
      while (queue.length) {
        let cue = queue[0];
        if (isDelegation(cue.task.event) && now - (cue.start ?? now) >= (cue.compressed ? COMPRESSED_ASSIGN_MS : ASSIGN_MS)) {
          const child = queue.findIndex(next => next.task.parentTask === cue.task.id);
          if (child > 0) {
            [cue] = queue.splice(child, 1);
            queue.unshift(cue);
            cue.start ??= now - ASSIGN_MS;
          }
        }
        cue.start ??= now;
        const elapsed = now - cue.start;
        const queued = queue.length - 1;
        const compressed = cue.compressed;
        const finished = isFinished(cue.task);
        if (finished && (reduced || performed(cue.task) && elapsed >= (compressed ? 380 : 1850))) cue.report ??= now;
        // An earlier open call can share a member with later calls. Keep the
        // pending cards in the board and render the next cue once this one ends.
        if (cue.report != null && (cue.task.caller || !cue.task.delegator || atDelegator(cue.task))) cue.arrivedToReport ??= now;
        if (cue.arrivedToReport != null && now - cue.arrivedToReport >= (compressed ? 400 : 1750)) {
          queue.shift();
          continue;
        }
        const phase = cue.report != null ? 'report' :
          elapsed < (compressed ? COMPRESSED_ASSIGN_MS : reduced ? 600 : ASSIGN_MS) ? 'dispatch' : 'work';
        frames.push({ task: cue.task, phase, elapsed: phase === 'report' ? now - cue.report! : elapsed,
          compressed, queued });
        break;
      }
    }
    return frames;
  }
}
