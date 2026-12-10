import type { AvatarLook } from './avatar';
import type { GowningChoice } from './gowning';
import type { Bounds, OfficeLayout, OfficeNavigation } from './office-layout';
import type { ProcessEquipmentType, PropParams, PropSpec } from './props/catalog';
export type StepType = 'turn' | 'thinking' | 'retrieval' | 'tool' | 'answer' | 'verify' |
  'user_input' | 'handoff' | 'report' | 'speech';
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
  first_seq?: number;
  first_index?: number;
  agent_id: string;
  step_type: StepType;
  status: Status;
  tool_name: string | null;
  tool_call_id: string | null;
  tool_kind?: ToolKind | null;
  mcp_server?: string;
  subagent_type?: string;
  todo_progress?: { total: number; completed: number; titles?: string[] };
  speech?: { kind: 'say' | 'report' | 'answer' | 'thinking'; text: string; streaming?: boolean };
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
  received_at?: string;
}

export interface AssetSpec {
  asset?: string;
  anim?: Record<string, string>;
  color?: string;
  fallback?: string;
}

export interface CharacterSpec extends AssetSpec {
  label?: string;
  animationBank?: string;
  scale?: number;
  labelHeight?: number;
  tint?: string;
}

export interface Routing {
  tool_routing?: Record<string, string>;
  legacy_tool_routing?: Record<string, string>;
  tool_kind_routing?: Partial<Record<ToolKind, string>>;
  step_routing: Partial<Record<StepType, string>>;
}

export interface SpareMember {
  id: string;
  label: string;
  badge: string;
  color: string;
  home: string;
  lounge: string;
}

export interface CastRule { match: string | string[]; member: string }
export interface ServerRule extends CastRule {
  tint?: string;
  id: string;
  station: string;
  motions?: { working: string; success: string; error: string };
}

export interface RosterAgent {
  name: string;
  role: 'leader' | 'subagent';
  model_alias: string;
  model_id: string;
  tools: string[];
  delegates_to: string[];
}

export interface TeamRoster {
  default_agent: string | null;
  agents: RosterAgent[];
}

export interface TeamMember {
  /** Physical layout item occupied by this actor. */
  deskId?: string;
  desk_owner?: string;
  home?: string;
  lounge?: string;
  id: string;
  label: string;
  displayName?: string;
  color: string;
  badge: string;
  desk: Position;
  desk_prop?: PropSpec;
  character?: string;
  suit?: string;
  recolor?: Partial<Record<'primary' | 'secondary' | 'accent', string>>;
  avatar?: AvatarLook;
  gowning?: GowningChoice;
  tool_kinds?: string[];
  tool_name_patterns?: string[];
}

export interface Station {
  id: string;
  label: string;
  tool_kinds: string[];
  tool_name_patterns: string[];
  member: string;
  zone: string;
  prop: PropSpec;
  position?: Position;
  yaw?: number;
  spot: string | Position;
  requires_cleanroom: boolean;
  fab_route?: string[];
  fab_pool?: string[];
  chat_kind?: Exclude<ToolKind, 'handoff'>;
}

export interface FabInstrument {
  id: string;
  label: string;
  position: Position;
  prop: PropSpec;
  spot?: string;
  visitable?: boolean;
  oht_port?: boolean;
  yaw?: number;
}

export interface PkgEquipmentSpec extends FabInstrument {
  linked_instrument: string;
  process_from?: string;
  prop: { type: ProcessEquipmentType; params?: Omit<PropParams, 'asset'> };
}

export interface Manifest extends Routing {
  spare_members?: SpareMember[];
  mcp_servers?: ServerRule[];
  subagents?: CastRule[];
  stations: Station[];
  default_station: string;
  team?: { members: TeamMember[] };
  office: { label: string; bounds?: Bounds; zones: Record<string, Place>; layout: OfficeLayout; navigation: OfficeNavigation };
  airlock: AssetSpec & { label: string; position: Position };
  cleanroom: {
    bounds?: Bounds;
    bay_signs?: { label: string; position: Position }[];
    instruments?: FabInstrument[];
    equipment?: PkgEquipmentSpec[];
    label: string;
    stocker: Place & { prop: PropSpec; generic_position: Position; slots: { table: string; position: Position }[] };
    query_tool: Place;
    operator_path: Position[];
    oht_auto?: boolean;
    oht_path?: Position[];
    oht_prop: PropSpec;
  };
  characters: Record<string, CharacterSpec>;
  roles?: { analyst?: Routing };
}

interface Place {
  yaw?: number;
  label: string;
  position: Position;
  prop?: PropSpec;
}

export interface Lot {
  runId: string;
  agentId: string;
  zone: string;
  status: Status;
  active: boolean;
  complete: boolean;
  role?: Role;
  focus?: StepEvent;
}
