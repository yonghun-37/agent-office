export type StepType = 'turn' | 'thinking' | 'retrieval' | 'tool' | 'answer' | 'verify' |
  'user_input' | 'handoff' | 'report';
export type Status = 'started' | 'running' | 'waiting' | 'succeeded' | 'failed' | 'cancelled';
export type Role = 'analyst' | 'engineer';
export type Position = [number, number, number];
export type ToolKind = 'glossary' | 'catalog' | 'sql' | 'rag' | 'structure' | 'handoff';

export interface Artifact {
  kind: string;
  title: string;
  items?: string[] | null;
  metrics?: Partial<Record<'rows' | 'rows_scanned' | 'ms' | 'score' | 'freshness_hours', number>> | null;
  sql?: string | null;
  error?: string | null;
}

export interface StepEvent {
  schema_version: 1;
  event_id: string;
  session_id: string;
  run_id: string;
  step_id: string;
  parent_step_id: string | null;
  seq: number;
  agent_id: string;
  step_type: StepType;
  status: Status;
  tool_name: string | null;
  tool_call_id: string | null;
  tool_kind?: ToolKind | null;
  artifact?: Artifact | null;
  stage?: number | null;
  label: string | null;
  parent_run_id?: string | null;
  target_zone?: string | null;
  role?: Role | null;
  summary?: string | null;
  occurred_at: string;
}

export interface Snapshot {
  runs: {
    run_id: string; agent_id: string; parallel_tools: boolean; steps: StepEvent[];
    role?: Role; parent_run_id?: string; target_zone?: string; finding?: StepEvent;
  }[];
  recent: StepEvent[];
}

export interface Delta {
  event: StepEvent;
  replay: boolean;
}

export interface AssetSpec {
  asset?: string;
  anim?: Record<string, string>;
  color?: string;
  fallback?: string;
}

export interface CharacterSpec extends AssetSpec {
  scale?: number;
  labelHeight?: number;
  tint?: string;
}

export interface Routing {
  tool_routing: Record<string, string>;
  legacy_tool_routing?: Record<string, string>;
  tool_kind_routing?: Partial<Record<ToolKind, string>>;
  step_routing: Partial<Record<StepType, string>>;
}

export interface TeamMember {
  id: string;
  label: string;
  color: string;
  badge: string;
  desk: Position;
  target_zone?: string;
  tool_kinds?: string[];
  tool_name_patterns?: string[];
}

export interface Manifest extends Routing {
  team?: { members: TeamMember[] };
  office: { label: string; engineering: Place; zones: Record<string, Place> };
  airlock: AssetSpec & { label: string; position: Position };
  cleanroom: {
    label: string;
    stocker: Place & { generic_position: Position; slots: { table: string; position: Position }[] };
    query_tool: Place;
    oht_path: Position[];
  };
  characters: Record<string, CharacterSpec>;
  // Older routing configurations identified valid process IDs with this map.
  zones?: Record<string, unknown>;
  roles?: {
    analyst?: Routing;
    engineer?: { station: 'target_zone' };
  };
}

interface Place {
  label: string;
  position: Position;
}

export interface Lot {
  runId: string;
  agentId: string;
  zone: string;
  status: Status;
  active: boolean;
  complete: boolean;
  role?: Role;
  parentRunId?: string;
  focus?: StepEvent;
}

export interface Handoff {
  id: string;
  runId: string;
  zone: string;
  stage: 'transfer' | 'arrived' | 'closed';
}

export interface AnalysisReport {
  id: string;
  runId: string;
  zone: string;
  title: string;
  summary?: string;
  confirmed: boolean;
  time: number;
}
