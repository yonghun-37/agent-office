import type { Position } from '../types';

export const instrumentTypes = ['histogram', 'correlation', 'timeseries', 'anomaly', 'validation', 'sampler', 'visualization'] as const;
export type InstrumentType = typeof instrumentTypes[number];
export function isInstrumentType(type: string): type is InstrumentType {
  return (instrumentTypes as readonly string[]).includes(type);
}

export type PkgEquipmentType = 'pkg-back-grinder' | 'pkg-wafer-mounter' | 'pkg-dicing-saw' |
  'pkg-die-bonder' | 'pkg-wire-bonder' | 'pkg-reflow-oven' | 'pkg-mold-press' |
  'pkg-laser-marker' | 'pkg-trim-form' | 'pkg-ball-attach' | 'pkg-xray-aoi' | 'pkg-final-test-handler';

function hbmTool(label: string, oht: boolean) {
  return { label, oht, tag: 'tag:hbm', motions: ['operate_panel', 'inspect_crouch'] } as const;
}

export const hbmEquipment = {
  'hbm-tsv-etcher': hbmTool('TSV 식각기', true),
  'hbm-tsv-ecp': hbmTool('TSV 도금기', true),
  'hbm-cmp': hbmTool('CMP', true),
  'hbm-temporary-bonder': hbmTool('임시 접합기', true),
  'hbm-backside-reveal': hbmTool('박막화 · TSV 노출기', true),
  'hbm-micro-bump': hbmTool('마이크로범프 리플로우', true),
  'hbm-tc-bonder': hbmTool('TC 본더', true),
  'hbm-hybrid-bonder': hbmTool('하이브리드 본더', true),
  'hbm-mr-muf': hbmTool('MR-MUF 디스펜서', true),
  'hbm-kgd-prober': hbmTool('KGD 테스트', true),
  'hbm-xray-sat': hbmTool('3D X-ray 검사', false),
} as const;
export type HbmEquipmentType = keyof typeof hbmEquipment;
export type ProcessEquipmentType = PkgEquipmentType | HbmEquipmentType;

export function isHbmEquipment(type: string): type is HbmEquipmentType {
  return Object.hasOwn(hbmEquipment, type);
}

export function equipmentAsset(type: ProcessEquipmentType) {
  const separator = type.indexOf('-');
  return '/assets/' + type.slice(0, separator) + '/' + type.slice(separator + 1) + '.glb';
}

export const furnitureModelTypes = [
  'binderBookcase', 'chartBoard', 'waterPurifier', 'officeCopier', 'staffLockers', 'fileCabinet',
  'pinPartition', 'coatRack', 'wallClock', 'tallPalm', 'floorLamp', 'loungeChair', 'serverRack',
  'vendingMachine', 'umbrellaStand', 'recycleBins',
] as const;
export type FurnitureModelType = typeof furnitureModelTypes[number];
export function isFurnitureModel(type: string): type is FurnitureModelType {
  return (furnitureModelTypes as readonly string[]).includes(type);
}

export type PropType = InstrumentType | ProcessEquipmentType | FurnitureModelType | 'waferPrint' |
  'workstation' | 'sofa' | 'tea' | 'coffeeTable' | 'meetingTable' | 'screen' |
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
