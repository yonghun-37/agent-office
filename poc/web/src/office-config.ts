import type { RosterAgent, ServerRule, TeamMember, TeamRoster } from './types';

import { validateDisplay, validTitles, type Titles, type DisplaySettings } from './display-settings.ts';

type Motions = NonNullable<ServerRule['motions']>;

export interface Activity {
  id: string;
  label: string;
  station: string;
  chat_verb?: string;
  places?: string[];
  motion?: string;
  owner?: string;
  zone?: string;
  requires_cleanroom: boolean;
  motions: Motions;
}

export interface ActivityRule {
  match: string;
  activity: string;
  label?: string;
  motions?: Partial<Motions>;
}

export interface AgentChoice {
  avatar?: TeamMember['avatar'];
  recolor?: TeamMember['recolor'];
  suit?: string;
  role: string;
  activities: string[];
  name?: string;
}

export interface OfficeConfig {
  display?: DisplaySettings;
  titles?: Titles;
  roster?: TeamRoster;
  catalog: Activity[];
  choices: Record<string, AgentChoice>;
  mapping: ActivityRule[];
  unmapped: { server: string | null; tool: string }[];
  editable: boolean;
  tool_descriptions?: Record<string, string>;
}

// Config keys for the permanent office team also serve as default activity owners.
// Escape a real agent's name only when it would use the same key.
export function agentChoiceKey(name: string, primary: string | null | undefined, officeIds: ReadonlySet<string>) {
  if (name === primary) return 'leader';
  return officeIds.has(name) || name.startsWith('agent:') ? 'agent:' + name : name;
}

export function teamCardNames(cards: ReadonlyMap<string, RosterAgent>, members: readonly TeamMember[]) {
  const names = new Map<string, string>();
  for (const member of members) {
    const agent = cards.get(member.id);
    if (agent) names.set(agent.name, member.displayName ?? agent.name);
  }
  return names;
}

export function agentOptionLabels(options: { label: string; id: string }[]) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { label } of options) {
    if (seen.has(label)) duplicates.add(label);
    seen.add(label);
  }
  return options.map(({ label, id }) => duplicates.has(label) ? label + ' (' + id + ')' : label);
}

export async function loadOfficeConfig(): Promise<OfficeConfig | undefined> {
  const response = await fetch('/office/config', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
  // Standalone Vite and older collectors can serve the scene without this endpoint.
  if (response.status === 404 || !response.headers.get('content-type')?.includes('application/json')) return;
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : '팀 구성 설정을 읽을 수 없습니다.');
  if (body.display !== undefined && !validateDisplay(body.display)) throw Error('현장 표시 설정을 확인하세요.');
  if (body.titles !== undefined && !validTitles(body.titles)) throw Error('현장 표시 이름을 확인하세요.');
  return body;
}
