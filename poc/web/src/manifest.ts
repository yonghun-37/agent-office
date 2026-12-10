import Ajv from 'ajv';
import type { AnySchema, ValidateFunction } from 'ajv';
import type { Manifest } from './types';
import type { PropSpec } from './props/catalog';
import { hbmEquipment, isHbmEquipment, isInstrumentType } from './props/catalog.ts';

export class ManifestError extends Error {
  constructor(issues: string[]) {
    super('manifest.json 설정 오류\n' + issues.join('\n'));
    this.name = 'ManifestError';
  }
}

export function validateManifest(value: unknown, schema: AnySchema): Manifest {
  let validate: ValidateFunction<Manifest>;
  try {
    validate = new Ajv({ allErrors: true }).compile<Manifest>(schema);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ManifestError(['manifest.schema.json ' + detail]);
  }
  if (!validate(value)) {
    throw new ManifestError((validate.errors ?? []).map(error => {
      const missing = error.params.missingProperty ?? error.params.additionalProperty;
      return (error.instancePath + (missing ? '/' + missing : '') || '/') + ' ' + error.message;
    }));
  }

  const issues: string[] = [];
  function check(ok: boolean, path: string, detail: string) {
    if (!ok) issues.push(path + ' ' + detail);
  }
  function unique(keys: string[], path: string) {
    const seen = new Set<string>();
    for (const key of keys) {
      check(!seen.has(key), path, `중복 항목 '${key}'`);
      seen.add(key);
    }
    return seen;
  }
  function prop(spec: PropSpec | undefined, path: string) {
    if (spec?.type === 'glb') {
      check(/\.glb$/i.test(spec.params?.asset ?? ''), path + '/params/asset', 'GLB 경로가 필요합니다.');
    }
  }

  const manifest = value;
  const { office, cleanroom, stations, default_station: fallback, characters } = manifest;
  const { rooms, walls, furniture, deskYaw } = office.layout;
  const { nodes, edges, facing, obstacles } = office.navigation;
  const members = manifest.team!.members;
  const memberIds = unique(members.map(member => member.id), '/team/members');
  const stationIds = unique(stations.map(station => station.id), '/stations');
  unique(stations.flatMap(station => station.tool_name_patterns), '/stations/tool_name_patterns');
  unique(walls.map(wall => wall.id), '/office/layout/walls');
  unique(furniture.map(item => item.id), '/office/layout/furniture');
  unique(obstacles.map(obstacle => obstacle.id), '/office/navigation/obstacles');
  unique(cleanroom.stocker.slots.map(slot => slot.table), '/cleanroom/stocker/slots');
  check(stationIds.has(fallback), '/default_station', `스테이션 '${fallback}'이 없습니다.`);
  check(memberIds.has('leader'), '/team/members', "'leader' 팀원이 필요합니다.");
  check(Object.hasOwn(characters, 'default'), '/characters/default', '기본 모델이 필요합니다.');

  for (const id of ['meeting-east-north', 'meeting-east-south']) {
    check(walls.some(wall => wall.id === id), '/office/layout/walls', `회의실 도어 프레임에 '${id}'가 필요합니다.`);
  }
  function node(id: string, path: string) {
    check(Object.hasOwn(nodes, id), path, `웨이포인트 '${id}'가 없습니다.`);
  }
  for (const id of ['airlock-entry', 'meeting-door']) node(id, '/office/navigation/nodes');
  const spareIds = unique((manifest.spare_members ?? []).map(spare => spare.id), '/spare_members');
  for (const [i, spare] of (manifest.spare_members ?? []).entries()) {
    const path = '/spare_members/' + i;
    check(!memberIds.has(spare.id), path + '/id', '기존 팀원과 중복됩니다.');
    for (const id of [spare.id, spare.id + '-suit']) {
      check(Object.hasOwn(characters, id), path + '/id', `캐릭터 '${id}'가 없습니다.`);
    }
    node(spare.home, path + '/home');
    node(spare.lounge, path + '/lounge');
  }
  if (spareIds.size) {
    check(spareIds.has('generic'), '/spare_members', "'generic' 지원 팀원이 필요합니다.");
    node('entry-junction', '/spare_members');
  }
  unique((manifest.mcp_servers ?? []).map(rule => rule.id), '/mcp_servers');
  for (const [i, rule] of (manifest.mcp_servers ?? []).entries()) {
    check(stationIds.has(rule.station), '/mcp_servers/' + i + '/station', '스테이션이 없습니다.');
    if (rule.tint) check(rule.member === 'generic', '/mcp_servers/' + i + '/tint', "'generic' 팀원을 지정해야 합니다.");
  }
  for (const field of ['mcp_servers', 'subagents'] as const) {
    for (const [i, rule] of (manifest[field] ?? []).entries()) {
      check(memberIds.has(rule.member) || spareIds.has(rule.member), '/' + field + '/' + i + '/member',
        `팀원 '${rule.member}'이 없습니다.`);
    }
  }
  for (const id of Object.keys(facing)) node(id, '/office/navigation/facing/' + id);
  const instruments = cleanroom.instruments ?? [];
  const instrumentIds = unique(instruments.map(item => item.id), '/cleanroom/instruments');
  const spots = unique(instruments.flatMap(item => item.spot ? [item.spot] : []), '/cleanroom/instruments/spot');
  const equipmentTags = new Set<string>();
  const previousEquipment = new Set<string>();
  for (const [i, item] of (cleanroom.equipment ?? []).entries()) {
    const path = '/cleanroom/equipment/' + i;
    check(!previousEquipment.has(item.id) && !instrumentIds.has(item.id), path + '/id', `중복 항목 '${item.id}'`);
    if (item.spot) {
      node(item.spot, path + '/spot');
      check(!spots.has(item.spot), path + '/spot', `중복 항목 '${item.spot}'`);
      spots.add(item.spot);
    }
    if (item.process_from) {
      check(previousEquipment.has(item.process_from), path + '/process_from', `앞 공정 설비 '${item.process_from}'이 없습니다.`);
    }
    check(instrumentIds.has(item.linked_instrument), path + '/linked_instrument',
      `설비 '${item.linked_instrument}'이 없습니다.`);
    if (isHbmEquipment(item.prop.type)) equipmentTags.add(hbmEquipment[item.prop.type].tag);
    previousEquipment.add(item.id);
  }
  const tourIds = new Set([...instrumentIds, ...previousEquipment]);
  if (instruments.length) node('fab-entry', '/office/navigation/nodes');
  instruments.forEach((item, i) => item.spot && node(item.spot, '/cleanroom/instruments/' + i + '/spot'));

  const neighbors = new Map(Object.keys(nodes).map(id => [id, new Set<string>()]));
  edges.forEach(([a, b], index) => {
    node(a, '/office/navigation/edges/' + index + '/0');
    node(b, '/office/navigation/edges/' + index + '/1');
    if (neighbors.has(a) && neighbors.has(b)) {
      neighbors.get(a)!.add(b);
      neighbors.get(b)!.add(a);
    }
  });
  const reachable = new Set(['home-leader']);
  for (const id of reachable) {
    for (const next of neighbors.get(id) ?? []) reachable.add(next);
  }
  for (const id of neighbors.keys()) {
    check(reachable.has(id), '/office/navigation/nodes/' + id, 'home-leader와 연결되지 않았습니다.');
  }
  for (const [path, bounds] of [
    ...(cleanroom.bounds ? [['/cleanroom', cleanroom.bounds] as const] : []),
    ...Object.entries(rooms).map(([id, room]) => ['/office/layout/rooms/' + id, room.bounds] as const),
    ...walls.map((wall, i) => ['/office/layout/walls/' + i, wall.bounds] as const),
    ...obstacles.map((obstacle, i) => ['/office/navigation/obstacles/' + i, obstacle.bounds] as const),
  ]) {
    check(bounds[0] < bounds[2] && bounds[1] < bounds[3], path + '/bounds', '서쪽·북쪽 좌표가 동쪽·남쪽보다 작아야 합니다.');
  }
  members.forEach((member, i) => {
    node('home-' + member.id, '/team/members/' + i);
    for (const field of ['character', 'suit'] as const) {
      const variant = member[field];
      if (variant) check(Object.hasOwn(characters, variant), '/team/members/' + i + '/' + field,
        `캐릭터 '${variant}'가 없습니다.`);
    }
  });
  furniture.forEach((item, i) => prop(item.prop, '/office/layout/furniture/' + i + '/prop'));
  for (const [id, zone] of Object.entries(office.zones)) prop(zone.prop, '/office/zones/' + id + '/prop');
  stations.forEach((station, i) => {
    const path = '/stations/' + i;
    check(memberIds.has(station.member), path + '/member', `팀원 '${station.member}'이 없습니다.`);
    if (station.requires_cleanroom) {
      check(station.zone === 'cleanroom', path + '/zone', "'cleanroom'이 필요합니다.");
      const primary = instruments.find(item => item.spot === station.spot);
      if (typeof station.spot === 'string') {
        check(!!primary, path + '/spot', '등록된 팹 설비의 작업 지점이 필요합니다.');
      }
      if (primary && station.prop.type !== 'existing') {
        check(station.prop.type === primary.prop.type, path + '/prop/type', '작업 지점에 배치된 설비 타입이 필요합니다.');
      }
      check(!!primary || station.prop.type === 'queryTool' || !!station.position, path + '/position', '팹 에셋 좌표가 필요합니다.');
      for (const field of ['fab_route', 'fab_pool'] as const) {
        for (const id of station[field] ?? []) {
          check(tourIds.has(id) || (field === 'fab_pool' && equipmentTags.has(id)), path + '/' + field, `설비 '${id}'가 없습니다.`);
        }
      }
      if (station.fab_route) {
        check(!!primary && station.fab_route.includes(primary.id), path + '/fab_route', '주 설비를 경로에 포함하세요.');
      }
    } else {
      check(!station.fab_pool, path + '/fab_pool', '팹 스테이션에서 지정하세요.');
      check(!station.fab_route, path + '/fab_route', '팹 스테이션에서 지정하세요.');
      check(Object.hasOwn(office.zones, station.zone), path + '/zone', `구역 '${station.zone}'이 없습니다.`);
      if (typeof station.spot === 'string') node(station.spot, path + '/spot');
      else check(false, path + '/spot', '사무실 웨이포인트 ID가 필요합니다.');
      check(station.prop.type !== 'queryTool' && !isInstrumentType(station.prop.type), path + '/prop/type', '분석 설비는 팹에 배치합니다.');
    }
    prop(station.prop, path + '/prop');
  });
  check(stations.filter(station => station.prop.type === 'queryTool').length === 1, '/stations',
    'FOUP 이송과 연결된 queryTool 스테이션이 하나 필요합니다.');
  const generic = stations.find(station => station.id === fallback);
  if (generic) check(!generic.requires_cleanroom, '/default_station', '기본 스테이션은 사무실에 배치합니다.');
  for (const id of Object.keys(deskYaw)) check(memberIds.has(id), '/office/layout/deskYaw/' + id, '팀원 ID가 필요합니다.');
  if (issues.length) throw new ManifestError(issues);
  return manifest;
}

export function stationPosition(manifest: Manifest, station: Manifest['stations'][number]) {
  if (station.zone !== 'cleanroom') return station.position ?? manifest.office.zones[station.zone].position;
  return station.position ?? manifest.cleanroom.instruments?.find(item => item.spot === station.spot)?.position ??
    manifest.cleanroom.query_tool.position;
}
