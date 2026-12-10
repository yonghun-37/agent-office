import type { Position } from '../types';

export const instrumentTypes = ['histogram', 'correlation', 'timeseries', 'anomaly', 'validation', 'sampler', 'visualization'] as const;
export type InstrumentType = typeof instrumentTypes[number];
export function isInstrumentType(type: string): type is InstrumentType {
  return (instrumentTypes as readonly string[]).includes(type);
}

export type PkgEquipmentType = 'pkg-back-grinder' | 'pkg-wafer-mounter' | 'pkg-dicing-saw' |
  'pkg-die-bonder' | 'pkg-wire-bonder' | 'pkg-reflow-oven' | 'pkg-mold-press' |
  'pkg-laser-marker' | 'pkg-trim-form' | 'pkg-ball-attach' | 'pkg-xray-aoi' | 'pkg-final-test-handler';

export type PropType = InstrumentType | PkgEquipmentType | 'workstation' | 'sofa' | 'tea' | 'coffeeTable' | 'meetingTable' | 'screen' |
  'plant' | 'reception' | 'kiosk' | 'catalogShelf' | 'libraryShelf' | 'evidenceBoard' |
  'structureTable' | 'wallMonitor' | 'desk' | 'glb' | 'stocker' | 'queryTool' | 'oht' | 'existing';

export function hasStationSeat(type: PropType | undefined) {
  return type === 'queryTool' || type === 'kiosk' || type === 'catalogShelf' || type === 'libraryShelf' || type === 'desk';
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
