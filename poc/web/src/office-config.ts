import type { ServerRule } from './types';

type Motions = NonNullable<ServerRule['motions']>;

export interface Activity {
  id: string;
  label: string;
  station: string;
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
  role: string;
  activities: string[];
}

export interface OfficeConfig {
  catalog: Activity[];
  choices: Record<string, AgentChoice>;
  mapping: ActivityRule[];
  unmapped: { server: string | null; tool: string }[];
  editable: boolean;
}

// Config keys for the permanent office team also serve as default activity owners.
// Escape a real agent's name only when it would use the same key.
export function agentChoiceKey(name: string, primary: string | null | undefined, officeIds: ReadonlySet<string>) {
  if (name === primary) return 'leader';
  return officeIds.has(name) || name.startsWith('agent:') ? 'agent:' + name : name;
}

export async function loadOfficeConfig(): Promise<OfficeConfig | undefined> {
  const response = await fetch('/office/config', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
  // Standalone Vite and older collectors can serve the scene without this endpoint.
  if (response.status === 404 || !response.headers.get('content-type')?.includes('application/json')) return;
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : '팀 구성 설정을 읽을 수 없습니다.');
  return body;
}
