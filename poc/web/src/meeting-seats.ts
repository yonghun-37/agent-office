import type { Manifest, Position } from './types';
import type { OfficeNavigation } from './office-layout';

/** The five authored chairs have named approaches. Seat additional roster
 * members along reachable segments in the room, closest to the table first. */
export function meetingSeats(manifest: Manifest, members: string[]): OfficeNavigation {
  const nav = manifest.office.navigation;
  const bounds = manifest.office.layout.rooms.meeting?.bounds;
  const table = manifest.office.layout.furniture.find(f=>f.id==='meeting-table');
  const missing = members.filter(id=>!nav.nodes['meeting-'+id]);
  if (!bounds || !table || !missing.length) return nav;
  const result = {...nav,nodes:{...nav.nodes},facing:{...nav.facing},edges:[...nav.edges]};
  const occupied = members.flatMap(id=>nav.nodes['meeting-'+id] ? [nav.nodes['meeting-'+id]] : []);
  const candidates: {p:Position; from:string; to:string; distance:number}[] = [];
  const [left,north,right,south] = bounds;
  for (const [from,to] of nav.edges) {
    const a = nav.nodes[from], b = nav.nodes[to];
    const steps = Math.ceil(Math.hypot(a[0]-b[0],a[2]-b[2])/.65);
    for (let i=0;i<steps;i++) {
      const t=(i+.5)/steps, x=a[0]+(b[0]-a[0])*t, z=a[2]+(b[2]-a[2])*t;
      if (x<left+.7 || x>right-1 || z<north+.7 || z>south-.7) continue;
      candidates.push({from,to,p:[x,0,z],distance:Math.hypot(x-table.position[0],z-table.position[2])});
    }
  }
  candidates.sort((a,b)=>a.distance-b.distance);
  for (const {p,from,to} of candidates) {
    if (occupied.some(other=>Math.hypot(other[0]-p[0],other[2]-p[2])<1.3)) continue;
    const key='meeting-'+missing.shift()!;
    result.nodes[key]=p;
    result.facing[key]=Math.atan2(table.position[0]-p[0],table.position[2]-p[2]);
    result.edges.push([key,from],[key,to]);
    occupied.push(p);
    if (!missing.length) break;
  }
  return result;
}
