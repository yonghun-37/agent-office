import {adminRequest} from '../admin-request.ts';
import { equipmentTag, isInstrumentType } from '../props/catalog.ts';

export interface PlaceActivity {
  id: string;
  label: string;
  chat_verb: string;
  zone: 'office' | 'cleanroom';
  places: string[];
  motion?: string;
  owner?: string;
}

type ActivityPlace = { id: string; type: string; instrumentId?: string; station?: string; boundStation?: string };
export function directPlace(binding: string, item: ActivityPlace) {
  return binding === item.id || binding === item.instrumentId ||
    (binding === item.station && !item.boundStation) || item.id === 'resource-' + binding;
}

export function matchesPlace(binding: string, item: ActivityPlace) {
  if (directPlace(binding, item) || binding === 'type:' + item.type) return true;
  if (binding === equipmentTag(item.type)) return true;
  if (binding === 'tag:analysis') return isInstrumentType(item.type) || item.type === 'queryTool';
  return binding === 'type:bookshelf' && ['binderBookcase', 'catalogShelf', 'libraryShelf'].includes(item.type);
}

export function setPlace(activities: PlaceActivity[], activity: string, place: string, enabled: boolean) {
  return activities.map((a) =>
    a.id !== activity
      ? a
      : {
          ...a,
          places: enabled ? [...new Set([...a.places, place])] : a.places.filter((p) => p !== place),
        },
  );
}

// The studio owns the activity document, including ownership, motion and any other fields.
export async function fetchActivities() {
  const response = await fetch('/studio/activities', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
  if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json')) return;
  const document = await response.json();
  const list: PlaceActivity[] = document.activities;
  if (!Array.isArray(list) || !list.every((a) => a && typeof a.id === 'string' && Array.isArray(a.places))) return;
  return {
    list,
    revision: document.revision,
    editable: document.editable !== false,
  };
}

export async function bindActivity(id: string, place: string, enabled: boolean) {
  const current = await fetchActivities();
  if (!current?.editable || !current.list.some((a) => a.id === id)) throw Error('활동 설정을 수정할 수 없습니다.');
  const list = setPlace(current.list, id, place, enabled);
  const response = await adminRequest('/studio/activities', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ activities: list, revision: current.revision }),
  });
  if (!response.ok) throw Error('활동 연결을 저장하지 못했습니다. 활동 목록을 다시 확인하세요.');
  return (await response.json()).activities as PlaceActivity[];
}
