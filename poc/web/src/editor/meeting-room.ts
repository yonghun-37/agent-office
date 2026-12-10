import type {Manifest, Position} from '../types';
import type {Bounds} from '../office-layout';
import type {Overlay} from './model';

/** Refit the authored furniture before applying user item overrides. A saved
 * custom position therefore remains absolute, including after another resize. */
export function fitMeetingFurniture(base:Manifest, overlay:Overlay):Manifest {
  const old = base.office.layout.rooms.meeting?.bounds;
  const edit = overlay.rooms?.meeting;
  if (!old || !edit || old.every((n,i)=>n===edit.bounds[i])) return base;
  const b = edit.bounds;
  const m = structuredClone(base), nav = m.office.navigation;
  const sx = (b[2]-b[0])/(old[2]-old[0]), sz = (b[3]-b[1])/(old[3]-old[1]);
  const tx = edit.scaleTable ? Math.max(1,Math.min(sx,2)) : 1;
  const tz = edit.scaleTable ? Math.max(1,Math.min(sz,2)) : 1;
  const project = ([x,y,z]:Position):Position=>[b[0]+(x-old[0])*sx,y,b[1]+(z-old[1])*sz];
  const table = m.office.layout.furniture.find(f=>f.id==='meeting-table');
  if (!table) return base;
  const origin = [...table.position] as Position, centre = project(origin);
  const nearTable = ([x,y,z]:Position):Position=>[centre[0]+(x-origin[0])*tx,y,centre[2]+(z-origin[2])*tz];
  for (const f of m.office.layout.furniture) {
    const p = f.position;
    if (p[0]<old[0] || p[0]>old[2] || p[2]<old[1] || p[2]>old[3]) continue;
    const next = project(p);
    // Wall-mounted pieces keep their setback as the wall moves.
    if (p[2]-old[1]<1) next[2]=b[1]+p[2]-old[1];
    const dx = next[0]-p[0], dz = next[2]-p[2];
    const block = nav.obstacles.find(o=>o.id===f.id);
    if (block) block.bounds = block.bounds.map((v,i)=>{
      const axis = i%2===0 ? 0 : 2;
      const factor = f===table ? axis===0 ? tx : tz : 1;
      return p[axis]+(v-p[axis])*factor+(axis===0 ? dx : dz);
    }) as Bounds;
    if (f===table && edit.scaleTable) {
      const params = f.prop.params ??= {};
      const sc = params.scale ?? 1;
      const [x,y,z] = typeof sc==='number' ? [sc,sc,sc] : sc;
      params.scale = [x*tx,y,z*tz];
    }
    f.position = next;
  }
  for (const [id,p] of Object.entries(nav.nodes)) {
    if (id.startsWith('meeting-') && id!=='meeting-door') nav.nodes[id]=nearTable(p);
  }
  for (const chair of nav.obstacles.filter(o=>o.id.startsWith('meeting-rear-chair-'))) {
    const [l,n,r,s] = chair.bounds, x=(l+r)/2,z=(n+s)/2;
    const [nx,,nz]=nearTable([x,0,z]);
    chair.bounds=[l+nx-x,n+nz-z,r+nx-x,s+nz-z];
  }
  return m;
}
