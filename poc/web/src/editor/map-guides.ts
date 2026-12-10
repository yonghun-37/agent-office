import type { Cleanroom } from '../scene';
import type { PlacedItem } from './model';
import { button, el } from './dom';

export const shortcutList = [
  ['배치', '썸네일 끌기 또는 클릭 후 바닥 클릭 · 방향키 + Enter'],
  ['이동', '항목 끌기 · 방향키 0.25 m · Shift + 방향키 1 m'],
  ['자유 배치', '끄는 중 Alt/⌥ · 키보드는 X/Z 입력'],
  ['회전', 'R / Shift + R ±90° · Shift + 휠 15°'],
  ['방·설비 이름', '이름표 두 번 클릭 · 관리 화면에서 이름 입력'],
  ['여러 항목', 'Shift + 클릭 · Shift + 바닥 드래그 · 목록에서 여러 항목 선택'],
  ['복제 / 복사 / 붙여넣기', 'Ctrl/⌘ + D / C / V'],
  ['삭제', 'Delete / Backspace'],
  ['실행 취소 / 다시 실행', 'Ctrl/⌘ + Z / Shift + Ctrl/⌘ + Z'],
  ['취소 / 선택 해제', 'Esc'],
  ['메뉴 / 단축키', '오른쪽 클릭 또는 Shift + F10 / ?'],
  ['지도 이동 / 시점 회전', '빈 바닥 끌기 / 오른쪽 또는 Alt + 끌기'],
];

const ns = 'http://www.w3.org/2000/svg';
export class MapGuides {
  private outlines = document.createElementNS(ns, 'svg');
  readonly box = el('div', undefined, 'ed-selection-box');
  readonly tip = el('output', undefined, 'ed-pointer-tip');
  readonly menu = el('div', undefined, 'ed-context');
  readonly help = el('dialog', undefined, 'ed-help');
  constructor(view: HTMLElement) {
    this.outlines.classList.add('ed-outlines');
    this.outlines.setAttribute('aria-hidden','true');
    view.append(this.outlines);
    this.tip.hidden = this.box.hidden = this.menu.hidden = true;
    this.menu.setAttribute('role','group');
    this.menu.setAttribute('aria-label','선택 항목 작업');
    document.body.append(this.tip,this.box,this.menu,this.help);
    const heading=el('h2','꾸미기 단축키'), list=el('dl');
    for (const [action,keys] of shortcutList) list.append(el('dt',action),el('dd',keys));
    this.help.setAttribute('aria-label','꾸미기 단축키');
    this.help.append(heading,list,button('닫기',()=>this.help.close()));
    document.addEventListener('pointerdown',e=>{
      if (!this.menu.contains(e.target as Node)) this.menu.hidden=true;
    },true);
  }
  selection(scene: Cleanroom, rows: PlacedItem[], patches?: Record<string,{x?:number;z?:number;yaw?:number}|null>, valid=true) {
    this.outlines.replaceChildren();
    this.outlines.classList.toggle('error',!valid);
    if (!rows.length) return;
    const rect=this.outlines.getBoundingClientRect();
    for (const row of rows) {
      const patch=patches?.[row.id];
      const x=patch?.x ?? row.x, z=patch?.z ?? row.z, angle=(patch?.yaw ?? row.yaw)*Math.PI/180;
      const points=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>{
        const dx=a*row.width/2, dz=b*row.depth/2;
        const p=scene.screenPoint(x+dx*Math.cos(angle)+dz*Math.sin(angle),z-dx*Math.sin(angle)+dz*Math.cos(angle));
        return [p.x-rect.left,p.y-rect.top].join(',');
      });
      const outline=document.createElementNS(ns,'polygon');
      outline.setAttribute('points',points.join(' '));
      this.outlines.append(outline);
    }
  }
  tooltip(x:number,y:number,message:string,valid:boolean) {
    this.tip.textContent=message;
    this.tip.hidden=false;
    this.tip.dataset.valid=String(valid);
    this.tip.style.left=Math.max(4,Math.min(window.innerWidth-this.tip.offsetWidth-6,x+14))+'px';
    this.tip.style.top=Math.max(4,Math.min(window.innerHeight-this.tip.offsetHeight-6,y+16))+'px';
  }
  rectangle(x:number,y:number,ex:number,ey:number) {
    this.box.hidden=false;
    Object.assign(this.box.style,{left:Math.min(x,ex)+'px',top:Math.min(y,ey)+'px',width:Math.abs(ex-x)+'px',height:Math.abs(ey-y)+'px'});
  }
  bounce(tile:HTMLElement,x:number,y:number) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rect=tile.getBoundingClientRect(), thumb=tile.querySelector('img')?.cloneNode(true);
    if (!(thumb instanceof HTMLImageElement) || !rect.width) return;
    thumb.className='ed-returning'; thumb.setAttribute('aria-hidden','true');
    Object.assign(thumb.style,{left:x-28+'px',top:y-20+'px'});
    document.body.append(thumb);
    const animation=thumb.animate([{opacity:.85,transform:'none'},{opacity:0,transform:
      'translate('+(rect.left+rect.width/2-x)+'px,'+(rect.top+rect.height/2-y)+'px) scale(.65)'}],
      {duration:230,easing:'ease-out'});
    animation.onfinish=()=>thumb.remove();
  }
  clear() {
    this.tip.hidden=this.box.hidden=this.menu.hidden=true;
  }
}
