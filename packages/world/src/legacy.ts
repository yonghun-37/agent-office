import { readFileSync } from 'node:fs';
import { mergeLayout } from './v1-layout/overlay.js';
import { convertLegacyOffice } from './convert.js';
import type { LegacyInput, Manifest, Layout } from './legacy-types.js';
import type { Office } from './types.js';
import { migratePlaceSelectors } from './migrate.js';
import { assignPartDesks, DeskCapacityError } from './layout.js';
import { resizeRoom } from './decor.js';
import { assertOffice } from './validate.js';

const read = (p: string): unknown => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
interface Stores {
  manifest?: unknown;
  layout?: unknown;
  team?: unknown;
  officeConfig?: unknown;
  activities?: unknown;
  activityMap?: unknown;
}

export function officeFromLegacy(input: Stores): Office {
  const base = (input.manifest ?? read('../data/v1/manifest.json')) as Manifest;
  const layout = input.layout as Layout | undefined;
  const { signs, ...geometry } = layout ?? { version: 1, items: {} };
  const edits: Layout['items'] = {};
  for (const [id, edit] of Object.entries(geometry.items)) {
    if (!edit) {
      edits[id] = null;
      continue;
    }
    const { label, ...rest } = edit;
    edits[id] = rest;
  }
  const m = mergeLayout(base, { ...geometry, items: edits });
  const { office, warnings } = convertLegacyOffice({
    manifest: m,
    team: input.team as LegacyInput['team'],
    config: input.officeConfig as LegacyInput['config'],
    activities: input.activities as LegacyInput['activities'],
    activityMap: (input.activityMap ??
      read('../data/v1/activity-map.json')) as LegacyInput['activityMap'],
    layout: { version: 1, items: geometry.items, signs },
  });
  if (warnings.length) throw new Error(warnings.join('\n'));
  // Seats and elevations computed by the v1 editor include precisely-sized
  // furniture, rotated work points and additions without a preexisting spot.
  const nodes = m.office.navigation.nodes;
  const airlock = office.world.items.airlock;
  if (airlock)
    airlock.workSpots = ['airlock-entry', 'fab-entry'].flatMap((name, i) => {
      const p = nodes[name];
      if (!p) return [];
      return [
        {
          id: i ? 'exit' : 'entry',
          offset: [p[0] - airlock.pose[0], p[1] - airlock.pose[1], p[2] - airlock.pose[2]] as [
            number,
            number,
            number,
          ],
          yawDeg: i ? -90 : 90,
          use: i ? 'exit' : 'entry',
        },
      ];
    });
  migratePlaceSelectors(office);
  assertOffice(office);
  return office;
}
let baseline: Office | undefined;
export function createDefaultOffice(memberIds: string[] = []): Office {
  if (!baseline) {
    const data = read('../data/office.json');
    assertOffice(data);
    baseline = data;
  }
  const office = structuredClone(baseline);
  const added = memberIds.filter(id => !office.parts.some(p => p.memberIds.includes(id)));
  if (!added.length) return office;
  office.parts[0].memberIds.push(...new Set(added));
  try {
    return assignPartDesks(office);
  } catch (error) {
    if (!(error instanceof DeskCapacityError)) throw error;
    // Only the unsaved starter may grow automatically. Preserve its authored fixtures.
    const id = office.parts[0].areaId;
    const [l, n, r, s] = office.world.rooms[id].bounds;
    const extraRows = Math.ceil(added.length / Math.max(1, Math.floor((r - l - 1) / 3.5)));
    return assignPartDesks(resizeRoom(office, id, [l, n, r, s + 4 + extraRows * 3.5]));
  }
}
