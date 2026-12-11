import { repairOfficeWindows } from './office-windows.js';
import { readFileSync } from 'node:fs';
import { mergeLayout } from './v1-layout/overlay.js';
import { convertLegacyOffice } from './convert.js';
import type { LegacyInput, Manifest, Layout } from './legacy-types.js';
import type { Office } from './types.js';
import { migratePlaceSelectors } from './migrate.js';
import { assignPartDesks, defaultLayoutRecipe, generateOfficeLayout } from './layout.js';
import { repairShowerGates } from './shower-gates.js';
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
  return assignPartDesks(repairOfficeWindows(repairShowerGates(office).office).office, 'reconcile');
}
let baseline: Office | undefined;
export function createDefaultOffice(memberIds: string[] = []): Office {
  if (!baseline) {
    const data = read('../data/office.json');
    assertOffice(data);
    baseline = repairOfficeWindows(data).office;
  }
  if (!memberIds.length) return structuredClone(baseline);
  const office = generateOfficeLayout(baseline, defaultLayoutRecipe(memberIds));
  // These two removable furnishings belong to the supplied lobby, including fresh agent rosters.
  for (const [id, item] of Object.entries(baseline.world.items))
    if (item.tags.includes('mascot')) office.world.items[id] = structuredClone(item);
  return office;
}
