import { isInstrumentType } from './equipment.js';
import type { ShortQuerySettings, Item, Activity, MotionCardId, MotionTarget, Office, Rule } from './types.js';
import { compileOfficeRule, exactTarget, motionPattern, type Tool } from './rules.js';

interface MotionCard {
  id: MotionCardId;
  label: string;
  place: string;
  motion: string;
  zone: Activity['zone'];
  selectors: string[];
  keywords: RegExp;
}

export const motionCards: readonly MotionCard[] = [
  {
    id: 'query',
    label: '데이터 조회',
    place: '자기 자리 → 팹 조회 단말 → 담당 라인',
    motion: 'typing',
    zone: 'cleanroom',
    selectors: ['type:queryTool'],
    keywords: /sql|query|clickhouse|조회/,
  },
  {
    id: 'document',
    label: '문서 찾기',
    place: '문서 서가',
    motion: 'read_screen',
    zone: 'office',
    selectors: ['type:libraryShelf'],
    keywords: /\b(?:docs?|documents?|documentation)\b|confluence|wiki|문서|서적/,
  },
  {
    id: 'catalog',
    label: '자료 조사',
    place: '자료 서가',
    motion: 'read_screen',
    zone: 'office',
    selectors: ['type:catalogShelf'],
    keywords: /catalog|metadata|research|자료|카탈로그|목록/,
  },
  {
    id: 'glossary',
    label: '용어 확인',
    place: '용어 키오스크',
    motion: 'mouse_click',
    zone: 'office',
    selectors: ['type:kiosk'],
    keywords: /glossary|dictionary|terminology|용어|사전/,
  },
  {
    id: 'structure',
    label: '구조 분석',
    place: '구조 분석 테이블',
    motion: 'point',
    zone: 'office',
    selectors: ['type:structureTable'],
    keywords: /structure|lineage|구조|계보/,
  },
  {
    id: 'equipment',
    label: '설비 점검',
    place: '파트 생산 라인 설비',
    motion: 'standing:read_screen',
    zone: 'cleanroom',
    selectors: ['tag:pkg', 'tag:hbm', 'tag:test', 'tag:reliability'],
    keywords: /equipment|machine|fab|설비|장비|점검/,
  },
  {
    id: 'metrology',
    label: '계측·분석',
    place: '계측 장비',
    motion: 'take_notes',
    zone: 'cleanroom',
    selectors: ['tag:metrology'],
    keywords: /metrology|measure|spc|histogram|warpage|thickness|distribution|계측|측정|분포/,
  },
  {
    id: 'meeting',
    label: '보고·회의',
    place: '회의실',
    motion: 'present',
    zone: 'office',
    selectors: ['room-type:meeting'],
    keywords: /report|meeting|briefing|보고|회의/,
  },
  {
    id: 'desk',
    label: '자리에서 작업',
    place: '자기 자리',
    motion: 'typing',
    zone: 'office',
    selectors: [],
    keywords: /desk|typing|책상|타이핑/,
  },
];

export const shortQueryDefaults: ShortQuerySettings = { calls: 3, windowSeconds: 30, longSeconds: 20, idleSeconds: 30 };

export function placeMotion(item: Item, variant: number, override?: string) {
  if (override) return override;
  const type = item.type;
  if (/board/i.test(type) || type === 'visualization') return 'write_whiteboard';
  if (type === 'queryTool') return 'typing';
  if (/^(pkg-|hbm-|rt-)/.test(type))
    return ['standing:read_screen', 'inspect_crouch', 'standing:read_screen', 'inspect_crouch',
      'standing:read_screen', 'clipboard_check', 'point_screen_explain'][variant % 7];
  if (type.startsWith('met-') || isInstrumentType(type)) return 'take_notes';
  if (type === 'structureTable') return ['point', 'take_notes'][variant % 2];
  if (type === 'meetingTable') return ['present', 'take_notes'][variant % 2];
  if (/shelf|library|bookcase/i.test(type)) return ['read_screen', 'seated:take_notes'][variant % 2];
  if (type === 'kiosk') return ['mouse_click', 'read_screen'][variant % 2];
  if (['desk', 'workstation'].includes(type)) return ['typing', 'read_screen'][variant % 2];
  return 'think';
}

// Saved R18 cards contain the original working clip. Use the place palette for that
// default while preserving custom working clips in advanced configurations.
export function cardWorkingOverride(activity: Activity) {
  const clip = activity.motions?.working;
  if (clip === 'operate_panel' && ['query', 'equipment', 'metrology'].includes(activity.motionCard ?? '')) return;
  if (activity.motionCard === 'meeting' && clip === 'write_whiteboard') return;
  return clip === motionCards.find(card => card.id === activity.motionCard)?.motion ? undefined : clip;
}

export function suggestMotionCard(tool: Tool): MotionCardId | null {
  for (const field of [tool.tool, tool.description]) {
    const text = field
      .normalize('NFKC')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replaceAll('_', ' ')
      .toLowerCase();
    const matches = motionCards.filter((c) => c.keywords.test(text));
    // A specific domain (e.g. SPC query) takes priority over the generic lookup verb.
    const card = matches.find((c) => c.id !== 'query') ?? matches[0];
    if (card) return card.id;
    if (/search|검색/.test(text)) return 'document';
  }
  return null;
}

export function cardActivity(id: MotionCardId): Activity {
  const card = motionCards.find((c) => c.id === id)!;
  return {
    motionCard: id,
    zone: card.zone,
    label: card.label,
    verb: card.label,
    places: [...card.selectors],
    motions: { working: card.motion },
    ...(id === 'equipment' && { tour: 'balanced' as const }),
  };
}

const legacyCards = new Map<string, MotionCardId>(
  Object.entries({
    terminal: 'query',
    library: 'document',
    catalog: 'catalog',
    glossary: 'glossary',
    structure: 'structure',
    other: 'desk',
    histogram: 'metrology',
    anomaly: 'metrology',
    validation: 'metrology',
  }),
);

export interface MotionMapping {
  source: 'override' | 'server' | 'legacy' | 'unassigned';
  card: MotionCardId | null;
  rule?: Rule;
}

function describe(office: Office, rule?: Rule): MotionMapping {
  if (!rule) return { source: 'unassigned', card: null };
  const target = exactTarget(rule);
  const card = office.activities[rule.activity]?.motionCard;
  if (target && card) return { source: target.tool === undefined ? 'server' : 'override', card, rule };
  return {
    source: 'legacy',
    rule,
    card:
      card ?? legacyCards.get(rule.activity) ?? (rule.activity.startsWith('metrology-') ? 'metrology' : null),
  };
}

export function motionMapping(office: Office, tool: Tool) {
  return describe(
    office,
    office.rules.find((rule) => compileOfficeRule(rule)(tool.server, tool.tool, tool.description)),
  );
}

export function serverMotionMapping(office: Office, server: string) {
  const pattern = motionPattern({ server });
  return describe(
    office,
    office.rules.find((rule) => rule.match === pattern && exactTarget(rule)?.tool === undefined),
  );
}

function cleanUnused(office: Office, id?: string) {
  if (!id || office.rules.some((r) => r.activity === id)) return;
  const activity = office.activities[id];
  if (!activity?.motionCard || !activity.motions?.working || cardWorkingOverride(activity)) return;
  const generated = cardActivity(activity.motionCard);
  generated.motions!.working = activity.motions.working;
  if (JSON.stringify(activity) === JSON.stringify(generated)) delete office.activities[id];
}

/** Only materialize the selected card. Keep legacy rows and custom activities in place behind it. */
export function setMotionCard(office: Office, target: MotionTarget, card: MotionCardId | null) {
  const { server, tool } = target;
  if (server === null && tool === undefined) throw Error('A native mapping requires a tool');
  const existing = office.rules.find((rule) => {
    const saved = exactTarget(rule);
    return saved && saved.server === server && saved.tool === tool;
  });
  const inherited = server !== null && tool !== undefined && serverMotionMapping(office, server);
  if (
    inherited &&
    inherited.source === 'server' &&
    inherited.card === card &&
    !existing?.label &&
    !existing?.motions
  )
    card = null;
  const previous = existing?.activity;
  if (existing) office.rules.splice(office.rules.indexOf(existing), 1);
  if (card) {
    let activity = Object.keys(office.activities).find((id) => office.activities[id].motionCard === card);
    if (!activity) {
      const base = 'motion-' + card;
      activity = base;
      for (let n = 2; Object.hasOwn(office.activities, activity); n++) activity = base + '-' + n;
      office.activities[activity] = cardActivity(card);
    }
    const row: Rule = {
      ...existing,
      match: motionPattern(target),
      target: tool === undefined ? { server } : { server, tool },
      activity,
    };
    if (tool === undefined) {
      const overrides = office.rules.filter((rule) => {
        const saved = exactTarget(rule);
        return saved?.server === server && saved.tool !== undefined;
      });
      const distinct = overrides.filter((rule) => rule.activity !== activity || rule.label || rule.motions);
      const moved = new Set(overrides);
      office.rules = [...distinct, row, ...office.rules.filter((rule) => !moved.has(rule))];
    } else office.rules.unshift(row);
  }
  cleanUnused(office, previous);
}
