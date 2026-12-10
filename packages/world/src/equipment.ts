import type { Item, Position } from './types.js';
export const instrumentTypes = [
  'histogram',
  'correlation',
  'timeseries',
  'anomaly',
  'validation',
  'sampler',
  'visualization',
] as const;
export type InstrumentType = (typeof instrumentTypes)[number];
export function isInstrumentType(type: string): type is InstrumentType {
  return (instrumentTypes as readonly string[]).includes(type);
}

export type PkgEquipmentType =
  | 'pkg-back-grinder'
  | 'pkg-wafer-mounter'
  | 'pkg-dicing-saw'
  | 'pkg-die-bonder'
  | 'pkg-wire-bonder'
  | 'pkg-reflow-oven'
  | 'pkg-mold-press'
  | 'pkg-laser-marker'
  | 'pkg-trim-form'
  | 'pkg-ball-attach'
  | 'pkg-xray-aoi'
  | 'pkg-final-test-handler';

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

const metrologyEquipment = {
  'met-bump-aoi': ['3D 범프 광학 검사기', 'bump'],
  'met-shadow-moire': ['섀도 모아레 휨 측정기', 'warpage'],
  'met-acoustic-scan': ['C-SAM 초음파 탐상기', 'sam'],
  'met-white-light-interferometer': ['백색광 간섭 표면 형상계', 'interferometry'],
  'met-coordinate-probe': ['3차원 접촉식 좌표 측정기', 'cmm'],
  'met-film-ellipsometer': ['박막 두께 타원편광계', 'thickness'],
  'met-die-shear': ['다이 전단 강도 시험기', 'shear'],
  'met-wire-pull': ['본드 와이어 인장 시험기', 'pull'],
  'met-sem-edx': ['SEM·EDX 미세구조 분석기', 'sem'],
  'met-section-polisher': ['단면 시료 연마기', 'polish'],
  'met-xray-laminography': ['경사 X선 라미노그래피 검사기', 'xray'],
  'met-tsv-ir': ['TSV 적외선 투과 계측기', 'tsv'],
} as const;

export function isMetrologyEquipment(type: string) {
  return Object.hasOwn(metrologyEquipment, type);
}

// These cabinets remain available for placement even in an empty cleanroom.
export function optionalEquipmentTemplates(room: string): Item[] {
  const process: Item[] = Object.entries({ ...hbmEquipment, ...reltestEquipment }).map(([type, spec]) => ({
    type, label: spec.label, room, pose: [0, 0, 0, 0], oht: spec.oht,
    tags: [spec.tag.slice(4), 'fab'], capabilities: ['inspect'],
    footprint: [-2.16, -1.81, 2.16, isHbmEquipment(type) ? 2.16 : 2.17],
    workSpots: [{ id: 'operator', offset: [0, 0, 3], yawDeg: 180, use: 'work' }],
  }));
  const metrology: Item[] = Object.entries(metrologyEquipment).map(([type, [label, tag]]) => ({
    type, label, room, pose: [0, 0, 0, 0], oht: false,
    tags: ['metrology', type, tag], capabilities: ['inspect'],
    footprint: [-2.16, -1.82, 2.16, 2.17],
    workSpots: [{ id: 'operator', offset: [1.22, 0, 2.83], yawDeg: 180, use: 'work' }],
  }));
  return [...process, ...metrology];
}

export function equipmentTag(type: string) {
  if (isMetrologyEquipment(type)) return 'tag:metrology';
  if (isReltestEquipment(type)) return reltestEquipment[type].tag;
  if (isHbmEquipment(type)) return hbmEquipment[type].tag;
  if (type.startsWith('pkg-') && Object.hasOwn(fabPropCatalog, type)) return 'tag:pkg';
}

type PkgLoadPort = { anchor: Position; side: 'front' | 'left'; halfWidth: number; halfDepth: number };

// Cabinet dimensions and cassette seating surface from tools/assets/pkg-equipment.py.
// Its modelling unit is 1.62 scene metres. +Z is the operator-facing side.
const pkgUnit = 1.62;
function cassetteNest(width: number, depth: number): PkgLoadPort {
  return {
    anchor: [
      -Math.max(2.6, width + 0.16) * 0.2 * pkgUnit,
      0.792 * pkgUnit,
      ((depth + 0.71) / 2 + 0.012) * pkgUnit,
    ],
    side: 'front',
    halfWidth: (Math.max(2.6, width + 0.16) / 2) * pkgUnit + 0.06,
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
  'pkg-die-bonder': { oht: cassetteNest(2.5, 1.45) },
  'pkg-wire-bonder': { oht: cassetteNest(2.05, 1.45) },
  'pkg-mold-press': { oht: cassetteNest(2.15, 1.48) },
  'pkg-laser-marker': { oht: cassetteNest(2.18, 1.42) },
  'pkg-trim-form': { oht: cassetteNest(1.92, 1.44) },
  'pkg-ball-attach': { oht: cassetteNest(2.3, 1.48) },
  'pkg-reflow-oven': {
    oht: {
      anchor: [-1.17 * pkgUnit, 0.904 * pkgUnit, 0.14 * pkgUnit],
      side: 'left',
      halfWidth: 2.42,
      halfDepth: 2.17,
    },
  },
  'pkg-xray-aoi': { oht: false },
  'pkg-final-test-handler': { oht: cassetteNest(2.55, 1.46) },
} satisfies Record<
  InstrumentType | PkgEquipmentType | 'stocker' | 'queryTool',
  { oht: PkgLoadPort | 'stocker' | false }
>;

// HBM and reliability/test cabinets share their dimensions and loading deck.
const sharedNest = cassetteNest(2.44, 1.47);
export function equipmentLoadPort(type: ProcessEquipmentType) {
  if (isReltestEquipment(type)) return reltestEquipment[type].oht && sharedNest;
  if (isHbmEquipment(type)) return hbmEquipment[type].oht && sharedNest;
  return fabPropCatalog[type].oht;
}
