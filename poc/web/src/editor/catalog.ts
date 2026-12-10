import type { Bounds } from '../office-layout';
import type { Manifest, Position } from '../types';
import { equipmentAsset, equipmentLoadPort, equipmentTag } from '../props/catalog.ts';
import type { PropSpec } from '../props/catalog';
import { instrumentPose } from '../character-motion.ts';

export type Zone = 'office' | 'cleanroom';
export type Group = 'desk' | 'furniture' | 'station' | 'instrument' | 'pkg';
export interface CatalogEntry {
  type: string;
  label: string;
  group: Group;
  zone: Zone;
  asset?: string;
  width: number;
  depth: number;
  bodyColor: string;
  accentColor: string;
  defaultMotion: string;
  oht?: boolean;
  tag?: ReturnType<typeof equipmentTag>;
  addable: boolean;
}
export interface Template extends CatalogEntry {
  source: 'member' | 'furniture' | 'zone' | 'station' | 'instrument' | 'pkg';
  key: string;
  id: string;
  position: Position;
  radians: number;
  prop: PropSpec;
  bounds: Bounds;
  spot: string;
  station?: string;
  linked_instrument?: string;
  visitable?: boolean;
  movable: boolean;
  rotatable: boolean;
  deletable: boolean;
}
export const itemSpotId = (id: string) => 'edit-spot-' + id;
// Palette keys are material colors from the shipped GLBs and procedural builders.
const officeProps: Record<string, [string, string, string]> = {
  workstation: ['작업 책상', '#c49e74', '#587e80'],
  desk: ['책상', '#d8e6dc', '#657b80'],
  officeChair: ['사무용 의자', '#668e81', '#668e81'],
  plant: ['화분', '#c4b39b', '#467c5a'],
  binderBookcase: ['바인더 책장', '#9b8067', '#69978c'],
  chartBoard: ['차트 보드', '#84979d', '#57948c'],
  waterPurifier: ['정수기', '#3f525d', '#73a4b2'],
  officeCopier: ['복합기', '#ebeee6', '#608495'],
  staffLockers: ['사물함', '#84979d', '#7497a1'],
  fileCabinet: ['서류함', '#84979d', '#859b8a'],
  pinPartition: ['파티션', '#caaa85', '#be9474'],
  coatRack: ['옷걸이', '#3f525d', '#bd916d'],
  wallClock: ['벽시계', '#ebeee6', '#cb856d'],
  tallPalm: ['야자 화분', '#caaa85', '#66957b'],
  floorLamp: ['스탠드 조명', '#3f525d', '#dbb77f'],
  loungeChair: ['라운지 의자', '#caaa85', '#739997'],
  serverRack: ['서버 랙', '#3f525d', '#85c7b6'],
  vendingMachine: ['자판기', '#ebeee6', '#659599'],
  umbrellaStand: ['우산꽂이', '#84979d', '#698b9a'],
  recycleBins: ['분리수거함', '#ebeee6', '#64958c'],
  waferPrint: ['웨이퍼 액자', '#917552', '#82b8aa'],
  sofa: ['소파', '#679182', '#b67e5d'],
  tea: ['티 바', '#bfa17e', '#a78463'],
  coffeeTable: ['커피 테이블', '#bc9065', '#927948'],
  meetingTable: ['회의 테이블', '#cba57e', '#60726f'],
  screen: ['회의실 디스플레이', '#263e49', '#8bdbc5'],
  reception: ['안내 데스크', '#396861', '#b39570'],
  kiosk: ['용어 키오스크', '#937b61', '#87baa6'],
  catalogShelf: ['데이터 카탈로그', '#6c6655', '#91ece1'],
  libraryShelf: ['문서 라이브러리', '#6c6655', '#b28a50'],
  evidenceBoard: ['근거 보드', '#5b7772', '#79a79a'],
  structureTable: ['구조 분석 테이블', '#d8e6dc', '#697f81'],
  wallMonitor: ['벽 모니터', '#263e49', '#61c4af'],
};

const cache = new WeakMap<Manifest, { sources: Map<string, Template>; choices: Map<string, Template> }>();
export function inventory(base: Manifest) {
  const known = cache.get(base);
  if (known) return known;
  const sources = new Map<string, Template>(),
    choices = new Map<string, Template>();
  const blocks = new Map(base.office.navigation.obstacles.map((o) => [o.id, o.bounds]));
  const stations = base.stations;
  const assetKeys = new Map<string, string>([[base.office.layout.chairAsset, 'officeChair']]);
  function add(
    id: string,
    key: string,
    source: Template['source'],
    group: Group,
    prop: PropSpec,
    position: Position,
    radians: number,
    label: string,
    spot: string,
    options: Partial<Template> = {},
  ) {
    const asset = prop.params?.asset;
    let type: string = prop.type;
    if (prop.type === 'glb' && asset) {
      type = assetKeys.get(asset) ?? 'glb-' + id;
      assetKeys.set(asset, type);
    }
    const zone: Zone = group === 'instrument' || group === 'pkg' ? 'cleanroom' : 'office';
    const palette = officeProps[type];
    const quarterTurn = Math.abs(Math.sin(radians)) > 0.707;
    const w = type === 'workstation' ? 2.50 : type === 'desk' ? 2.40 : 1.30;
    const d = type === 'workstation' ? 1.13 : type === 'desk' ? 1.24 : 1.30;
    const halfX = (quarterTurn ? d : w) / 2, halfZ = (quarterTurn ? w : d) / 2;
    const b = blocks.get(id) ?? [position[0] - halfX, position[2] - halfZ, position[0] + halfX, position[2] + halfZ];
    const width = quarterTurn ? b[3] - b[1] : b[2] - b[0],
      depth = quarterTurn ? b[2] - b[0] : b[3] - b[1];
    const template: Template = {
      id,
      key,
      source,
      group,
      type,
      asset,
      zone,
      position,
      radians,
      label,
      spot,
      prop,
      bounds: b,
      width,
      depth,
      bodyColor:
        palette?.[1] ??
        (group === 'pkg'
          ? '#e8f0eb'
          : type === 'queryTool'
            ? '#e9eff0'
            : type === 'stocker'
              ? '#adbdc2'
              : '#ffffff'),
      accentColor: palette?.[2] ?? (group === 'pkg' ? '#559b97' : '#72e9c5'),
      defaultMotion:
        zone === 'cleanroom'
          ? instrumentPose(prop.type, 0, false, false)
          : group === 'desk' || type === 'kiosk'
            ? 'typing'
            : type === 'chartBoard' || type === 'evidenceBoard'
              ? 'write_whiteboard'
              : /[sS]helf|Bookcase/.test(type)
                ? 'read_screen'
                : type === 'sofa' || type === 'loungeChair'
                  ? 'coffee_drink'
                  : 'think',
      addable: type !== 'queryTool' && type !== 'stocker',
      movable: true,
      rotatable: true,
      deletable:
        source === 'furniture' ||
        source === 'pkg' ||
        (source === 'instrument' && !options.station && type !== 'stocker'),
      ...options,
    };
    sources.set(id, template);
    if (!choices.has(type)) choices.set(type, { ...template, label: prop.params?.label ?? palette?.[0] ?? label });
  }
  for (const item of base.office.layout.furniture) {
    const type = item.prop.type;
    add(
      item.id,
      item.id,
      'furniture',
      type === 'desk' || type === 'workstation' ? 'desk' : 'furniture',
      item.prop,
      item.position,
      item.yaw,
      officeProps[type]?.[0] ?? item.id,
      itemSpotId(item.id),
    );
  }
  for (const member of base.team?.members ?? []) {
    add(
      'desk-' + member.id,
      member.id,
      'member',
      'desk',
      member.desk_prop ?? { type: 'workstation' },
      member.desk,
      base.office.layout.deskYaw[member.id] ?? 0,
      member.label + ' 책상',
      'home-' + member.id,
      { accentColor: member.color, bodyColor: member.id === 'leader' ? '#ae8157' : '#c49e74' },
    );
  }
  for (const station of stations) {
    if (station.requires_cleanroom || station.prop.type === 'existing') continue;
    add(
      'resource-' + station.id,
      station.id,
      'station',
      'station',
      station.prop,
      station.position ?? base.office.zones[station.zone].position,
      station.yaw ?? 0,
      station.label,
      typeof station.spot === 'string' ? station.spot : itemSpotId(station.id),
      { station: station.id },
    );
  }
  for (const [key, zone] of Object.entries(base.office.zones)) {
    if (!zone.prop || sources.has('resource-' + key)) continue;
    add(
      'resource-' + key,
      key,
      'zone',
      'station',
      zone.prop,
      zone.position,
      0,
      zone.label,
      base.office.navigation.nodes['zone-' + key] ? 'zone-' + key : itemSpotId('resource-' + key),
    );
  }
  for (const item of base.cleanroom.instruments ?? []) {
    const station = stations.find((s) => s.spot === item.spot)?.id;
    add(
      'instrument-' + item.id,
      item.id,
      'instrument',
      'instrument',
      item.prop,
      item.position,
      item.yaw ?? 0,
      item.label,
      item.spot ?? itemSpotId('instrument-' + item.id),
      { station, visitable: item.visitable ?? true },
    );
  }
  for (const item of base.cleanroom.equipment ?? []) {
    add(
      item.id,
      item.id,
      'pkg',
      'pkg',
      item.prop,
      item.position,
      item.yaw ?? 0,
      item.label,
      item.spot ?? itemSpotId(item.id),
      {
        asset: equipmentAsset(item.prop.type),
        visitable: item.visitable ?? true,
        linked_instrument: item.linked_instrument,
        tag: equipmentTag(item.prop.type),
        oht: !!equipmentLoadPort(item.prop.type) && item.oht_port !== false,
      },
    );
  }
  // Unplaced procedural props and the loose chair use their native dimensions.
  for (const [type, w, d] of [
    ['desk', 2.4, 1.24],
    ['reception', 3.16, 1.25],
    ['wallMonitor', 2.46, 0.19],
    ['officeChair', 1.12, 1.13],
  ] as const) {
    if (choices.has(type)) continue;
    const prop: PropSpec =
      type === 'officeChair' ? { type: 'glb', params: { asset: base.office.layout.chairAsset } } : { type };
    add(
      '',
      '',
      'furniture',
      type === 'desk' ? 'desk' : 'furniture',
      prop,
      [0, 0, 0],
      0,
      officeProps[type][0],
      '',
      { bounds: [-w / 2, -d / 2, w / 2, d / 2], width: w, depth: d },
    );
    sources.delete('');
  }
  const value = { sources, choices };
  cache.set(base, value);
  return value;
}

export function catalog(base: Manifest): CatalogEntry[] {
  return Array.from(inventory(base).choices.values());
}
