import type { Manifest } from '../types';
import { labelError, validLabel } from '../display-settings.ts';
import { inventory } from './catalog.ts';
import type { Overlay, PlacedItem } from './model';

export interface LabelField {
  key: string;
  group: string;
  name: string;
  value: string;
  fallback: string;
}

export function signPlaces(m: Manifest) {
  const places = new Map<string, {label: string}>([['fab',m.cleanroom], ['airlock',m.airlock]]);
  for (const [i, bay] of (m.cleanroom.bay_signs ?? []).entries()) places.set('bay:'+i,bay);
  for (const [id, zone] of Object.entries(m.office.zones)) places.set('zone:'+id,zone);
  for (const station of m.stations) places.set('station:'+station.id,station);
  return places;
}

export function sceneLabelFields(base: Manifest, world: Manifest, items: readonly PlacedItem[]): LabelField[] {
  const fields: LabelField[] = [];
  const covered = new Set<string>();
  for (const [id,room] of Object.entries(world.office.layout.rooms)) {
    const fallback = base.office.layout.rooms[id]?.label ?? '새 방';
    fields.push({key:'room:'+id, group:'방 이름', name:fallback, value:room.label, fallback});
  }
  const {sources,choices} = inventory(base);
  for (const item of items) {
    const source = sources.get(item.id);
    const template = source ?? choices.get(item.type)!;
    const fixture = ['screen','wallMonitor','waferPrint','chartBoard','staffLockers','vendingMachine'].includes(item.type);
    if (!fixture && !['pkg','instrument','station'].includes(item.group)) continue;
    const screenDefault = item.type === 'screen' ? '회의실   /   REVIEW' : item.type === 'waferPrint' ? '수율 분석실' : template.label;
    const fallback = template.prop.params?.label ?? screenDefault;
    fields.push({key:'item:'+item.id,group:fixture ? '가구 표지판' : item.zone === 'cleanroom' ? '팹 장비' : '구역·스테이션',
      name:fixture ? template.label : fallback,value:item.customLabel ?? fallback,fallback});
    if (fixture) continue;
    const station = world.stations.find(s=>s.spot === item.spot);
    if (station) {
      covered.add('station:'+station.id);
      if (station.zone === station.id) covered.add('zone:'+station.zone);
    }
    if (source?.source === 'zone') covered.add('zone:'+source.key);
  }
  const current = signPlaces(world);
  for (const [key,place] of signPlaces(base)) {
    if (covered.has(key) || !current.has(key)) continue;
    fields.push({key,group:key.startsWith('station:') || key.startsWith('zone:') ? '구역·스테이션' : '현장 표지판',
      name:place.label,value:current.get(key)!.label,fallback:place.label});
  }
  const counts = new Map<string,number>();
  for (const f of fields) counts.set(f.name, (counts.get(f.name) ?? 0)+1);
  for (const f of fields) if (counts.get(f.name)! > 1) f.name += ' ('+f.key+')';
  return fields;
}

export function renameSceneFields(overlay: Overlay, world: Manifest, fields: readonly LabelField[], changes: Record<string,string>) {
  const next = structuredClone(overlay);
  for (const [key,value] of Object.entries(changes)) {
    if (!validLabel(value)) throw Error(labelError);
    const entry = fields.find(field=>field.key === key);
    if (!entry) throw Error('이름을 바꿀 항목을 찾을 수 없습니다.');
    if (key.startsWith('room:')) {
      const id = key.slice(5);
      (next.rooms ??= {})[id] = {...world.office.layout.rooms[id],label:value};
    } else if (key.startsWith('item:')) {
      const id = key.slice(5);
      const edit = {...next.items[id]};
      if (value === entry.fallback) delete edit.label;
      else edit.label = value;
      if (Object.keys(edit).length) next.items[id] = edit;
      else delete next.items[id];
    } else {
      const signs = next.signs ??= {};
      if (value === entry.fallback) delete signs[key];
      else signs[key] = value;
      if (!Object.keys(signs).length) delete next.signs;
    }
  }
  return next;
}
