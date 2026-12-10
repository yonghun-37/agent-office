import type { Position } from '../types';

export const instrumentTypes = ['histogram', 'correlation', 'timeseries', 'anomaly', 'validation', 'sampler', 'visualization'] as const;
export type InstrumentType = typeof instrumentTypes[number];
export function isInstrumentType(type: string): type is InstrumentType {
  return (instrumentTypes as readonly string[]).includes(type);
}

export type PkgEquipmentType = 'pkg-back-grinder' | 'pkg-wafer-mounter' | 'pkg-dicing-saw' |
  'pkg-die-bonder' | 'pkg-wire-bonder' | 'pkg-reflow-oven' | 'pkg-mold-press' |
  'pkg-laser-marker' | 'pkg-trim-form' | 'pkg-ball-attach' | 'pkg-xray-aoi' | 'pkg-final-test-handler';

export const furnitureModelTypes = [
  'binderBookcase', 'chartBoard', 'waterPurifier', 'officeCopier', 'staffLockers', 'fileCabinet',
  'pinPartition', 'coatRack', 'wallClock', 'tallPalm', 'floorLamp', 'loungeChair', 'serverRack',
  'vendingMachine', 'umbrellaStand', 'recycleBins',
] as const;
export type FurnitureModelType = typeof furnitureModelTypes[number];
export function isFurnitureModel(type: string): type is FurnitureModelType {
  return (furnitureModelTypes as readonly string[]).includes(type);
}

export type PropType = InstrumentType | PkgEquipmentType | FurnitureModelType | 'waferPrint' |
  'workstation' | 'sofa' | 'tea' | 'coffeeTable' | 'meetingTable' | 'screen' |
  'plant' | 'reception' | 'kiosk' | 'catalogShelf' | 'libraryShelf' | 'evidenceBoard' |
  'structureTable' | 'wallMonitor' | 'desk' | 'glb' | 'stocker' | 'queryTool' | 'oht' | 'existing';

export function hasStationSeat(type: PropType | undefined) {
  return type === 'queryTool' || type === 'workstation' || type === 'kiosk' || type === 'catalogShelf' || type === 'libraryShelf' || type === 'desk';
}

export interface PropParams {
  /** Multiplier in local X/Y/Z, or one multiplier for all three axes. */
  scale?: number | Position;
  /** Replace a color from the original palette with another #RRGGBB. */
  colors?: Record<string, string>;
  accent?: string;
  label?: string;
  asset?: string;
}

export interface PropSpec {
  type: PropType;
  params?: PropParams;
}

export function propPalette(params?: PropParams) {
  return new Map(Object.entries(params?.colors ?? {}).map(([from, to]) => [from.toLowerCase(), to]));
}

export function propScale(scale: PropParams['scale'] = 1): Position {
  return typeof scale === 'number' ? [scale, scale, scale] : scale;
}

const leftAccessories = ['wafer', 'succulent', 'pens', 'mug', 'notebook'] as const;
const rightAccessories = ['lamp', 'monitor', 'trays'] as const;

export function deskAccessories(memberId: string) {
  let hash = 0;
  for (const ch of memberId) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
  return {
    left: leftAccessories[hash % leftAccessories.length],
    right: rightAccessories[Math.floor(hash / leftAccessories.length) % rightAccessories.length],
  };
}
