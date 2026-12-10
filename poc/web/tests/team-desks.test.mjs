import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { emptyOverlay, floorBounds, mergeLayout, placedItems } from '../src/editor/model.ts';
import { withTeamDesks } from '../src/editor/team-desks.ts';
import { contains, overlaps } from '../src/editor/navigation.ts';
import { memberRouter } from '../src/team.ts';

const base = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
const roster = {
  default_agent: 'coordinator',
  agents: ['coordinator', ...Array.from({length: 7}, (_, i) => 'colleague-' + i)].map(name => ({ name })),
};
const cast = (m, r = roster) => memberRouter(m, undefined, { roster: r, catalog: [], choices: {}, mapping: [] });

test('eight studio agents get eight distinct reachable desk seats, without modifying the saved layout', () => {
  const saved = emptyOverlay();
  const overlay = withTeamDesks(base, saved, roster);
  assert.deepEqual(saved, emptyOverlay());
  assert.deepEqual(withTeamDesks(base, saved, roster), overlay);
  assert.deepEqual(withTeamDesks(base, overlay, roster), overlay);
  const m = mergeLayout(base, overlay);
  const deskItems = placedItems(base, overlay).filter(item => item.group === 'desk');
  assert.equal(deskItems.length, 8);
  const team = cast(m);
  assert.deepEqual(new Set(team.deskOccupants.values()), new Set(roster.agents.map(a => a.name)));
  const { nodes, edges, obstacles } = m.office.navigation;
  const visited = new Set(['airlock-entry']);
  for (const node of visited) for (const [a, b] of edges) {
    if (node === a) visited.add(b);
    if (node === b) visited.add(a);
  }
  for (const [actorId, agent] of team.cards) {
    const actor = team.memberById(actorId);
    const item = deskItems.find(item => item.id === actor.deskId);
    assert.equal(team.deskOccupants.get(item.id), agent.name);
    assert.equal(item.spot, actor.home ?? 'home-' + actor.id);
    assert.ok(nodes[item.spot] && visited.has(item.spot));
    const chair = obstacles.find(o => o.id === item.spot + '-chair-back');
    assert.ok(chair);
    assert.ok(contains(m.office.layout.rooms.work.bounds, item.bounds));
    for (const obstacle of obstacles) {
      if (obstacle.id !== item.id) assert.ok(!overlaps(obstacle.bounds, item.bounds), item.id + '/' + obstacle.id);
      if (obstacle !== chair) assert.ok(!overlaps(obstacle.bounds, chair.bounds), chair.id + '/' + obstacle.id);
    }
  }
});

test('manual desk owners take precedence, including the leader; a removed owner releases a saved desk', () => {
  const overlay = withTeamDesks(base, emptyOverlay(), roster);
  const extra = Object.keys(overlay.items)[0];
  overlay.items[extra].desk_owner = 'coordinator';
  overlay.items['desk-leader'] = {desk_owner:'colleague-6'};
  const m = mergeLayout(base, overlay);
  const team = cast(m);
  assert.equal(team.leader.deskId, extra);
  assert.equal(team.deskOccupants.get('desk-leader'), 'colleague-6');
  assert.equal(team.deskOccupants.size, 8);
  const removed = {...roster, agents:roster.agents.slice(0, -1)};
  assert.equal(cast(m, removed).deskOccupants.has('desk-leader'), false);
  const replacement = {...roster, agents:roster.agents.map(a => a.name === 'colleague-6' ? {name:'newcomer'} : a)};
  const next = cast(m, replacement);
  assert.equal(next.deskOccupants.size, 8);
  assert.ok([...next.deskOccupants.values()].includes('newcomer'));
  assert.ok(![...next.deskOccupants.values()].includes('colleague-6'));
});

test('without a studio roster the original five keep their manifest desks and actor IDs', () => {
  const saved = emptyOverlay();
  assert.equal(withTeamDesks(base, saved), saved);
  const team = memberRouter(base);
  assert.deepEqual([...team.deskOccupants], base.team.members.map(m => ['desk-' + m.id, m.id]));
  for (const member of base.team.members) assert.deepEqual(team.memberById(member.id).desk, member.desk);
});

test('a team exceeding the existing grid grows the work area in its draft and keeps all original furnishings', () => {
  const agents = Array.from({length: 24}, (_, i) => ({name:'worker-' + i}));
  const large = {default_agent:agents[0].name, agents};
  const saved = emptyOverlay();
  const expanded = withTeamDesks(base, saved, large);
  const floor = floorBounds(base, saved, 'office');
  assert.ok(expanded.sizes.office.depth > floor[3] - floor[1]);
  const merged = mergeLayout(base, expanded);
  assert.ok(merged.office.layout.rooms.work.bounds[3] > base.office.layout.rooms.work.bounds[3]);
  assert.deepEqual(merged.team.members.map(m => m.desk), base.team.members.map(m => m.desk));
  for (const item of base.office.layout.furniture)
    assert.deepEqual(merged.office.layout.furniture.find(f => f.id === item.id).position, item.position);
  assert.equal(cast(merged, large).deskOccupants.size, 24);
  assert.deepEqual(saved, emptyOverlay());
});

test('allocation uses an existing loose desk before generating one and skips reserved layout IDs', () => {
  const custom = structuredClone(base);
  custom.office.layout.furniture.find(f => f.id === 'work-pinboard').id = 'auto-desk-1';
  custom.office.navigation.obstacles.find(o => o.id === 'work-pinboard').id = 'auto-desk-1';
  const saved = {version:1, items:{'extra-desk':{type:'desk', x:-11.25, z:-6, yaw:90}}};
  const draft = withTeamDesks(custom, saved, roster);
  assert.equal(Object.keys(draft.items).length, 3);
  assert.ok(!Object.hasOwn(draft.items, 'auto-desk-1'));
  assert.ok(cast(mergeLayout(custom, draft)).deskOccupants.has('extra-desk'));
});

test('a custom manifest workstation without an authored seat gets a chair and a reachable home', () => {
  const custom = structuredClone(base);
  custom.office.layout.furniture.push({id:'side-office', prop:{type:'workstation'}, position:[-6.75,0,-6], yaw:Math.PI/2});
  const six = {...roster, agents:roster.agents.slice(0, 6)};
  const draft = withTeamDesks(custom, emptyOverlay(), six);
  const merged = mergeLayout(custom, draft);
  const team = cast(merged, six);
  const actor = team.members.find(m => m.deskId === 'side-office');
  assert.ok(actor);
  assert.ok(merged.office.navigation.nodes[actor.home]);
  assert.ok(merged.office.navigation.obstacles.some(o => o.id === actor.home + '-chair-back'));
  assert.ok(merged.office.navigation.edges.some(e => e.includes(actor.home)));
});
