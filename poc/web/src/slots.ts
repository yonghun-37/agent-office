import type { Lot } from './types';

const defaultWorkSpots: [number, number][] = [[0, 2.7], [-1.48, 1.88], [1.42, 3.48], [-0.9, 4.35]];

export function workSpotsFor(zone: { workSpots?: [number, number][] }, defaults?: [number, number][]) {
  if (zone.workSpots?.length) return zone.workSpots;
  return defaults?.length ? defaults : defaultWorkSpots;
}

export class WorkSpots {
  private zones = new Map<string, Map<string, number>>();
  private capacity: ReadonlyMap<string, number>;

  constructor(capacity: ReadonlyMap<string, number>) {
    this.capacity = capacity;
    for (const zone of capacity.keys()) this.zones.set(zone, new Map());
  }

  assign(lots: readonly Pick<Lot, 'runId' | 'zone'>[]) {
    const destinations = new Map(lots.map(({ runId, zone }) => [runId, zone]));
    for (const [zone, occupants] of this.zones) {
      for (const id of occupants.keys()) {
        if (destinations.get(id) !== zone) occupants.delete(id);
      }
    }

    for (const { runId, zone } of lots) {
      const occupants = this.zones.get(zone);
      if (occupants && !occupants.has(runId)) occupants.set(runId, Infinity);
    }

    for (const [zone, occupants] of this.zones) {
      const capacity = this.capacity.get(zone)!;
      const occupied = new Set(occupants.values());
      let next = 0;
      for (const [id, index] of occupants) {
        if (index < capacity) continue;
        while (next < capacity && occupied.has(next)) next++;
        occupants.set(id, next++);
      }
    }

    const assignments = new Map<string, number>();
    for (const { runId, zone } of lots) {
      const index = this.zones.get(zone)?.get(runId);
      if (index !== undefined) assignments.set(runId, index);
    }
    return assignments;
  }
}
