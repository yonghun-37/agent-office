import type { Position } from '../types';

export const instrumentTypes = ['histogram', 'correlation', 'timeseries', 'anomaly', 'validation', 'sampler', 'visualization'] as const;
export type InstrumentType = typeof instrumentTypes[number];
export function isInstrumentType(type: string): type is InstrumentType {
  return (instrumentTypes as readonly string[]).includes(type);
}

export type PropType = InstrumentType | 'workstation' | 'sofa' | 'tea' | 'coffeeTable' | 'meetingTable' | 'screen' |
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

export function propScale(scale: PropParams['scale'] = 1): Position {
  return typeof scale === 'number' ? [scale, scale, scale] : scale;
}
