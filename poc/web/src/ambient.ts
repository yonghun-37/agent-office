import { equipmentTag, hasStationSeat, type PropType } from './props/catalog.ts';
import { hash } from './team.ts';

type Errand = 'shelf' | 'board' | 'copier' | 'rack' | 'break' | 'fab';
type Place = { id: string; type: string; spot: string; visitable?: boolean; zone?: 'office' | 'cleanroom' };
type Member = { id: string; home: string };
export type AmbientAction = {
  kind: Errand | 'desk' | 'talk' | 'listen' | 'yield';
  clip: string;
  spot: string;
  seated: boolean;
  partner?: string;
  ticket?: string;
};

const officeVisits: Record<string, Errand> = {
  binderBookcase: 'shelf', catalogShelf: 'shelf', libraryShelf: 'shelf',
  chartBoard: 'board', evidenceBoard: 'board', officeCopier: 'copier', serverRack: 'rack',
  waterPurifier: 'break', tea: 'break',
};
const visitClips: Record<Errand, string> = {
  shelf: 'read_screen', board: 'write_whiteboard', copier: 'carry_box', rack: 'operate_panel',
  break: 'coffee_drink', fab: 'inspect_crouch',
};
const deskClips = ['typing', 'read_screen', 'typing_fast', 'seated:think', 'mouse_click',
  'typing', 'seated:take_notes', 'seated:phone_call'];
const rotation = ['shelf','talk','copier','rack','board','break','talk','shelf','fab'] as const;

// Stable across browser locales, including teams with Korean agent IDs.
const byId = (a: { id: string }, b: { id: string }) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export function ambientPlaces(items: readonly Place[]) {
  const places = new Map<Errand | 'seat', Place[]>();
  for (const item of items) {
    if (item.visitable === false) continue;
    if (item.zone !== 'cleanroom' && hasStationSeat(item.type as PropType) && !item.spot.startsWith('fab-')) {
      const seats = places.get('seat') ?? [];
      seats.push(item);
      places.set('seat', seats);
    }
    const kind = equipmentTag(item.type) ? 'fab' : officeVisits[item.type];
    if (!kind) continue;
    const pool = places.get(kind) ?? [];
    pool.push(item);
    places.set(kind, pool);
  }
  for (const pool of places.values()) pool.sort(byId);
  return places;
}

// Each member has a 150-second shift. One 31-second errand window leaves time
// to reach the destination and return before the next one. No random frame draws.
export function ambientSchedule(seconds: number, members: readonly Member[], places: ReturnType<typeof ambientPlaces>,
  busy: ReadonlySet<string>, occupied: ReadonlySet<string>, reduced: boolean) {
  const agenda = new Map<string, AmbientAction>();
  const reserved = new Set(occupied);
  const ordered = members.filter(m => !busy.has(m.id)).sort(byId);
  const errands = [];
  for (const member of ordered) {
    const seed = hash(member.id);
    const clock = seconds + seed % 117;
    const shift = Math.floor(clock / 150);
    const clip = reduced ? 'typing' : deskClips[(Math.floor(clock / 9) + seed) % deskClips.length];
    if (occupied.has(member.home)) {
      // A mapped activity may use somebody else's desk. Yield the chair for the whole assignment.
      const spare = places.get('seat')?.find(p => !reserved.has(p.spot) && !members.some(m => m.home === p.spot));
      if (spare) reserved.add(spare.spot);
      agenda.set(member.id, { kind: 'yield', spot: spare?.spot ?? member.home, clip: spare ? 'typing' : 'think', seated: !!spare });
      continue;
    }
    agenda.set(member.id, { kind: 'desk', spot: member.home, clip, seated: true });
    if (!reduced && clock % 150 >= 119) errands.push({ member, seed, shift });
  }
  let touring = false;
  for (const {member, seed, shift} of errands) {
    if (agenda.get(member.id)?.kind !== 'desk') continue;
    const kind = rotation[(shift + seed) % rotation.length];
    if (kind === 'talk') {
      const hosts = ordered.filter(m => m !== member && agenda.get(m.id)?.kind === 'desk' && !reserved.has(m.home));
      if (!hosts.length) continue;
      const host = hosts[(shift + seed) % hosts.length];
      agenda.set(member.id, { kind, clip: 'talk', spot: host.home, seated: false, partner: host.id });
      agenda.set(host.id, { kind: 'listen', clip: 'seated:talk_listen', spot: host.home, seated: true, partner: member.id });
      reserved.add(host.home);
      continue;
    }
    if (kind === 'fab' && touring) continue;
    const options = places.get(kind)?.filter(p => !reserved.has(p.spot));
    if (!options?.length) continue;
    const place = options[hash(member.id + '/' + shift) % options.length];
    const seated = kind === 'shelf' && hasStationSeat(place.type as PropType);
    agenda.set(member.id, { kind, spot: place.spot, clip: kind === 'shelf' && !seated ? 'standing:read_screen' : visitClips[kind], seated, ticket: member.id + '/' + shift });
    reserved.add(place.spot);
    if (kind === 'fab') touring = true;
  }
  return agenda;
}
