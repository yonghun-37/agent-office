import type {
  Activity,
  ActorKey,
  Avatar,
  Item,
  Pose,
  Position,
  Rule,
  Zone,
} from './types.js';
import type { Choice, LegacyInput, Placed } from './legacy-types.js';
import { contains, corners, degrees, envelope, local } from './geometry.js';
import { equipmentTag, isInstrumentType } from './equipment.js';
import { upgradeOfficeShape, type PreviousOffice } from './migrate.js';
import { hasDock } from './oht.js';

const verbs: Record<string, string> = {
  glossary: '용어 확인',
  catalog: '자료 조사',
  library: '문서 검토',
  structure: '구조 분석',
  terminal: '데이터 조회',
  validation: '검증',
  histogram: '분포 분석',
  anomaly: '이상 탐지',
  other: '책상 작업',
};
const dictionary = <T>(): Record<string, T> => Object.create(null);
export function convertLegacyOffice({
  manifest: m,
  layout,
  config,
  activities,
  activityMap,
  team,
}: LegacyInput) {
  if (layout && layout.version !== 1) throw Error('Unsupported legacy layout version');
  const warnings: string[] = [],
    signs = layout?.signs ?? {},
    display = config?.display;
  const office: PreviousOffice = {
    schemaVersion: 2,
    assetSet: 'office-assets-v1',
    world: { rooms: dictionary(), items: dictionary(), walls: dictionary(), bays: dictionary() },
    activities: dictionary(),
    avatars: dictionary(),
    rules: [],
    display: {
      titles: { ...config?.titles },
      cameraPreset: display?.cameraPreset ?? 'front',
      shareText: display?.shareText ?? true,
      lighting: {
        mode: display?.mode ?? 'day',
        sunrise: display?.sunrise ?? 7,
        sunset: display?.sunset ?? 19,
      },
    },
  };
  const { rooms, items, walls, bays } = office.world,
    nav = m.office.navigation;
  const permanent = new Set(m.team.members.map((a) => a.id));
  const roles = new Set([...permanent, ...(m.spare_members ?? []).map((a) => a.id)]);
  function owner(key: string): ActorKey {
    if (key.startsWith('agent/')) return key as ActorKey;
    if (key.startsWith('agent:')) return 'agent/' + key.slice(6);
    if (key.startsWith('cast/')) return key as ActorKey;
    if (key === 'leader' && team?.default_agent) return 'agent/' + team.default_agent;
    if (!permanent.has(key) && Object.hasOwn(team?.agents ?? {}, key)) return 'agent/' + key;
    return roles.has(key) ? 'cast/' + key : 'agent/' + key;
  }
  rooms.office = {
    kind: 'office',
    label: m.office.label,
    bounds: m.office.bounds ?? [-31.65, -13.95, 0, 15.13],
    finish: 'tile',
  };
  rooms.cleanroom = {
    kind: 'cleanroom',
    label: signs.fab ?? m.cleanroom.label,
    bounds: m.cleanroom.bounds ?? [0, -13.95, 20.24, 15.13],
    finish: 'tile',
  };
  for (const [id, r] of Object.entries(m.office.layout.rooms))
    rooms[id] = { ...r, kind: id, parent: 'office' };
  for (const wall of m.office.layout.walls) {
    const room = Object.keys(m.office.layout.rooms).find((id) => wall.id.startsWith(id + '-'));
    const [l, n, r, s] = wall.bounds,
      vertical = r - l < s - n;
    walls[wall.id] = {
      room: room ?? 'office',
      kind: wall.kind,
      thickness: Math.min(r - l, s - n),
      openings: [],
      from: vertical ? [(l + r) / 2, n] : [l, (n + s) / 2],
      to: vertical ? [(l + r) / 2, s] : [r, (n + s) / 2],
    };
  }
  const aliases = new Map<string, string>(),
    stationPlaces = new Map<string, string>(),
    links = new Map<string, string>();
  const obstacles = new Map(nav.obstacles.map((o) => [o.id, o.bounds]));
  function add(id: string, p: Placed, zone: Zone, capabilities: string[], extras: Partial<Item> = {}) {
    const edit = layout?.items?.[id] ?? layout?.items?.[p.id],
      type =
        p.prop.type === 'glb' && p.prop.params?.asset === m.office.layout.chairAsset
          ? 'officeChair'
          : p.prop.type;
    const pose: Pose = [...p.position, degrees(p.yaw ?? 0)],
      rawScale = p.prop.params?.scale;
    const scale: Position =
      typeof rawScale === 'number' ? [rawScale, rawScale, rawScale] : (rawScale ?? [1, 1, 1]);
    const spotName = typeof p.spot === 'string' ? p.spot : 'edit-spot-' + id;
    const spot = Array.isArray(p.spot) ? p.spot : nav.nodes[spotName];
    const bounds = obstacles.get(id),
      tag = equipmentTag(type)?.slice(4);
    const style = {
      ...p.prop.params?.colors,
      ...(p.prop.params?.accent ? { accent: p.prop.params.accent } : {}),
      ...(edit?.color ? { body: edit.color } : {}),
    };
    const item: Item = {
      type,
      label: edit?.label ?? p.prop.params?.label ?? p.label ?? id,
      room: zone,
      pose,
      tags: [
        ...new Set([
          ...(p.tags ?? []),
          ...(tag ? [tag] : []),
          ...(isInstrumentType(type) || type === 'queryTool' ? ['analysis'] : []),
          ...(zone === 'cleanroom' ? ['fab'] : []),
        ]),
      ],
      capabilities,
      workSpots: spot
        ? [
            {
              id: 'operator',
              offset: local(spot, pose, scale),
              yawDeg: degrees(nav.facing[spotName] ?? 0) - pose[3],
              use: 'work',
            },
          ]
        : [],
      oht: hasDock(type) && p.oht_port !== false,
      ...extras,
    };
    if (!scale.every((n) => n === 1)) item.scale = scale;
    if (Object.keys(style).length) item.style = style;
    if (bounds) item.footprint = envelope(corners(bounds).map((q) => local(q, pose, scale)));
    if (p.visitable !== undefined) item.visitable = p.visitable;
    if (p.prop.params?.asset) item.asset = p.prop.params.asset;
    if (zone === 'office')
      item.room =
        Object.keys(rooms).find(
          (id) => rooms[id].parent === 'office' && contains(rooms[id].bounds, item.pose[0], item.pose[2]),
        ) ?? 'office';
    if (edit?.desk_owner !== undefined) {
      delete item.deskOwner;
      if (edit.desk_owner) item.deskOwner = 'agent/' + edit.desk_owner;
    } else if (p.desk_owner) item.deskOwner = 'agent/' + p.desk_owner;
    const link = p.linked_instrument;
    if (link) links.set(id, link);
    if (edit?.station) stationPlaces.set(edit.station, id);
    items[id] = item;
    aliases.set(p.id, id);
    return item;
  }
  for (const p of m.office.layout.furniture)
    add(p.id, p, 'office', /desk|workstation|Chair|meetingTable/i.test(p.prop.type) ? ['seat'] : ['inspect']);
  for (const a of m.team.members) {
    add(
      'desk-' + a.id,
      {
        id: 'desk-' + a.id,
        prop: a.desk_prop ?? { type: 'workstation' },
        label: a.label + ' 책상',
        position: a.desk,
        yaw: m.office.layout.deskYaw[a.id],
        spot: 'home-' + a.id,
        desk_owner: a.desk_owner,
      },
      'office',
      ['seat'],
      { deskOwner: owner(a.id) },
    );
    office.avatars[owner(a.id)] = {
      displayName: a.label,
      preset: a.character ?? a.id,
      legacySuit: a.suit ?? a.id + '-suit',
      gowning: 'random',
    };
  }
  for (const a of m.spare_members ?? [])
    office.avatars['cast/' + a.id] = {
      displayName: a.label,
      preset: a.id,
      legacySuit: a.id + '-suit',
      gowning: 'random',
    };
  for (const s of m.stations)
    if (!s.requires_cleanroom && s.prop.type !== 'existing') {
      add(
        'resource-' + s.id,
        {
          ...s,
          label: signs['station:' + s.id] ?? signs['zone:' + s.zone] ?? s.label,
          position: s.position ?? m.office.zones[s.zone].position,
        },
        'office',
        ['inspect'],
      );
    }
  for (const [id, z] of Object.entries(m.office.zones))
    if (z.prop && !items['resource-' + id])
      add(
        'resource-' + id,
        { ...z, prop: z.prop, id, spot: 'zone-' + id, label: signs['zone:' + id] ?? z.label },
        'office',
        ['inspect'],
      );
  for (const p of m.cleanroom.instruments) {
    const item = add(
      'instrument-' + p.id,
      { ...p, label: signs['station:' + p.id] ?? p.label },
      'cleanroom',
      [p.prop.type === 'queryTool' ? 'query' : 'inspect'],
    );
    if (item?.type === 'stocker') {
      const store = m.cleanroom.stocker,
        pose: Pose = [...p.position, degrees(p.yaw ?? 0)];
      item.slots = [
        ...store.slots.map((s) => ({ tableLabel: s.table, offset: local(s.position, pose) })),
        { offset: local(store.generic_position, pose) },
      ];
    }
  }
  let previous: Placed | undefined;
  for (const p of m.cleanroom.equipment) {
    const item = add(p.id, p, 'cleanroom', ['inspect']);
    if (!item) continue;
    if (p.process_from) item.processFrom = p.process_from;
    else if (
      previous &&
      !p.prop.type.startsWith('rt-') &&
      equipmentTag(p.prop.type) === equipmentTag(previous.prop.type)
    )
      item.processFrom = previous.id;
    previous = p;
  }
  // A manual assignment displaces the previous implicit seat.
  for (const [id, e] of Object.entries(layout?.items ?? {}))
    if (e?.desk_owner)
      for (const [other, item] of Object.entries(items))
        if (
          other !== id &&
          item.deskOwner === (items[id] ?? items[aliases.get(id) ?? ''])?.deskOwner &&
          !layout?.items?.[other]?.desk_owner
        )
          delete item.deskOwner;
  add(
    'airlock',
    {
      id: 'airlock',
      position: m.airlock.position,
      label: signs.airlock ?? m.airlock.label,
      prop: { type: 'airlock', params: { asset: m.airlock.asset } },
    },
    'office',
    ['gown'],
  );
  const table = items['meeting-table'],
    oldTable = m.office.layout.furniture.find((p) => p.id === 'meeting-table');
  if (table && oldTable)
    for (const a of m.team.members) {
      const key = 'meeting-' + a.id,
        p = nav.nodes[key];
      if (p)
        table.workSpots.push({
          id: key,
          offset: local(p, [...oldTable.position, degrees(oldTable.yaw ?? 0)], table.scale),
          yawDeg: degrees(nav.facing[key] ?? 0),
          use: 'report',
        });
    }
  for (const [id, label, i] of [
    ['pkg', 'PKG', -1],
    ['hbm', 'HBM', 0],
    ['reltest', '신뢰성·테스트', 1],
  ] as const) {
    const group = Object.values(items).filter((item) =>
      id === 'reltest' ? item.type.startsWith('rt-') : item.tags.includes(id),
    );
    if (!group.length) continue;
    const sign = m.cleanroom.bay_signs?.[i],
      points = group.map((item) => item.pose.slice(0, 3) as Position);
    const [l, n, r, s] = envelope(points);
    bays[id] = {
      room: 'cleanroom',
      label: signs['bay:' + i] ?? sign?.label ?? label,
      bounds: [l - 1, n - 1, r + 1, s + 1],
      ...(sign ? { signPose: [...sign.position, 0] as Pose } : {}),
    };
    for (const item of group) item.bay = id;
  }
  const selector = (s: string) => aliases.get(s) ?? s;
  for (const s of m.stations) {
    const id = s.id,
      main = stationPlaces.get(id) ?? aliases.get(id);
    const act: Activity = {
      label: signs['station:' + id] ?? verbs[id] ?? s.label ?? id,
      verb: verbs[id] ?? s.label ?? id,
      zone: s.requires_cleanroom ? 'cleanroom' : 'office',
      places:
        s.fab_route?.map(selector) ??
        s.fab_pool?.map(selector) ??
        (s.requires_cleanroom ? ['tag:fab'] : main ? [main] : ['cap:seat']),
    };
    if (main) act.main = main;
    if (id !== 'other') act.owner = owner(s.member);
    if (s.requires_cleanroom) act.tour = s.fab_route ? 'ordered' : 'balanced';
    office.activities[id] = act;
  }
  const claims = new Map<string, ActorKey>();
  function claim(activity: string, who: ActorKey) {
    const prior = claims.get(activity);
    if (prior && prior !== who)
      warnings.push('Conflicting owners for ' + activity + ': ' + prior + ' / ' + who);
    if (office.activities[activity]) office.activities[activity].owner = who;
    else warnings.push('Unknown activity ' + activity);
    claims.set(activity, who);
  }
  for (const d of activities?.activities ?? []) {
    const a: Activity = {
      label: d.label,
      verb: d.chat_verb,
      zone: d.zone,
      places: d.places.map((s) => (s === 'other' ? 'cap:seat' : selector(s))),
    };
    if (d.zone === 'cleanroom') a.tour = 'balanced';
    if (d.motion) a.motions = { working: d.motion };
    office.activities[d.id] = a;
    if (d.owner)
      claim(d.id, Object.hasOwn(team?.agents ?? {}, d.owner) ? 'agent/' + d.owner : owner(d.owner));
  }
  for (const a of Object.values(office.activities))
    if (a.zone === 'cleanroom') {
      const signals = new Map<string, string[]>();
      for (const [id, link] of links) {
        const at = selector(link);
        if (!items[at]) {
          warnings.push('Unknown linked instrument at ' + id);
          continue;
        }
        const list = signals.get(at) ?? [];
        list.push(id);
        signals.set(at, list);
      }
      a.indicators = [...signals].map(([at, targets]) => ({ at, targets }));
    }
  function appearance(who: ActorKey, c: Choice, basePreset?: string) {
    const a: Avatar = office.avatars[who] ?? { preset: basePreset ?? 'generic', gowning: 'random' };
    if (c.name) a.displayName = c.name;
    if (c.character || (c.role && !['leader', 'subagent'].includes(c.role))) a.preset = c.character ?? c.role;
    if (c.suit) a.legacySuit = c.suit;
    if (c.gowning) a.gowning = c.gowning;
    if (c.recolor) a.recolor = Object.fromEntries(Object.entries(c.recolor).filter(([, v]) => v != null));
    if (c.avatar) {
      const { colors, ...parts } = c.avatar;
      a.parts = { facialHair: 'none', ...parts } as Avatar['parts'];
      if (colors) a.colors = { hairAccent: colors.hair, ...colors };
    }
    for (const id of c.activities ?? []) claim(id, who);
    office.avatars[who] = a;
  }
  for (const [key, c] of Object.entries(team?.agents ?? {}))
    if (typeof c !== 'string') appearance('agent/' + key, c);
  for (const [key, c] of Object.entries(config?.choices ?? {}))
    appearance(owner(key), { ...c, character: c.role ?? c.character });
  const rules: Rule[] = [];
  for (const row of activityMap?.rules ?? []) {
    const r: Rule = { match: row.match, activity: row.activity };
    if (row.label) r.label = row.label;
    if (row.motions) r.motions = Object.fromEntries(Object.entries(row.motions).filter(([, v]) => v != null));
    rules.push(r);
  }
  const addRule = (r: Rule) => {
    if (!rules.some((x) => x.match === r.match)) rules.push(r);
  };
  for (const s of m.stations) for (const match of s.tool_name_patterns) addRule({ match, activity: s.id });
  for (const [match, activity] of Object.entries(m.tool_routing ?? {})) addRule({ match, activity });
  for (const server of m.mcp_servers ?? [])
    for (const match of [server.match].flat())
      addRule({
        match: match + ':*',
        activity: server.station,
        ...(server.motions ? { motions: server.motions } : {}),
      });
  for (const [match, activity] of Object.entries(m.legacy_tool_routing ?? {})) addRule({ match, activity });
  office.rules = rules;
  const members = Object.keys(team?.agents ?? {}).map(id => 'agent/' + id);
  return { office: upgradeOfficeShape(office, members), warnings: [...new Set(warnings)] };
}
