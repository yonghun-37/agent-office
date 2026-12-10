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

export function processPorts(spec: Manifest['cleanroom']): ProcessPort[] {
  const ports: ProcessPort[] = [];
  const stocker = spec.stocker;
  const record = spec.instruments?.find(item => item.prop.type === 'stocker');
  if (fabPropCatalog.stocker.oht && record?.oht_port !== false) {
    // The physical shelf is built from the world-space slot span, then scaled at its mount.
    const [x,y,z] = stocker.position;
    const [sx,sy] = propScale(stocker.prop.params?.scale);
    const left = Math.min(...stocker.slots.map(slot => slot.position[0]));
    const position: Position = [x + (left - x - 1.20) * sx, y + 1.68 * sy, z];
    ports.push({id: 'instrument-' + (record?.id ?? 'stocker'), position, approach: [position[0] - .9, position[1], z],
      carrier: 'magazine', yaw: 0});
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
    const wafer = isHbmEquipment(type) || type === 'pkg-back-grinder' || type === 'pkg-wafer-mounter' || type === 'pkg-dicing-saw';
    ports.push({id: item.id, position, approach, carrier: wafer ? 'wafer-frame-cassette' : 'magazine',
      yaw: (item.yaw ?? 0) - (front ? 0 : Math.PI / 2)});
  }
  return ports;
}
