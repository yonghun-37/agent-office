import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {placedItems, emptyOverlay, validateLayout, mergeLayout} from '../src/editor/model.ts';
import * as op from '../src/editor/interaction.ts';
import {resolveSceneTask} from '../src/editor/scene-activities.ts';
import {planFabRails, railObstacles} from '../src/fab-rails.ts';
import {OfficePaths} from '../src/office-motion.ts';

const base = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
const draft = {
  version: 1, sizes: {office: {width: 44, depth: 29.08}},
  items: {a: {type: 'officeChair', x: -39, z: 2}, b: {type: 'officeChair', x: -39, z: 7}},
};
const rows = placedItems(base, draft).filter(i => ['a', 'b'].includes(i.id));

test('a drag uses the last preview, discards blocked drops, and cannot commit after cancellation', () => {
  const start = op.beginDrag({x: -39, z: 2});
  assert.equal(op.finishDrag(start), null);
  const valid = op.previewDrag(start, draft, null);
  assert.equal(op.finishDrag(valid), draft);
  const blocked = op.previewDrag(valid, draft, '경계와 겹칩니다');
  assert.equal(op.finishDrag(blocked), null);
  const cancelled = op.cancelDrag(valid);
  assert.equal(op.finishDrag(op.previewDrag(cancelled, draft, null)), null);
  assert.equal(op.snapCoordinate(1.39), 1.5);
  assert.equal(op.snapCoordinate(-1.13), -1.25);
  assert.equal(op.snapCoordinate(1.391, true), 1.391);
});

test('click and additive box selection keep unique IDs and Shift-click toggles membership', () => {
  assert.deepEqual(op.toggleSelection(['a'], 'b', false), ['b']);
  assert.deepEqual(op.toggleSelection(['a'], 'b', true), ['a','b']);
  assert.deepEqual(op.toggleSelection(['a','b'], 'a', true), ['b']);
  assert.deepEqual(op.extendSelection(['a'], ['a','b','c','b']), ['a','b','c']);
});

test('a free group move preserves separation and a 15° rotation preserves its center and radius', () => {
  const next = op.moveSelection(draft, rows, .113, -.07);
  assert.equal(next.items.a.x, -38.887);
  assert.equal(next.items.b.z - next.items.a.z, 5);
  assert.equal(draft.items.a.x, -39);
  assert.equal(validateLayout(base, next), null);
  const rotated = op.rotateSelection(next, placedItems(base,next).filter(i=>i.id==='a'||i.id==='b'), 15);
  assert.equal(validateLayout(base,rotated), null);
  const pair = placedItems(base,rotated).filter(i=>i.id==='a'||i.id==='b');
  assert.ok(Math.abs(pair[0].yaw-15)<1e-8);
  assert.ok(Math.abs(Math.hypot(pair[0].x-pair[1].x,pair[0].z-pair[1].z)-5)<1e-8);
  assert.ok(Math.abs(op.selectionCenter(pair).z - 4.43)<1e-8);
  const oblique = placedItems(base, emptyOverlay()).find(i=>i.yaw>5 && i.yaw<30);
  assert.ok(Math.abs(op.rotateSelection(emptyOverlay(),[oblique],15).items[oblique.id].yaw - (oblique.yaw+15))<1e-8);
});

test('group deletion checks all protections before committing, including occupied extra desks', () => {
  const assigned = {...draft, items:{...draft.items, extra:{type:'desk',x:-39,z:12,desk_owner:'alpha'}}};
  for (const [id, reason] of [['airlock', /에어락/], ['instrument-stocker', /스토커/],
      ['desk-leader', /책상/], ['resource-catalog', /작업/], ['extra', /책상/]]) {
    assert.throws(()=>op.deleteSelection(base,assigned,['a',id]), reason);
    assert.ok(assigned.items.a);
  }
  assert.throws(()=>op.deleteSelection(base,draft,['a','b'],new Set(['b'])), /사용|배정/);
  const removed = op.deleteSelection(base,draft,['a','archive-files']);
  assert.equal(removed.items.a, undefined);
  assert.equal(removed.items['archive-files'], null);
  assert.equal(validateLayout(base,removed), null);
});

test('paste anchors a clipboard snapshot at the cursor and duplicate finds the nearest available grid location', () => {
  const snapshot = op.copySelection(rows);
  assert.notEqual(snapshot[0],rows[0]);
  const pasted = op.pasteSelection(base,draft,snapshot,{x:-42,z:5});
  const pair = placedItems(base,pasted.overlay).filter(i=>pasted.ids.includes(i.id));
  assert.deepEqual(op.selectionCenter(pair),{x:-42,z:5});
  assert.equal(pair[1].z-pair[0].z,5);
  assert.throws(()=>op.pasteSelection(base,draft,snapshot,{x:500,z:500}),/경계/);
  const copy = op.pasteSelection(base,draft,[rows[0]]);
  const item = placedItems(base,copy.overlay).find(i=>i.id===copy.ids[0]);
  assert.equal(validateLayout(base,copy.overlay),null);
  assert.ok(Math.hypot(item.x-rows[0].x,item.z-rows[0].z)<=2);
  assert.equal(draft.items[copy.ids[0]], undefined);
  const removed = op.deleteSelection(base,copy.overlay,copy.ids);
  const replacement = op.pasteSelection(base,removed,[rows[0]],{x:item.x,z:item.z});
  assert.notEqual(replacement.ids[0],copy.ids[0], 'a new prop must not inherit a deleted prop’s direct activity binding');
  const custom = op.pasteSelection(base,draft,[{...rows[0],id:'3F / 개인 의자'}],{x:-42,z:5});
  assert.match(custom.ids[0],/^[a-z][a-z0-9-]{0,95}$/);
});

test('copied process equipment keeps its tour flag, color, station and link to the copied analysis instrument', () => {
  const equipment = {version:1,sizes:{cleanroom:{width:65,depth:90}},items:{
    'my-sampler':{type:'sampler', x:54,z:15},
    'my-bonder':{type:'pkg-wire-bonder', x:54,z:25, linked_instrument:'my-sampler', visitable:false, color:'#123456', station:'catalog', label:'와이어 셀'},
  }};
  const assets = placedItems(base,equipment).filter(i=>Object.hasOwn(equipment.items,i.id));
  const copy = op.pasteSelection(base,equipment,op.copySelection(assets),{x:61,z:20});
  const world = mergeLayout(base,copy.overlay);
  const machine = world.cleanroom.equipment.find(i=>copy.ids.includes(i.id));
  assert.ok(world.cleanroom.instruments.some(i=>copy.ids.includes(i.id) && i.id===machine.linked_instrument));
  assert.equal(machine.visitable,false);
  assert.equal(machine.label,'와이어 셀');
  assert.equal(copy.overlay.items[machine.id].label,'와이어 셀');
  assert.equal(copy.overlay.items[machine.id].color,'#123456');
  assert.equal(copy.overlay.items[machine.id].station,'catalog');
  assert.ok(world.office.navigation.nodes[machine.spot]);
});

test('typing and composition suppress shortcuts and modified keys produce one scoped intent', () => {
  const key = (key, opts={})=>op.shortcutIntent({key,...opts});
  for (const target of [{closest:()=>({})}, {isContentEditable:true}])
    for (const name of ['Backspace','Delete','r','ArrowLeft','z','?']) assert.equal(key(name,{target}),null);
  assert.equal(key('r',{isComposing:true}),null);
  assert.equal(key('d',{altKey:true,ctrlKey:true}),null);
  assert.deepEqual(key('Escape',{altKey:true}),{type:'cancel'});
  assert.equal(key('Escape',{altKey:true,target:{isContentEditable:true}}),null);
  for (const [k,mod,type] of [['z',{ctrlKey:true},'undo'],['Z',{metaKey:true,shiftKey:true},'redo'],
    ['D',{metaKey:true},'duplicate'],['c',{ctrlKey:true},'copy'],['v',{metaKey:true},'paste'],
    ['Backspace',{},'delete'],['Delete',{},'delete'],['Escape',{},'cancel'],['?',{shiftKey:true},'help']])
    assert.deepEqual(key(k,mod),{type});
  assert.deepEqual(key('R',{shiftKey:true}),{type:'rotate',degrees:-90});
  assert.deepEqual(key('r'),{type:'rotate',degrees:90});
  assert.deepEqual(key('ArrowDown',{shiftKey:true}),{type:'nudge',dx:0,dz:1});
  assert.deepEqual(key('ArrowLeft'),{type:'nudge',dx:-.25,dz:0});
});


test('drag commit and group deletion update routes, obstacles, OHT and live activity pools; undo restores the same IDs', () => {
  const initial = {...draft,items:{...draft.items,'desk-leader':{desk_owner:'captain'}}};
  const source = placedItems(base,initial).find(i=>i.id==='pkg-wire-bonder');
  const moved = op.moveSelection(initial,[source],1.2,0);
  const committed = op.finishDrag(op.previewDrag(op.beginDrag(source),moved,validateLayout(base,moved)));
  assert.ok(committed);
  const group = ['pkg-wire-bonder','a'];
  const removed = op.deleteSelection(base,committed,group);
  const task = {id:'call',member:{id:'query'},event:{run_id:'test',tool_kind:'sql'},
    station:base.stations.find(s=>s.id==='terminal'),zone:'terminal'};
  const activity = {id:'inspect',label:'검사',zone:'cleanroom',places:['tag:pkg']};
  for (const [overlay,present] of [[committed,true],[removed,false],[committed,true]]) {
    const world = mergeLayout(base,overlay), rows = placedItems(base,overlay);
    const nav = world.office.navigation;
    const route = resolveSceneTask(task,world,rows,[activity],'inspect');
    assert.equal(route.station.fab_pool.includes(source.id),present);
    const binding = resolveSceneTask(task,world,rows,[{...activity,places:[source.id]}],'inspect');
    const rails = planFabRails(world.cleanroom,task.station,railObstacles(world));
    assert.equal(rails.ports.some(p=>p.id===source.id),present);
    assert.equal(nav.obstacles.some(b=>b.id===source.id),present);
    assert.equal(nav.obstacles.some(b=>b.id==='a'),present);
    if (present) {
      assert.deepEqual(binding.station.fab_pool,[source.id]);
      assert.equal(world.cleanroom.equipment.find(i=>i.id===source.id).position[0],32);
      assert.ok(new OfficePaths(nav).route('airlock-entry',source.spot).length);
      assert.ok(rails.network.nodes.some(n=>n.port===source.id));
    } else {
      assert.equal(binding.workSpot,'home-query');
      assert.equal(nav.nodes[source.spot],undefined);
    }
    assert.equal(world.team.members.find(m=>m.id==='leader').desk_owner,'captain');
  }
});

test('copied desks release ownership, distinct direct activity IDs survive a multiple paste, and IDs stay within schema limits', () => {
  const id = 'a'.repeat(96);
  const edited = {...draft, items:{[id]:{type:'workstation', x:-39, z:7, desk_owner:'captain'}}};
  const desk = placedItems(base,edited).find(i=>i.id===id);
  const one = op.pasteSelection(base,edited,[desk],{x:-39,z:2});
  const two = op.pasteSelection(base,one.overlay,[desk],{x:-39,z:12});
  const pastedIds = new Set([...one.ids,...two.ids]);
  assert.equal(pastedIds.size,2);
  for (const added of pastedIds) {
    assert.match(added,/^[a-z][a-z0-9-]{0,95}$/);
    assert.equal(two.overlay.items[added].desk_owner,undefined);
  }
  const items = placedItems(base,two.overlay), world = mergeLayout(base,two.overlay);
  assert.equal(world.office.layout.furniture.find(i=>i.id===id).desk_owner,'captain');
  const task = {id:'call',member:{id:'query'},event:{run_id:'test',tool_kind:'sql'}};
  const binding = {id:'draft',zone:'office',label:'작성',places:[id]};
  assert.equal(resolveSceneTask(task,world,items,[binding],'draft').station.spot,desk.spot);
});
