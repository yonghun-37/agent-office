import type { Position } from './types';

/** Floor coordinates in metres, ordered west, north, east, south. */
export type Bounds = [number, number, number, number];

export interface OfficeLayout {
  rooms: Record<string, { label: string; bounds: Bounds; finish: 'carpet' | 'wood' | 'tile' }>;
  walls: { id: string; bounds: Bounds; kind: 'glass' | 'window' | 'low' }[];
  furniture: { id: string; kind: 'sofa' | 'tea' | 'coffeeTable' | 'meetingTable' | 'screen' | 'plant' | 'reception'; position: Position; yaw: number }[];
  deskYaw: Record<string, number>;
  chairAsset: string;
}

export interface OfficeNavigation {
  nodes: Record<string, Position>;
  edges: [string, string][];
  obstacles: { id: string; bounds: Bounds }[];
  facing: Record<string, number>;
}
