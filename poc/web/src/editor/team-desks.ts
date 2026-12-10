import type { Manifest, TeamRoster } from '../types';
import { floorBounds, resizeFloor } from './rooms.ts';
import { contains, overlaps } from './navigation.ts';
import { mergeLayout, placedItems, type Overlay } from './model.ts';

const snap = (v: number) => Math.round(v * 4) / 4;

/** Fill missing seats in the draft. The layout PUT is still solely an editor action. */
export function withTeamDesks(base: Manifest, overlay: Overlay, roster?: TeamRoster): Overlay {
  if (!roster?.agents.length) return overlay;
  const items = placedItems(base, overlay);
  const desks = items.filter(item => item.group === 'desk');
  const missing = roster.agents.length - desks.length;
  if (missing <= 0) return overlay;
  let draft = structuredClone(overlay);
  let merged = mergeLayout(base, overlay);
  const work = merged.office.layout.rooms.work;
  if (!work) throw Error('책상을 추가할 업무 구역이 없습니다.');
  const [left, top, right] = work.bounds;
  // Extend the facing benches on their 4.5 m column grid. Intermediate rows
  // have room for the workstation, chair and lateral exit.
  const anchor = desks.find(item => item.id === 'desk-steward');
  const anchorX = snap(anchor?.x ?? left + 2);
  const anchorZ = snap(anchor?.z ?? top + 2);
  const rowPitch = 3.375;
  const reserved = new Set([
    ...items.map(item => item.id), ...Object.keys(overlay.items),
    ...base.office.navigation.obstacles.map(o => o.id), ...Object.keys(base.office.navigation.nodes),
    ...Object.keys(base.office.zones), ...base.stations.map(s => s.id),
    ...(base.cleanroom.instruments ?? []).map(i => i.id),
  ]);
  let placed = 0;
  let serial = 1;
  let row = Math.ceil((top - anchorZ) / rowPitch);
  while (placed < missing) {
    const bounds = merged.office.layout.rooms.work.bounds;
    const bottom = bounds[3];
    for (; anchorZ + row * rowPitch <= bottom; row++) {
      const z = snap(anchorZ + row * rowPitch);
      for (let col = Math.ceil((left - anchorX) / 4.5); anchorX + col * 4.5 <= right; col++) {
        const x = snap(anchorX + col * 4.5);
        const yaw = col % 2 === 0 ? 270 : 90;
        const chairX = x + (yaw === 270 ? -1.5 : 1.5);
        const footprint: [number, number, number, number] = [
          Math.min(x - .6, chairX - .08), z - 1.4, Math.max(x + .6, chairX + .08), z + 1.4,
        ];
        if (!contains(bounds, footprint) || merged.office.navigation.obstacles.some(o => overlaps(o.bounds, footprint))) continue;
        while (reserved.has('auto-desk-' + serial)) serial++;
        const id = 'auto-desk-' + serial;
        draft.items[id] = {type: 'workstation', x, z, yaw};
        try {
          // Check all destinations, including the copier and fab, before
          // claiming this slot. The editor generates the seat and its spur.
          merged = mergeLayout(base, draft);
        } catch {
          delete draft.items[id];
          continue;
        }
        serial++;
        if (++placed === missing) return draft;
      }
    }
    // Floor depth grows symmetrically about the existing connector. The
    // work area's south edge follows the perimeter; nothing placed is moved.
    const floor = floorBounds(base, draft, 'office');
    const depth = floor[3] - floor[1];
    const columns = Math.max(1, Math.floor((right - left) / 4.5));
    const rowsNeeded = Math.ceil((missing - placed) / columns);
    const nextDepth = Math.min(500, Math.ceil((depth + 2 * rowPitch * rowsNeeded) * 2) / 2);
    if (nextDepth <= depth || Math.abs(floor[3] - bottom) >= .5) break;
    draft = resizeFloor(base, draft, 'office', { width: floor[2] - floor[0], depth: nextDepth });
    merged = mergeLayout(base, draft);
    if (merged.office.layout.rooms.work.bounds[3] <= bottom) break;
  }
  throw Error('업무 구역에 모든 팀원의 책상과 통로를 배치할 공간이 부족합니다.');
}
