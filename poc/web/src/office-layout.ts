import type { PkgEquipmentSpec, Position } from './types';
import { equipmentTag, isReltestEquipment, type PropSpec } from './props/catalog.ts';

/** Floor coordinates in metres, ordered west, north, east, south. */
export type Bounds = [number, number, number, number];

export const officeFloor: Bounds = [-31.65, -13.95, 0, 15.13];
export const originalFabFloor: Bounds = [0, -13.95, 20.24, 15.13];

export function* packagingLinks(cells: readonly PkgEquipmentSpec[]) {
  for (let i = 1; i < cells.length; i++) {
    const cell = cells[i];
    const upstream = cell.process_from ? cells.find(other => other.id === cell.process_from) : cells[i - 1];
    if (!upstream) continue;
    // PKG and HBM use manifest order for their production lines. Reliability
    // and test stations perform independent procedures in the same bay.
    if (cell.process_from || (!isReltestEquipment(cell.prop.type) &&
        equipmentTag(cell.prop.type) === equipmentTag(upstream.prop.type))) yield [upstream, cell] as const;
  }
}

export interface OfficeLayout {
  rooms: Record<string, { label: string; bounds: Bounds; finish: 'carpet' | 'wood' | 'tile' }>;
  walls: { id: string; bounds: Bounds; kind: 'glass' | 'window' | 'low' }[];
  furniture: { id: string; desk_owner?: string; prop: PropSpec; position: Position; yaw: number }[];
  deskYaw: Record<string, number>;
  chairAsset: string;
}

export interface OfficeNavigation {
  nodes: Record<string, Position>;
  edges: [string, string][];
  obstacles: { id: string; bounds: Bounds }[];
  facing: Record<string, number>;
}
