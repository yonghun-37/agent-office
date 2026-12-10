import type { Bounds, Position, Room, Zone, Avatar, Rule, Motions, OfficeDocument } from './types.js';
export interface Prop {
  type: string;
  params?: {
    scale?: Position | number;
    colors?: Record<string, string>;
    accent?: string;
    label?: string;
    asset?: string;
  };
}
export interface Placed {
  id: string;
  prop: Prop;
  label?: string;
  position: Position;
  yaw?: number;
  spot?: string | Position;
  tags?: string[];
  desk_owner?: string;
  process_from?: string;
  linked_instrument?: string;
  oht_port?: boolean;
  visitable?: boolean;
}
interface Station extends Omit<Placed, 'position'> {
  position?: Position;
  zone: string;
  member: string;
  requires_cleanroom: boolean;
  tool_kinds?: string[];
  fab_route?: string[];
  fab_pool?: string[];
  tool_name_patterns: string[];
}
export interface Manifest {
  default_station: string;
  office: {
    label: string;
    bounds?: Bounds;
    zones: Record<string, { label: string; prop?: Prop; position: Position }>;
    layout: {
      rooms: Record<string, Pick<Room, 'bounds' | 'finish' | 'label' | 'scaleTable'>>;
      walls: { id: string; kind: string; bounds: Bounds }[];
      furniture: Placed[];
      chairAsset?: string;
      deskYaw: Record<string, number>;
    };
    navigation: {
      nodes: Record<string, Position>;
      edges: [string, string][];
      facing: Record<string, number>;
      obstacles: { id: string; bounds: Bounds }[];
    };
  };
  airlock: { label: string; asset?: string; position: Position };
  cleanroom: {
    label: string;
    bounds?: Bounds;
    instruments: Placed[];
    equipment: Placed[];
    oht_path?: Position[];
    oht_auto?: boolean;
    query_tool: { position: Position };
    bay_signs?: { label: string; position: Position }[];
    stocker: {
      position: Position;
      prop?: Prop;
      generic_position: Position;
      slots: { table: string; position: Position }[];
    };
  };
  team: {
    members: {
      id: string;
      label: string;
      desk: Position;
      color?: string;
      desk_owner?: string;
      desk_prop?: Prop;
      character?: string;
      suit?: string;
    }[];
  };
  spare_members?: { id: string; label: string; home: string; lounge: string }[];
  stations: Station[];
  tool_routing?: Record<string, string>;
  legacy_tool_routing?: Record<string, string>;
  mcp_servers?: { match: string[] | string; station: string; motions?: Motions }[];
}
export interface Edit {
  label?: string;
  type?: string;
  x?: number;
  z?: number;
  yaw?: number;
  color?: string;
  accent?: string;
  linked_instrument?: string;
  station?: string;
  visitable?: boolean;
  desk_owner?: string;
}
export interface Layout {
  version: 1;
  items: Record<string, Edit | null>;
  sizes?: Partial<Record<Zone, { width: number; depth: number }>>;
  rooms?: Record<string, Manifest['office']['layout']['rooms'][string] | null>;
  signs?: Record<string, string>;
}
export interface Choice {
  name?: string;
  character?: string;
  role?: string;
  suit?: string;
  gowning?: string;
  avatar?: { colors?: Record<string, string>; [key: string]: unknown };
  recolor?: Avatar['recolor'];
  activities?: string[];
}
export interface Team {
  agents: Record<string, Choice | string>;
  default_agent?: string;
}
export interface Config {
  choices?: Record<string, Choice>;
  titles?: Record<string, string>;
  display?: Partial<OfficeDocument['display']['lighting']> & {
    cameraPreset?: OfficeDocument['display']['cameraPreset'];
    shareText?: boolean;
  };
}
export interface Definition {
  id: string;
  label: string;
  zone: Zone;
  chat_verb: string;
  places: string[];
  motion?: string;
  owner?: string;
}
export interface LegacyInput {
  manifest: Manifest;
  layout?: Layout;
  team?: Team;
  activities?: { activities: Definition[] };
  activityMap?: { rules: Rule[] };
  config?: Config;
}
