import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { OfficePaths } from '../src/office-motion.ts';

const base = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
import * as model from '../src/editor/model.ts';
import { sceneLabelFields, renameSceneFields } from '../src/editor/scene-labels.ts';
import { planFabRails, railObstacles } from '../src/fab-rails.ts';
import { OhtFleet } from '../src/oht-fleet.ts';
import { hbmEquipment } from '../src/props/catalog.ts';
const rails = m => planFabRails(m.cleanroom, m.stations.find(s => s.id === 'terminal'), railObstacles(m));
const overlay = (items, extra) => ({ version: 1, items, ...extra });

test('all catalog families are available and shipped place destinations connect to the airlock', () => {
  assert.equal(typeof model.catalog, 'function');
  const types = model.catalog(base).map((item) => item.type);
  for (const type of [
    'officeChair',
    'workstation',
    'kiosk',
    'plant',
    'staffLockers',
    'sofa',
    'validation',
    'pkg-die-bonder',
  ]) {
    assert(types.includes(type), type);
  }
  const empty = model.emptyOverlay();
  assert.equal(model.validateLayout(base, empty), null);
  const nav = model.mergeLayout(base, empty).office.navigation;
  const graph = new OfficePaths(nav);
  for (const item of model.placedItems(base, empty)) {
    assert(graph.route(item.spot, 'airlock-entry').length > 0, item.id);
  }
});

test('adding and rotating a PKG machine updates its pad, graph, palette and link', () => {
  const input = overlay({
    'new-machine': {
      type: 'pkg-die-bonder',
      x: 41,
      z: -7,
      yaw: 90,
      color: '#112233',
      accent: '#abcdef',
      linked_instrument: 'sampler',
      visitable: false,
    },
  });
  assert.equal(model.validateLayout(base, input), null);
  const manifest = model.mergeLayout(base, input);
  const machine = manifest.cleanroom.equipment.at(-1);
  assert.equal(machine.id, 'new-machine');
  assert.equal(machine.yaw, Math.PI / 2);
  assert.equal(machine.linked_instrument, 'sampler');
  assert.equal(machine.visitable, false);
  assert.equal(machine.prop.params.colors['#e8f0eb'], '#112233');
  assert.equal(machine.prop.params.accent, '#abcdef');
  const nav = manifest.office.navigation;
  assert(nav.nodes[machine.spot][0] > 43);
  assert(new OfficePaths(nav).route('fab-entry', machine.spot).length);
  assert(base.cleanroom.equipment.every((item) => item.id !== 'new-machine'));
});

test('office desk rotation and movement move the home seat, chair obstacle, facing and actor route', () => {
  const input = overlay({ 'desk-query': { x: -13, z: 13, yaw: 180 } });
  assert.equal(model.validateLayout(base, input), null);
  const manifest = model.mergeLayout(base, input);
  assert.deepEqual(manifest.team.members.find((x) => x.id === 'query').desk, [-13, 0, 13]);
  assert.equal(manifest.office.layout.deskYaw.query, Math.PI);
  const nav = manifest.office.navigation;
  assert(nav.nodes['home-query'][2] < 13);
  assert(new OfficePaths(nav).route('home-query', 'meeting-query').length);
  assert(nav.obstacles.find((x) => x.id === 'home-query-chair-back').bounds[1] > 10);
});

test('desk ownership can be transferred and reset without dropping other layout edits', () => {
  const saved = overlay({
    'desk-query': { desk_owner: 'agent_8', color: '#112233' },
    'desk-leader': { desk_owner: 'lead' },
  });
  const moved = model.setDeskOwner(saved, 'desk-leader', 'agent_8');
  assert.deepEqual(moved.items['desk-query'], {color: '#112233'});
  assert.equal(saved.items['desk-query'].desk_owner, 'agent_8');
  assert.equal(model.validateLayout(base, moved), null);
  assert.equal(model.mergeLayout(base, moved).team.members.find(m => m.id === 'leader').desk_owner, 'agent_8');
  assert.equal(model.placedItems(base, moved).find(i => i.id === 'desk-leader').desk_owner, 'agent_8');
  assert.equal(model.setDeskOwner(moved, 'desk-leader', '').items['desk-leader'], undefined);
  for (const items of [
    {'desk-query': {desk_owner: 'a'}, 'desk-leader': {desk_owner: 'a'}},
    {'archive-files': {desk_owner: 'a'}}, {'desk-query': {desk_owner: ''}},
  ]) assert.equal(typeof model.validateLayout(base, overlay(items)), 'string');
});

test('invalid imports, gate obstruction, overlapping furniture and unsafe deletion refuse the edit', () => {
  for (const invalid of [
    null,
    {},
    overlay({ bad: { type: 'not-real', x: -5, z: 12 } }),
    overlay({ bad: { type: 'plant', x: '-5.1', z: 12 } }),
    overlay({ bad: { type: 'plant', x: -14.5, z: -12.75 } }),
    overlay({ bad: { type: 'meetingTable', x: -2, z: 4 } }),
    overlay({ 'desk-query': null }),
    overlay({ 'instrument-terminal': null }),
    overlay({ 'pkg-xray-aoi': { linked_instrument: 'missing' } }),
  ]) {
    assert.equal(typeof model.validateLayout(base, invalid), 'string');
  }
});

test('custom room walls leave a walkable opening to the rest of the office', () => {
  const room = { label: '장비실', bounds: [-19, -22, -12, -16], finish: 'tile' };
  const extra = { sizes: { office: { width: 31.65, depth: 50 } }, rooms: { annex: room } };
  const input = overlay({ chair: { type: 'officeChair', x: -16, z: -19 } }, extra);
  assert.equal(model.validateLayout(base, input), null);
  const m = model.mergeLayout(base, input);
  assert.deepEqual(m.office.layout.rooms.annex, room);
  assert(m.office.layout.walls.some((wall) => wall.id.includes('annex')));
  assert.deepEqual(model.floorBounds(base, input, 'office'), [-31.65, -24.41, 0, 25.59]);
  assert(new OfficePaths(m.office.navigation).route('airlock-entry', model.itemSpotId('chair')).length);
});

test('shrinking across a machine requires explicit relocation to a valid snapped position', () => {
  const input = overlay({}, { sizes: { cleanroom: { width: 46, depth: base.cleanroom.bounds[3] - base.cleanroom.bounds[1] } } });
  assert.equal(typeof model.validateLayout(base, input), 'string');
  const resolved = model.relocateOverflow(base, input);
  assert(resolved);
  assert.equal(model.validateLayout(base, resolved), null);
  assert(resolved.items['pkg-laser-marker']);
  assert.equal(Object.keys(input.items).length, 0);
});

test('turning the stocker carries its pickups, carrier homes and operator stand with it', () => {
  const edit = overlay({ 'instrument-stocker': { x: 42, z: -2, yaw: 90 } });
  assert.equal(model.validateLayout(base, edit), null);
  const m = model.mergeLayout(base, edit);
  assert.equal(m.cleanroom.stocker.yaw, Math.PI / 2);
  assert.equal(m.cleanroom.stocker.slots[0].position[0], 42);
  assert(Math.abs(m.cleanroom.stocker.slots[0].position[2] - 5.1) < 1e-9);
  assert(Math.abs(rails(m).delivery[0][0] - 44.325) < 1e-9);
  assert(m.office.navigation.nodes['fab-stocker'][0] > 42);
});

test('rename preserves perimeter coordinates inherited from a resized floor', () => {
  const size = { office: { width: 38, depth: 29.08 } };
  const expanded = model.mergeLayout(base, overlay({}, { sizes: size }));
  const room = { ...expanded.office.layout.rooms.lounge, label: '스태프 휴게실' };
  const draft = overlay({}, { sizes: size, rooms: { lounge: room } });
  assert.equal(model.validateLayout(base, draft), null);
  assert.deepEqual(model.mergeLayout(base, draft).office.layout.rooms.lounge, room);
});

test('repeated new instrument, station and chair placements survive runtime manifest validation', async () => {
  const { validateManifest } = await import('../src/manifest.ts');
  const schema = JSON.parse(readFileSync(new URL('../public/manifest.schema.json', import.meta.url)));
  const draft = overlay(
    {
      'more-queries': { type: 'validation', x: 42, z: -8, yaw: 90 },
      'second-bonder': { type: 'pkg-wire-bonder', x: 35, z: -8, linked_instrument: 'more-queries' },
      'second-shelf': { type: 'catalogShelf', x: -37, z: 1 },
      'loose-chair': { type: 'officeChair', x: -39, z: 7 },
      'loose-desk': { type: 'workstation', x: -39, z: 12 },
    },
    { sizes: { office: { width: 44, depth: 29.08 } } },
  );
  assert.equal(model.validateLayout(base, draft), null);
  const m = model.mergeLayout(base, draft);
  assert.equal(validateManifest(m, schema), m);
  assert(m.office.layout.furniture.some((item) => item.prop.params?.asset === '/assets/office-chair.glb'));
  assert.equal(m.cleanroom.equipment.at(-1).linked_instrument, 'more-queries');
  assert(m.stations.find((s) => s.id === 'second-shelf'));
  assert(m.stations.find((s) => s.id === 'catalog'));
});

test('a plant that clears the desk and chair still cannot block the assigned seat', () => {
  const draft = overlay({ 'aisle-plant': { type: 'plant', x: -17.25, z: 1.75 } });
  assert.match(model.validateLayout(base, draft), /home-steward/);
});

test('office shrink can relocate a fixture clipped only by the new perimeter wall', () => {
  const draft = overlay({}, { sizes: { office: { width: 31.5, depth: 29.08 } } });
  assert.match(model.validateLayout(base, draft), /meeting-chart/);
  const relocated = model.relocateOverflow(base, draft);
  assert(relocated);
  assert(relocated.items['meeting-chart']);
  assert.equal(model.validateLayout(base, relocated), null);
  assert.deepEqual(model.mergeLayout(base, relocated).airlock.position, base.airlock.position);
});

test('deleting an authored room removes its wall obstacles without removing team destinations', () => {
  const m = model.mergeLayout(base, overlay({}, { rooms: { meeting: null } }));
  assert(!m.office.layout.rooms.meeting);
  assert(!m.office.layout.walls.some((w) => w.id === 'meeting-front'));
  assert(!m.office.navigation.obstacles.some((w) => w.id === 'meeting-front'));
  assert(new OfficePaths(m.office.navigation).route('home-leader', 'meeting-leader').length);
});

test('dragging a previously open room boundary generates matching walls and walkable door', () => {
  const work = structuredClone(base.office.layout.rooms.work);
  work.bounds[3] = 14.5;
  const m = model.mergeLayout(base, overlay({}, { rooms: { work } }));
  const added = m.office.layout.walls.filter((w) => w.id.startsWith('room-work-south'));
  assert.equal(added.length, 2);
  assert(added.some((w) => w.bounds[3] === 14.5));
  for (const wall of added)
    assert.deepEqual(m.office.navigation.obstacles.find((o) => o.id === wall.id).bounds, wall.bounds);
  assert(new OfficePaths(m.office.navigation).route('home-leader', 'airlock-entry').length > 0);
});

test('different configured GLBs remain separate catalog choices and retain their model path', () => {
  const custom = structuredClone(base);
  const records = custom.office.layout.furniture;
  records.find((f) => f.id === 'plant-1').prop = { type: 'glb', params: { asset: '/models/tree.glb' } };
  records.find((f) => f.id === 'plant-2').prop = { type: 'glb', params: { asset: '/models/fern.glb' } };
  const trees = model.catalog(custom).filter((c) => c.asset?.startsWith('/models/'));
  assert.equal(trees.length, 2);
  assert.notEqual(trees[0].type, trees[1].type);
  const input = overlay({ fern: { type: trees[1].type, x: -13, z: 13 } });
  assert.equal(
    model.mergeLayout(custom, input).office.layout.furniture.at(-1).prop.params.asset,
    '/models/fern.glb',
  );
});

test('two added rooms cannot overlap even within an expanded open floor', () => {
  const room = (bounds) => ({ label: '휴게실', bounds, finish: 'tile' });
  const draft = overlay(
    {},
    {
      sizes: { office: { width: 31.65, depth: 65 } },
      rooms: {
        annex: room([-19, -29, -7, -20]),
        duplicate: room([-17, -27, -10, -21]),
      },
    },
  );
  assert.match(model.validateLayout(base, draft), /방.*겹/);
});

test('a legacy team member may use the layout without optional meeting or lounge destinations', () => {
  const custom = structuredClone(base);
  custom.team.members.push({ ...custom.team.members[0], id: 'extra', label: '보조', desk: [-13, 0, 13] });
  custom.office.navigation.nodes['home-extra'] = [-13, 0, 14.5];
  custom.office.navigation.edges.push(['home-extra', 'east-front']);
  assert.equal(model.validateLayout(custom, model.emptyOverlay()), null);
});

test('added desk and workstation chairs have matching seated approaches and rear footprints', () => {
  const draft = overlay(
    {
      'loose-workstation': { type: 'workstation', x: -39, z: 10, yaw: 90 },
      'loose-basic-desk': { type: 'desk', x: -39, z: 2, yaw: 0 },
    },
    { sizes: { office: { width: 44, depth: 29.08 } } },
  );
  const m = model.mergeLayout(base, draft),
    nav = m.office.navigation;
  for (const id of ['loose-workstation', 'loose-basic-desk']) {
    const spot = model.itemSpotId(id);
    assert(nav.obstacles.find((o) => o.id === spot + '-chair-back'));
    assert(nav.nodes[spot]);
    assert.equal(typeof nav.facing[spot], 'number');
  }
});

test('expanded perimeter keeps glass partitions joined to the outer walls', () => {
  const draft = overlay({}, { sizes: { office: { width: 38, depth: 35 } } });
  const m = model.mergeLayout(base, draft);
  const walls = m.office.layout.walls;
  assert(walls.find((w) => w.id === 'meeting-front').bounds[0] < -37.5);
  assert(walls.find((w) => w.id === 'meeting-east-north').bounds[1] < -16);
  assert(walls.find((w) => w.id === 'lounge-east-south').bounds[3] > 17);
});

test('shrinking an open archive cannot strand an operator beyond its wall', () => {
  const archive = structuredClone(base.office.layout.rooms.archive);
  archive.bounds[3] = -10;
  assert.match(model.validateLayout(base, overlay({}, { rooms: { archive } })), /작업 지점|겹칩니다/);
});

test('a custom base without editable operator access remains available to live viewers', async () => {
  const { initialViewerLayout } = await import('../src/editor/store.ts');
  const custom = structuredClone(base);
  // A company-provided manifest can put a decorative prop on a ledge outside the walking floor.
  custom.office.layout.furniture.push({
    id: 'company-sign',
    prop: { type: 'wallMonitor' },
    position: [-42, 2, 0],
    yaw: 0,
  });
  const saved = { overlay: model.emptyOverlay(), etag: null, editable: true };
  const result = initialViewerLayout(custom, saved);
  assert.equal(result.manifest, custom);
  assert.equal(result.editorAvailable, false);
  assert.match(result.issue, /company-sign/);
});

test('a saved layout without a work room stays editable and explains the missing automatic desks', async () => {
  const { initialViewerLayout } = await import('../src/editor/store.ts');
  const saved = { overlay: overlay({}, {rooms: {work: null}}), etag: null, editable: true };
  const roster = { agents: Array.from({length: 8}, (_, i) => ({name: 'agent-' + i})) };
  const viewer = initialViewerLayout(base, saved, roster);
  assert.equal(viewer.editorAvailable, true);
  assert.equal(viewer.manifest.office.layout.rooms.work, undefined);
  assert.match(viewer.issue, /업무 구역/);
  assert.deepEqual(viewer.overlay, saved.overlay);
});

test('renamed rooms keep their perimeter attachment on the next floor resize', async () => {
  const { resizeFloor } = await import('../src/editor/rooms.ts');
  const draft = overlay({}, { sizes: { office: { width: 40, depth: 29.08 } } });
  const room = model.mergeLayout(base, draft).office.layout.rooms.lounge;
  draft.rooms = { lounge: { ...room, label: '휴게 공간' } };
  const smaller = resizeFloor(base, draft, 'office', { width: 39, depth: 29.08 });
  const result = model.mergeLayout(base, smaller);
  assert.equal(result.office.layout.rooms.lounge.label, '휴게 공간');
  assert.equal(result.office.layout.rooms.lounge.bounds[0], room.bounds[0] + 1);
});

test('catalog exposes HBM and PKG port flags and tags and excludes the two transport carriers', () => {
  const choices = model.catalog(base);
  for (const [type, spec] of Object.entries(hbmEquipment)) {
    const item = choices.find(c => c.type === type);
    assert.ok(item.addable);
    assert.equal(item.tag, spec.tag);
    assert.equal(item.oht, spec.oht);
  }
  for (const item of choices.filter(c => c.type.startsWith('pkg-'))) {
    assert.equal(item.tag, 'tag:pkg');
    assert.equal(item.oht, item.type !== 'pkg-xray-aoi');
  }
  for (const name of ['magazine', 'wafer-frame-cassette']) {
    assert.ok(!choices.some(c => c.type.endsWith(name)));
    assert.match(model.validateLayout(base, overlay({ lot: {type: name, x: 10, z: 32} })), /유형/);
  }
});

test('editing below an overhead rail rebuilds docks and keeps the fleet on the resized fab network', () => {
  const old = rails(base);
  const edits = { 'new-hbm': { type: 'hbm-tc-bonder', x: 10, z: 32 }, 'pkg-wire-bonder': { x: 32, z: 15 },
    'pkg-die-bonder': null };
  const draft = overlay(edits, { sizes: { cleanroom: { width: 52, depth: 80 } } });
  const [l,n,r,s] = model.placedItems(base, draft).find(p => p.id === 'new-hbm').bounds;
  assert.ok(old.network.polylines.some(line => line.some(([x,,z], i) => {
    if (!i) return false;
    const [px,,pz] = line[i-1];
    return Math.min(x,px)<r && Math.max(x,px)>l && Math.min(z,pz)<s && Math.max(z,pz)>n;
  })));
  const merged = model.mergeLayout(base, draft);
  const next = rails(merged);
  const port = (plan,id) => plan.ports.find(p => p.id === id);
  assert.ok(port(next,'new-hbm'));
  assert.equal(port(next,'pkg-die-bonder'), undefined);
  assert.notDeepEqual(port(next,'pkg-wire-bonder').position, port(old,'pkg-wire-bonder').position);
  const served = new Set(), fleet = new OhtFleet(next.network);
  assert.equal(fleet.poses.length, 2);
  for (let i = 0; i < 2400; i++) {
    fleet.update(.25, false);
    for (const {x,z,port: id} of fleet.poses) {
      if (id) served.add(id);
      assert.ok(next.network.polylines.some(line => line.some(([px,,pz], i) => {
        if (!i) return false;
        const [ax,,az] = line[i-1], epsilon = 1e-7;
        return x >= Math.min(px, ax)-epsilon && x <= Math.max(px, ax)+epsilon &&
          z >= Math.min(pz, az)-epsilon && z <= Math.max(pz, az)+epsilon;
      })));
    }
  }
  assert.deepEqual(served, new Set(next.ports.map(p => p.id)));
  assert.match(model.validateLayout(base, overlay({'new-hbm': {type:'hbm-tc-bonder', x:4.75, z:57.75}})),
    /OHT.*new-hbm/);
});

test('enlarging the meeting room extends its outside walls, fits the table and preserves reachable seats', async () => {
  const {resizeRoom} = await import('../src/editor/rooms.ts');
  const original = base.office.layout.rooms.meeting;
  const draft = resizeRoom(base, model.emptyOverlay(), 'meeting',
    {...original, bounds:[-37,-17,...original.bounds.slice(2)], scaleTable:true});
  const saved = JSON.parse(JSON.stringify(draft));
  const world = model.mergeLayout(base,saved);
  const floor = world.office.bounds;
  const room = world.office.layout.rooms.meeting;
  assert.ok(floor[0] < room.bounds[0] && floor[1] < room.bounds[1]);
  const table = world.office.layout.furniture.find(f=>f.id==='meeting-table');
  assert.ok(table.position[0]<-28 && table.prop.params.scale[0]>1.25);
  const collision = world.office.navigation.obstacles.find(o=>o.id==='meeting-table');
  assert.ok(collision && collision.bounds[0]<table.position[0] && collision.bounds[2]>table.position[0]);
  const screen = world.office.layout.furniture.find(f=>f.id==='wall-screen');
  assert.ok(Math.abs(screen.position[2]-room.bounds[1]) < 0.8);
  const wall = world.office.layout.walls.find(w=>w.id==='meeting-front');
  assert.ok(Math.abs(wall.bounds[0]-room.bounds[0])<0.5);
  const graph = new OfficePaths(world.office.navigation);
  for (const member of world.team.members) {
    const seat = 'meeting-'+member.id;
    assert.ok(graph.route('home-'+member.id,seat).length);
    assert.ok(world.office.navigation.nodes[seat][0]<base.office.navigation.nodes[seat][0]);
  }
  assert.equal(model.placedItems(base,saved).find(i=>i.id==='meeting-table').x, table.position[0]);
});

test('a resized meeting room assigns separate reachable chairs to studio members beyond the five authored seats', async()=>{
  const {meetingSeats} = await import('../src/meeting-seats.ts');
  const {resizeRoom} = await import('../src/editor/rooms.ts');
  const room = base.office.layout.rooms.meeting;
  const m = model.mergeLayout(base,resizeRoom(base,model.emptyOverlay(),'meeting',{...room,bounds:[-38,-18,...room.bounds.slice(2)]}));
  const ids = [...m.team.members.map(a=>a.id),'agent/extra-a','agent/extra-b','agent/extra-c'];
  const nav = meetingSeats(m,ids);
  const graph = new OfficePaths(nav);
  const seen = new Set();
  for (const id of ids) {
    const seat = 'meeting-'+id;
    assert.ok(graph.route('airlock-entry',seat).length);
    const key = nav.nodes[seat].join(',');
    assert.ok(!seen.has(key)); seen.add(key);
    assert.ok(Number.isFinite(nav.facing[seat]));
  }
});

test('each invited reporter reaches their meeting chair after the outer floor grows', async () => {
  const {Meeting,Walker} = await import('../src/office-motion.ts');
  const {resizeRoom} = await import('../src/editor/rooms.ts');
  const authored = base.office.layout.rooms.meeting;
  const m = model.mergeLayout(base,resizeRoom(base,model.emptyOverlay(),'meeting',{
    ...authored,bounds:[-37,-17,...authored.bounds.slice(2)],scaleTable:true,
  }));
  const graph = new OfficePaths(m.office.navigation);
  const gathering = new Meeting();
  const team = m.team.members;
  gathering.observe('leader',team.filter(member=>member.id!=='leader').map(member=>({member,status:'done'})),
    {step_type:'verify',status:'started'});
  assert.equal(gathering.members.size,team.length);
  for (const id of gathering.members) {
    const walker = new Walker(graph,'home-'+id);
    const destination = 'meeting-'+id;
    for (let i=0;i<200 && !walker.at(destination);i++) walker.advance(destination,.8,false);
    assert.ok(walker.at(destination),id);
    assert.deepEqual(walker.position,m.office.navigation.nodes[destination]);
  }
});

test('room, station, machine and bay names apply without changing routing; defaults can be restored', () => {
  const next = overlay({'instrument-histogram':{label:'분포 관찰대'}, 'pkg-wire-bonder':{label:'본더 2'}, 'resource-library':{label:'논문 서가'}},
    {rooms:{meeting:{...base.office.layout.rooms.meeting,label:'새 회의실'}}, signs:{fab:'공정 현장','bay:0':'새 라인'}});
  const world = model.mergeLayout(base,next);
  assert.equal(world.cleanroom.label,'공정 현장');
  assert.equal(world.cleanroom.bay_signs[0].label,'새 라인');
  assert.equal(world.office.layout.rooms.meeting.label,'새 회의실');
  assert.equal(world.cleanroom.equipment.find(it=>it.id==='pkg-wire-bonder').prop.params.label,'본더 2');
  assert.equal(world.stations.find(it=>it.id==='histogram').label,'분포 관찰대');
  assert.equal(world.office.zones.library.label,'논문 서가');
  assert.equal(model.placedItems(base,next).find(it=>it.id==='pkg-wire-bonder').customLabel,'본더 2');
  const fields = sceneLabelFields(base,world,model.placedItems(base,next));
  const restore = Object.fromEntries(fields.filter(f=>['room:meeting','item:pkg-wire-bonder','bay:0'].includes(f.key)).map(f=>[f.key,f.fallback]));
  const reset = renameSceneFields(next,world,fields,restore);
  assert.equal(reset.items['pkg-wire-bonder'],undefined);
  assert.deepEqual(reset.signs,{fab:'공정 현장'});
  assert.equal(reset.rooms.meeting.label,base.office.layout.rooms.meeting.label);
  assert.equal(reset.items['instrument-histogram'].label,'분포 관찰대');
  for (const input of [overlay({'pkg-wire-bonder':{label:'a'.repeat(41)}}),overlay({}, {signs:{'bay:88':'missing'}}),
                       overlay({}, {rooms:{meeting:{...base.office.layout.rooms.meeting,label:'a'.repeat(41)}}})])
    assert.equal(typeof model.validateLayout(base,input),'string');
});

test('legacy saved room names survive unrelated changes and cannot be copied into new names', () => {
  const manifest = structuredClone(base);
  const label = '이전'.repeat(32);
  const old = overlay({}, {rooms:{meeting:{...manifest.office.layout.rooms.meeting,label}}});
  assert.ok(model.validateLayout(manifest,old));
  model.rememberSavedRoomNames(manifest,old);
  assert.equal(model.validateLayout(manifest,{...old,signs:{fab:'분석실'}}),null);
  assert.ok(model.validateLayout(manifest,overlay({}, {rooms:{lounge:{...manifest.office.layout.rooms.lounge,label}}})));
});
