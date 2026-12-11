export type Position = [number, number, number];
export type Point = [number, number];
export type Bounds = [number, number, number, number];
export type Pose = [number, number, number, number];
export type Motions = Partial<Record<'working' | 'success' | 'error', string>>;
export type Zone = 'cleanroom' | 'office';
export type ActorKey = string;
export interface Room {
  podSeats?: number | 'custom';
  ohtRouting?: 'process';
  label: string;
  kind: string;
  bounds: Bounds;
  parent?: string;
  finish: string;
  scaleTable?: boolean;
  tags?: string[];
}
export type GateSide = 'entry' | 'exit';
export interface Item {
  gateFor?: string;
  gateSide?: GateSide;
  omittedGateSides?: GateSide[];
  label: string;
  type: string;
  room: string;
  pose: Pose;
  tags: string[];
  capabilities: string[];
  workSpots: { id: string; offset: Position; yawDeg: number; use: string }[];
  oht: boolean;
  footprint?: Bounds;
  bay?: string;
  processFrom?: string;
  visitable?: boolean;
  deskOwner?: string;
  style?: Record<string, string>;
  seasonVisibility?: 'always' | 'season';
  asset?: string;
  scale?: Position;
  slots?: { tableLabel?: string; offset: Position }[];
}
export type MotionCardId = 'query' | 'document' | 'catalog' | 'glossary' | 'structure' | 'equipment' | 'metrology' | 'meeting' | 'desk';
export interface MotionTarget { server: string | null; tool?: string }
export interface Activity {
  motionCard?: MotionCardId;
  label: string;
  verb: string;
  zone: 'cleanroom' | 'office';
  places: string[];
  main?: string;
  owner?: string;
  tour?: 'balanced' | 'ordered';
  indicators?: { at: string; targets: string[] }[];
  motions?: Motions;
}
export interface Avatar {
  displayName?: string;
  preset?: string;
  legacySuit?: string;
  gowning?: string;
  parts?: Record<string, string | string[]>;
  colors?: Record<string, string>;
  recolor?: Record<string, string>;
}
export type HousingCutaway = 'working' | 'always' | 'off';
export interface OfficePart {
  id: string;
  name: string;
  color: string;
  description: string;
  memberIds: string[];
  leadAgent?: string;
  lineIds: string[];
  areaId: string;
}
export interface ProductionLine {
  id: string;
  name: string;
  bayIds: string[];
}
export interface RoutingRule {
  id: string;
  kind: 'keyword' | 'regex' | 'line';
  pattern: string;
  partId: string;
}
export type RoutingMode = 'leader' | 'rules-first' | 'rules-only';
export interface ProjectBrand {
  companyName: string;
  accent: string;
  logo?: string;
}
export interface ShortQuerySettings {
  calls: number;
  windowSeconds: number;
  longSeconds: number;
  idleSeconds: number;
}
export interface Office {
  schemaVersion: 4;
  parts: OfficePart[];
  lines: ProductionLine[];
  routing: {
    rules: RoutingRule[];
    defaultPartId: string;
    leaderAgent?: ActorKey;
    mode?: RoutingMode;
    /** Read only while migrating previous office documents. */
    llmFallback?: boolean;
  };
  brand: ProjectBrand;
  assetSet: string;
  world: {
    rooms: Record<string, Room>;
    omittedWindowSlots?: string[];
    walls: Record<
      string,
      {
        room: string;
        from: Point;
        to: Point;
        kind: string;
        auto?: true;
        generatedEnclosure?: true;
        thickness?: number;
        openings: { at: number; width: number; toRoom: string }[];
      }
    >;
    bays: Record<
      string,
      {
        room: string;
        label: string;
        bounds: Bounds;
        tags?: string[];
        signPose?: Pose;
        ohtRouting?: 'process';
      }
    >;
    items: Record<string, Item>;
  };
  activities: Record<string, Activity>;
  rules: { match: string; activity: string; target?: MotionTarget; label?: string; motions?: Motions }[];
  avatars: Record<string, Avatar>;
  display: {
    titles: Record<string, string>;
    lighting: { mode: 'auto' | 'day' | 'sunset' | 'night' | 'dawn'; sunrise: number; sunset: number };
    cameraPreset: string;
    officeTheme?: import('./office-theme.js').OfficeTheme | 'auto';
    themeOutfits?: boolean;
    autoDecor?: boolean;
    mascotDolls?: boolean;
    monitorScreen?: 'random' | 'claude' | 'opencode' | 'codex' | 'windows' | 'off';
    housingCutaway?: HousingCutaway;
    shareText: boolean;
    teamActivity?: boolean;
    shortQueries?: Partial<ShortQuerySettings>;
    bubbles?: 'full' | 'compact' | 'off';
    themeDefault?: string;
    nightFollowsTheme?: boolean;
  };
}
export type OfficeDocument = Office;
export type Rule = Office['rules'][number];
