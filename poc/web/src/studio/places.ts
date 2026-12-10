import type { Manifest, Position, Station } from '../types';
import { equipmentTag, isInstrumentType } from '../props/catalog.ts';
import type { PropSpec } from '../props/catalog';

type World = Partial<Pick<Manifest, 'stations'|'office'|'cleanroom'>>;
type Item = {id: string; prop: PropSpec; position?: Position; spot?: Station['spot']; yaw?: number;
  label?: string; tags?: string[]; visitable?: boolean};

interface PlaceOption { clean: boolean; selectors: Set<string>; station: Station }

function tagsFor(type: string) {
  const tag = equipmentTag(type);
  if (tag) return [tag.slice(4)];
  if (isInstrumentType(type) || type === 'queryTool') return ['analysis'];
  return [];
}

export function placeMotion(type: string) {
  if (equipmentTag(type)) return 'operate_panel';
  if (/board|visualization/i.test(type)) return 'write_whiteboard';
  if (/bookshelf|libraryShelf|catalogShelf/i.test(type)) return 'read_screen';
  if (type === 'queryTool') return 'typing';
}

// The editor supplies placed IDs, tags and operator spots in the layout. Existing
// furniture without a spot uses its closest office walking node on the same floor.
export function activityPlaces(world: World) {
  const stations = world.stations ?? [];
  const found = new Map<string, PlaceOption>();
  const nodes = Object.entries(world.office?.navigation.nodes ?? {}).filter(([key, pos]) =>
    pos[0] < 0 && !key.startsWith('home-') && !key.startsWith('meeting-'));
  function add(item: Item, clean: boolean, base?: Station) {
    if (item.visitable === false) return;
    let spot = item.spot;
    if (!spot && !clean && item.position) {
      const [x, , z] = item.position;
      let closest = Infinity;
      for (const [id, point] of nodes) {
        const distance = Math.hypot(x - point[0], z - point[2]);
        if (distance < closest) { closest = distance; spot = id; }
      }
    }
    if (!spot) return;
    const fallback = base ?? stations.find(s => s.id === (clean ? 'terminal' : 'other'));
    if (!fallback) return;
    const type = item.prop.type;
    const selectors = new Set([item.id, 'type:' + type, ...[...tagsFor(type), ...(item.tags ?? [])].map(t => 'tag:' + t)]);
    if (/libraryShelf|catalogShelf|binderBookcase/i.test(type)) selectors.add('type:bookshelf');
    const station = base ?? {...fallback, id: item.id, label: item.label ?? item.id, spot, prop: item.prop, yaw: item.yaw};
    found.set(item.id, {clean, selectors, station});
  }
  for (const item of stations) add(item, item.requires_cleanroom, item);
  for (const item of [...world.cleanroom?.instruments ?? [], ...world.cleanroom?.equipment ?? []]) {
    add(item, true, stations.find(s => s.spot === item.spot));
  }
  for (const item of world.office?.layout?.furniture ?? []) add(item, false);
  return [...found.values()];
}

export function choosePlace(matches: PlaceOption[], seed: number) {
  return matches.length ? matches[seed % matches.length] : undefined;
}
