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
function reltestTool(label: string, tag: 'tag:test' | 'tag:reliability', oht: boolean) {
  return { label, tag, oht, motions: ['operate_panel', 'inspect_crouch', 'clipboard_check'] } as const;
}

export const reltestEquipment = {
  'rt-memory-ate': reltestTool('메모리 테스터', 'tag:test', false),
  'rt-tray-handler': reltestTool('테스트 핸들러', 'tag:test', true),
  'rt-turret-handler': reltestTool('터릿 핸들러', 'tag:test', true),
  'rt-slt-rack': reltestTool('SLT 랙', 'tag:test', true),
  'rt-bib-loader': reltestTool('번인 보드 로더', 'tag:test', true),
  'rt-wafer-prober': reltestTool('300 mm 웨이퍼 프로버', 'tag:test', true),
  'rt-laser-repair': reltestTool('레이저 퓨즈 트리머', 'tag:test', true),
  'rt-tape-reel': reltestTool('외관 검사·테이프 릴', 'tag:test', true),
  'rt-burn-in-oven': reltestTool('번인 오븐', 'tag:reliability', true),
  'rt-htol-rack': reltestTool('HTOL 랙', 'tag:reliability', true),
  'rt-thermal-shock': reltestTool('온도 사이클 챔버', 'tag:reliability', true),
  'rt-hast-vessel': reltestTool('HAST 챔버', 'tag:reliability', true),
  'rt-thb-chamber': reltestTool('THB 챔버', 'tag:reliability', true),
  'rt-esd-tester': reltestTool('ESD 시험기', 'tag:reliability', false),
  'rt-vibration-shaker': reltestTool('진동 시험기', 'tag:reliability', false),
  'rt-fa-bench': reltestTool('불량 분석 벤치', 'tag:reliability', false),
  'rt-curve-tracer': reltestTool('커브 트레이서', 'tag:reliability', false),
} as const;
export type ReltestEquipmentType = keyof typeof reltestEquipment;
export type ProcessEquipmentType = PkgEquipmentType | HbmEquipmentType | ReltestEquipmentType;

export function isReltestEquipment(type: string): type is ReltestEquipmentType {
  return Object.hasOwn(reltestEquipment, type);
}

export function isHbmEquipment(type: string): type is HbmEquipmentType {
  return Object.hasOwn(hbmEquipment, type);
}

export function equipmentTag(type: string) {
  if (isReltestEquipment(type)) return reltestEquipment[type].tag;
  if (isHbmEquipment(type)) return hbmEquipment[type].tag;
  if (type.startsWith('pkg-') && Object.hasOwn(fabPropCatalog, type)) return 'tag:pkg';
}

export function equipmentAsset(type: ProcessEquipmentType) {
  if (isReltestEquipment(type)) return '/assets/reltest/' + type.slice(3) + '.glb';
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

type PkgLoadPort = { anchor: Position; side: 'front' | 'left'; halfWidth: number; halfDepth: number };

// Cabinet dimensions and cassette seating surface from tools/assets/pkg-equipment.py.
// Its modelling unit is 1.62 scene metres. +Z is the operator-facing side.
const pkgUnit = 1.62;
function cassetteNest(width: number, depth: number): PkgLoadPort {
  return {
    anchor: [-Math.max(2.60, width + .16) * .20 * pkgUnit, .792 * pkgUnit, ((depth + .71) / 2 + .012) * pkgUnit],
    side: 'front',
    halfWidth: Math.max(2.60, width + .16) / 2 * pkgUnit + .06,
    halfDepth: 2.17, // Padded cabinet envelope including the projecting cassette nest.
  };
}

export const fabPropCatalog = {
  stocker: { oht: 'stocker' },
  queryTool: { oht: false },
  histogram: { oht: false },
  correlation: { oht: false },
  timeseries: { oht: false },
  anomaly: { oht: false },
  validation: { oht: false },
  sampler: { oht: false },
  visualization: { oht: false },
  'pkg-back-grinder': { oht: cassetteNest(2.15, 1.48) },
  'pkg-wafer-mounter': { oht: cassetteNest(2.22, 1.45) },
  'pkg-dicing-saw': { oht: cassetteNest(2.25, 1.46) },
  'pkg-die-bonder': { oht: cassetteNest(2.50, 1.45) },
  'pkg-wire-bonder': { oht: cassetteNest(2.05, 1.45) },
  'pkg-mold-press': { oht: cassetteNest(2.15, 1.48) },
  'pkg-laser-marker': { oht: cassetteNest(2.18, 1.42) },
  'pkg-trim-form': { oht: cassetteNest(1.92, 1.44) },
  'pkg-ball-attach': { oht: cassetteNest(2.30, 1.48) },
  'pkg-reflow-oven': { oht: { anchor: [-1.17 * pkgUnit, .904 * pkgUnit, .14 * pkgUnit], side: 'left', halfWidth: 2.42, halfDepth: 2.17 } },
  'pkg-xray-aoi': { oht: false },
  'pkg-final-test-handler': { oht: cassetteNest(2.55, 1.46) },
} satisfies Record<InstrumentType | PkgEquipmentType | 'stocker' | 'queryTool', { oht: PkgLoadPort | 'stocker' | false }>;

// HBM and reliability/test cabinets share their dimensions and loading deck.
const sharedNest = cassetteNest(2.44, 1.47);
export function equipmentLoadPort(type: ProcessEquipmentType) {
  if (isReltestEquipment(type)) return reltestEquipment[type].oht && sharedNest;
  if (isHbmEquipment(type)) return hbmEquipment[type].oht && sharedNest;
  return fabPropCatalog[type].oht;
}
