import { equipmentLoadPort, fabPropCatalog, isHbmEquipment, propScale } from './props/catalog.ts';
import type { OhtPort } from './oht-network.ts';
import type { Bounds } from './office-layout';
import type { Manifest, Position } from './types';

export type CarrierKind = 'magazine' | 'wafer-frame-cassette';

export interface ProcessPort extends OhtPort {
  carrier: CarrierKind;
  yaw: number;
}

/** Extend the loading direction past the tool's world-aligned navigation pad. */
export function portApproach([x, y, z]: Position, nx: number, nz: number, bounds: Bounds): Position {
  const [west, north, east, south] = bounds;
  const exitX = nx > 0 ? (east + .95 - x) / nx : nx < 0 ? (west - .95 - x) / nx : Infinity;
  const exitZ = nz > 0 ? (south + .95 - z) / nz : nz < 0 ? (north - .95 - z) / nz : Infinity;
  const reach = Math.max(0, Math.min(exitX, exitZ));
  return [x + reach * nx, y, z + reach * nz];
}

/** Shelf coordinates follow the edited stocker, including its quarter turns. */
export function stockerFrame(stocker: Manifest['cleanroom']['stocker']) {
  const yaw = stocker.yaw ?? 0;
  const cos = Math.round(Math.cos(yaw) * 1e12) / 1e12;
  const sin = Math.round(Math.sin(yaw) * 1e12) / 1e12;
  const [x, y, z] = stocker.position;
  const bays = [...stocker.slots.map(slot => slot.position), stocker.generic_position];
  const along = bays.map(p => (p[0] - x) * cos - (p[2] - z) * sin);
  const lip = Math.max(...bays.map(p => (p[0] - x) * sin + (p[2] - z) * cos)) + 2.325;
  // Remove rotation round-off so quarter turns share exact routing grid coordinates.
  const snap = (coordinate: number) => Math.round(coordinate * 1e12) / 1e12;
  const point = (u: number, h: number, v: number): Position =>
    [snap(x + u*cos + v*sin), y + h, snap(z - u*sin + v*cos)];
  return { left: Math.min(...along), right: Math.max(...along), lip, point };
}

export function processPorts(spec: Manifest['cleanroom']): ProcessPort[] {
  const ports: ProcessPort[] = [];
  const stocker = spec.stocker;
  const record = spec.instruments?.find(item => item.prop.type === 'stocker');
  if (fabPropCatalog.stocker.oht && record?.oht_port !== false) {
    // The physical shelf is built from the world-space slot span, then scaled at its mount.
    const { left, point } = stockerFrame(stocker);
    const [sx,sy] = propScale(stocker.prop.params?.scale);
    const u = (left - 1.20) * sx;
    const position = point(u, 1.68 * sy, 0);
    ports.push({id: 'instrument-' + (record?.id ?? 'stocker'), position, approach: point(u - .9, 1.68 * sy, 0),
      carrier: 'magazine', yaw: stocker.yaw ?? 0});
  }
  for (const item of spec.equipment ?? []) {
    const oht = equipmentLoadPort(item.prop.type);
    if (!oht || item.oht_port === false) continue;
    const [sx,sy,sz] = propScale(item.prop.params?.scale);
    const [x,y,z] = item.position;
    const [dx,dy,dz] = oht.anchor;
    const cos = Math.cos(item.yaw ?? 0), sin = Math.sin(item.yaw ?? 0);
    const position: Position = [x + dx*sx*cos + dz*sz*sin, y + dy*sy, z - dx*sx*sin + dz*sz*cos];
    const front = oht.side === 'front';
    const nx = front ? sin : -cos, nz = front ? cos : sin;
    // Follow the physical loading direction beyond the rotated pad's world-axis bounds.
    const extentX = Math.abs(cos)*oht.halfWidth*sx + Math.abs(sin)*oht.halfDepth*sz;
    const extentZ = Math.abs(sin)*oht.halfWidth*sx + Math.abs(cos)*oht.halfDepth*sz;
    const approach = portApproach(position, nx, nz, [x-extentX, z-extentZ, x+extentX, z+extentZ]);
    const type = item.prop.type;
    const wafer = isHbmEquipment(type) || type === 'rt-wafer-prober' || type === 'rt-laser-repair'
      || type === 'pkg-back-grinder' || type === 'pkg-wafer-mounter' || type === 'pkg-dicing-saw';
    ports.push({id: item.id, position, approach, carrier: wafer ? 'wafer-frame-cassette' : 'magazine',
      yaw: (item.yaw ?? 0) - (front ? 0 : Math.PI / 2)});
  }
  return ports;
}
