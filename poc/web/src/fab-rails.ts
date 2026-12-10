import { originalFabFloor, type OfficeNavigation, type Bounds } from './office-layout.ts';
import { buildOhtNetwork, OHT_HEIGHT, OHT_CLEARANCE, type OhtPort, type OhtNetwork } from './oht-network.ts';
import { ohtRoute } from './oht-fleet.ts';
import { portApproach, processPorts, stockerFrame, type ProcessPort } from './oht-ports.ts';
import { propScale } from './props/catalog.ts';
import type { Manifest, Position, Station } from './types';

// The query car carries a full-sized FOUP 1.57 m below its trolley.
// Grade separation lets it cross the lot route without borrowing a vehicle.
export const QUERY_RAIL_HEIGHT = OHT_HEIGHT + 2.3;

interface FabRails {
  ports: ProcessPort[];
  network?: OhtNetwork;
  delivery: Position[];
  dock: Position;
}

let previousPlan: { key: string; rails: FabRails } | undefined;

export function railObstacles(manifest: Manifest): OfficeNavigation['obstacles'] {
  // Walkers can enter the airlock, so its housing is absent from navigation obstacles.
  const [x,,z] = manifest.airlock.position;
  return [...manifest.office.navigation.obstacles, { id: 'airlock-housing',
    bounds: [x - 2.025, z - 1.52, x + 2.025, z + 1.52] }];
}

export function planFabRails(fab: Manifest['cleanroom'], station: Station,
                             obstacles: OfficeNavigation['obstacles']): FabRails {
  const terminal = fab.instruments?.find(item => item.spot === station.spot);
  const [x,y,z] = station.position ?? terminal?.position ?? fab.query_tool.position;
  const yaw = station.yaw ?? terminal?.yaw ?? 0;
  const [,sy,sz] = propScale((station.prop.params ?? terminal?.prop.params)?.scale);
  const front = (offset: number): Position => [
    x + Math.sin(yaw) * offset * sz, y + .96 * sy, z + Math.cos(yaw) * offset * sz,
  ];
  const dock = front(1.20);
  if (fab.oht_path && !fab.oht_auto) return { delivery: fab.oht_path, ports: [], dock };

  const bounds = fab.bounds ?? originalFabFloor;
  const { left, right, lip, point } = stockerFrame(fab.stocker);
  const start = point(left, 0, lip), end = point(right, 0, lip);
  const west = Math.min(start[0], end[0]), east = Math.max(start[0], end[0]);
  const north = Math.min(start[2], end[2]), south = Math.max(start[2], end[2]);
  const c = OHT_CLEARANCE;
  if (west - c < bounds[0] || east + c > bounds[2] || north - c < bounds[1] || south + c > bounds[3]) {
    throw new Error('Stocker pickup lane extends outside the cleanroom');
  }
  const obstruction = obstacles.find(({ bounds: [l,t,r,b] }) =>
    west - c <= r && east + c >= l && north - c <= b && south + c >= t);
  if (obstruction) throw new Error('Stocker pickup lane blocked by ' + obstruction.id);
  const shelf: OhtPort = { id: 'query-pickup', position: end, approach: point(right, 0, lip + .9) };
  const terminalId = 'instrument-' + (terminal?.id ?? station.id);
  const pad = obstacles.find(o => o.id === terminalId);
  const approach = pad ? portApproach(dock, Math.sin(yaw), Math.cos(yaw), pad.bounds) : front(3.25);
  const consolePort: OhtPort = { id: terminalId, position: dock, approach };

  // At the two lifts the query carrier passes through the process rail height.
  const lifts: Bounds[] = [[west - .6, north - .6, east + .6, south + .6],
    [dock[0] - .6, dock[2] - .6, dock[0] + .6, dock[2] + .6]];
  const ports = processPorts(fab);
  // The routing grid clips padded obstacles against the inset fab floor. After
  // cancelling that common clearance, only footprints touching the floor remain.
  const fabObstacles = obstacles.filter(({bounds: [l,t,r,b]}) =>
    r >= bounds[0] && b >= bounds[1] && l <= bounds[2] && t <= bounds[3]);
  // Compare geometry by value: editor merges replace objects, and live callers
  // can also modify the same manifest in place. Retain just the last successful plan.
  const key = JSON.stringify([bounds, start, shelf, consolePort, ports, fabObstacles]);
  if (previousPlan?.key === key) return structuredClone(previousPlan.rails);
  const processObstacles = [...fabObstacles, ...lifts.map((bounds, i) => ({ id: 'query-lift-' + i, bounds }))];
  // Every route must reach its dock approach. Reject an obstructed approach before
  // constructing either network, especially while searching nearby placements.
  for (const {id, approach: [x,,z]} of ports) {
    if (x < bounds[0] + c || z < bounds[1] + c || x > bounds[2] - c || z > bounds[3] - c ||
        processObstacles.some(({bounds: [l,t,r,b]}) => x >= l-c && x <= r+c && z >= t-c && z <= b+c))
      throw new Error('No clear OHT route to ' + id);
  }
  const service = buildOhtNetwork([shelf, consolePort], bounds, fabObstacles);
  const path = ohtRoute(service, shelf.id, consolePort.id);
  if (!path.length) throw new Error('No clear OHT route from stocker to query terminal');
  const delivery: Position[] = [[start[0], QUERY_RAIL_HEIGHT, start[2]],
    ...path.map(([x,,z]): Position => [x, QUERY_RAIL_HEIGHT, z])];
  const network = buildOhtNetwork(ports, bounds, processObstacles);
  for (const port of ports) {
    if (!ohtRoute(network, ports[0].id, port.id).length) {
      throw new Error('No clear OHT route to ' + port.id);
    }
  }
  if (ports.length && network.links.length !== ports.length - 1) {
    throw new Error('No connected set of neighbouring OHT ports');
  }
  const rails = { ports, network, delivery, dock };
  previousPlan = { key, rails: structuredClone(rails) };
  return rails;
}
