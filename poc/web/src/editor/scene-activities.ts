import { matchesPlace, type PlaceActivity } from './activities.ts';
import type { PlacedItem } from './model';
import { hash, type Assignment } from '../team.ts';
import type { Manifest, Station } from '../types';
import type { PropType } from '../props/catalog';

export function officeSurface(manifest: Manifest, item: PlacedItem) {
  const station = manifest.stations.find(s => s.spot === item.spot && s.prop.type !== 'existing');
  if (station) return station.id;
  const zone = item.id.replace(/^resource-/, '');
  return manifest.office.zones[zone]?.prop ? zone : item.id;
}

/** Translate the team's assignment into a physical destination without changing the event or its owner. */
export function resolveSceneTask(task: Assignment, manifest: Manifest, items: readonly PlacedItem[],
  activities: readonly PlaceActivity[], mappedActivity?: string): Assignment {
  const event = task.event;
  const activityIds = [mappedActivity, (event as {activity_id?: string}).activity_id,
    event.tool_name, task.station?.id, event.tool_kind];
  const activity = activityIds.map(id => activities.find(a => a.id === id)).find(Boolean);
  // Studio seeds built-ins with their station ID. Preserve its authored tour and
  // seating behavior as long as it remains the sole, enabled destination.
  const authored = activity?.places.length === 1 && activity.places[0] === activity.id
    ? manifest.stations.find(s => s.id === activity.id && s.requires_cleanroom === (activity.zone === 'cleanroom'))
    : undefined;
  if (authored && !items.some(item => item.spot === authored.spot && item.visitable === false))
    return { ...task, station: authored, zone: authored.zone };
  const candidates = items.filter(item => item.visitable !== false && (activity?.places.length
    ? activity.zone === item.zone && activity.places.some(binding => matchesPlace(binding, item))
    : !!task.station && item.boundStation === task.station.id));
  const current = task.station && manifest.stations.find(s => s.id === task.station!.id);
  if (!candidates.length) {
    if (activity?.places.length) {
      // A deleted or disabled destination cannot keep a live job waiting at the airlock.
      const desk = manifest.stations.find(s => s.id === manifest.default_station);
      return { ...task, zone: manifest.default_station, station: desk, workSpot: task.member.home ?? 'home-' + task.member.id };
    }
    return current && current !== task.station ? { ...task, station: current } : task;
  }

  const chosen = candidates[hash(event.run_id + '/' + task.id) % candidates.length];
  const cleanroom = chosen.zone === 'cleanroom';
  const zone = cleanroom ? 'cleanroom' : officeSurface(manifest, chosen);
  const machines = [...(manifest.cleanroom.instruments ?? []), ...(manifest.cleanroom.equipment ?? [])];
  const spots = new Set(candidates.map(item => item.spot));
  const station: Station = {
    id: 'place/' + chosen.id,
    label: chosen.label,
    position: [chosen.x, 0, chosen.z],
    yaw: chosen.yaw * Math.PI / 180,
    spot: chosen.spot,
    zone,
    requires_cleanroom: cleanroom,
    prop: { type: (chosen.type === 'officeChair' || chosen.type.startsWith('glb-') ? 'glb' : chosen.type) as PropType },
    member: task.member.id,
    tool_kinds: [], tool_name_patterns: [],
    chat_kind: task.station?.chat_kind,
    fab_pool: cleanroom ? machines.filter(m => m.spot && spots.has(m.spot)).map(m => m.id) : undefined,
  };
  return {
    ...task, station, zone, workSpot: undefined,
    motions: { working: activity?.motion || chosen.defaultMotion, success: task.motions?.success ?? 'cheer',
      error: task.motions?.error ?? 'error_shock' },
  };
}
