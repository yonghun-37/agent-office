export type StepType = 'turn' | 'thinking' | 'retrieval' | 'tool' | 'answer' | 'verify' |
  'user_input' | 'handoff' | 'report';
export type Status = 'started' | 'running' | 'waiting' | 'succeeded' | 'failed' | 'cancelled';
export type Role = 'analyst' | 'engineer';
export type Position = [number, number, number];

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

export interface MotionSpec {
  node?: string | string[];
  type: 'rotate' | 'slide' | 'step' | 'sweep';
  axis?: 'x' | 'y' | 'z' | 'xy';
  amp?: number;
  speed?: number;
  primitive?: { position?: [number, number, number]; size?: [number, number, number]; color?: string };
}

export interface StationSpec extends AssetSpec {
  motion?: MotionSpec;
  beaconPosition?: [number, number, number];
}

export interface CharacterSpec extends AssetSpec {
  scale?: number;
  labelHeight?: number;
  tint?: string;
}

export interface Routing {
  tool_routing: Record<string, string>;
  step_routing: Partial<Record<StepType, string>>;
}

export interface Manifest extends Routing {
  zones: Record<string, {
    station: string;
    position: [number, number, number];
    label: string;
    workSpots?: [number, number][];
  }>;
  stations: Record<string, StationSpec>;
  characters: Record<string, CharacterSpec>;
  layout?: {
    workSpots?: [number, number][];
    queueOrigin?: [number, number];
    queueStep?: [number, number];
    beaconPosition?: [number, number, number];
  };
  environment?: (AssetSpec & { position: [number, number, number] })[];
  analysis_room?: {
    position: Position;
    entrance: Position;
    spots: Record<string, Position>;
    character?: CharacterSpec;
  };
  roles?: {
    analyst?: Routing;
    engineer?: { station: 'target_zone' };
  };
  engineers?: Record<string, CharacterSpec & { idleSpot: Position; workSpot: Position }>;
  oht?: { waypoints: [Position, Position, Position] };
  handoff?: {
    vehicleColor: string; travelerColor: string; railColor: string;
    seconds: number; lowerSeconds: number;
  };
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
