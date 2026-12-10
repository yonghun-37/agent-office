import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { memberRouter } from '../src/team.ts';

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));

test('office choices carry an agent’s own avatar through role assignment', () => {
  const avatar = { hair: 'bob', colors: { top: '#6a848c' } };
  const configured = memberRouter(manifest, undefined, {catalog: [], mapping: [], choices: {
    leader: {role: 'research', activities: [], avatar},
    query: {role: 'research', activities: [], suit: 'manager-suit'},
  }});
  assert.equal(configured.leader.avatar, avatar);
  assert.equal(configured.memberById('query').avatar, undefined);
  assert.equal(configured.memberById('query').suit, 'manager-suit');
  assert.equal(configured.leader.character, 'research');
});

test('all twenty deployed roles have independent editable part and color presets', async () => {
  const {presetAvatar, avatarColorSlots} = await import('../src/avatar.ts');
  const catalog = JSON.parse(readFileSync(new URL('../public/assets/characters/avatar-catalog.json', import.meta.url)));
  const roles = Object.keys(manifest.characters).filter(id => id !== 'default' && !id.endsWith('-suit'));
  assert.equal(roles.length, 20);
  for (const role of roles) {
    const look = presetAvatar(catalog, role);
    assert.ok(catalog.presets[role], role);
    for (const [key, ids] of Object.entries(catalog.parts)) {
      for (const id of [look[key]].flat()) assert.ok(ids.includes(id), role + ' ' + key + '/' + id);
    }
    assert.ok(catalog.suits[look.top].overlay);
    assert.match(catalog.suits[look.top].shell, /^#[\da-f]{6}$/i);
    for (const key of avatarColorSlots) assert.match(look.colors[key], /^#[\da-f]{6}$/i);
    assert.notEqual(look.colors, catalog.presets[role].colors);
    assert.notEqual(look.accessories, catalog.presets[role].accessories);
  }
  const recolor = {primary: '#ff0099', secondary: '#226633', accent: '#be8264'};
  const look = presetAvatar(catalog, 'generic', recolor);
  assert.equal(look.colors.top, recolor.primary);
  assert.equal(look.colors.bottom, recolor.secondary);
  assert.equal(look.colors.shoes, recolor.secondary);
  assert.equal(look.colors.topAccent, recolor.accent);
});

test('a clean-room hood covers hair and office wear while keeping the face and badge color', async () => {
  const {avatarPartPaths} = await import('../src/avatar.ts');
  const look = {body:'broad', eyes:'soft', brows:'arched', mouth:'smile', hair:'bun', top:'hoodie',
    bottom:'jeans', shoes:'boots', accessories:['cap'], colors:{topAccent:'#c88436'}};
  assert.deepEqual(avatarPartPaths(look, true), ['body/broad-suit','uniform/hoodie','eyes/soft','brows/arched']);
  assert.deepEqual(avatarPartPaths(look, false), ['body/broad','eyes/soft','brows/arched','mouth/smile',
    'hair/bun','top/hoodie','bottom/jeans','shoes/boots','accessories/cap']);
  assert.ok(!avatarPartPaths({...look,hair:'bald'},false).some(path => path.startsWith('hair/')));
});

test('eight avatars reuse downloaded parts, retain their own rig and palette, and swap in place', async t => {
  const { TeamCharacter } = await import('../src/models.ts');
  const { Vector3 } = await import('three');
  const catalog = JSON.parse(readFileSync(new URL('../public/assets/characters/avatar-catalog.json', import.meta.url)));
  const origin = 'https://avatar.invalid';
  const characters = structuredClone(manifest.characters);
  for (const spec of Object.values(characters)) {
    spec.asset = origin + spec.asset;
    if (spec.animationBank) spec.animationBank = origin + spec.animationBank;
  }
  const original = globalThis.fetch;
  const requests = new Map();
  globalThis.ProgressEvent ??= class ProgressEvent {};
  globalThis.fetch = async request => {
    const path = new URL(request.url).pathname;
    requests.set(path, (requests.get(path) ?? 0) + 1);
    return new Response(readFileSync(new URL('../public' + path, import.meta.url)));
  };
  t.after(() => {globalThis.fetch = original;});
  const look = catalog.presets.leader;
  const members = Array.from({length:8}, (_,i) => new TeamCharacter(characters, {
    ...manifest.team.members[0], id:'member-' + i, avatar:structuredClone(look),
  }));
  t.after(() => members.forEach(a => a.dispose()));
  await Promise.all(members.map(a => a.ready));
  assert.ok([...requests.keys()].every(path => !path.includes('-suit.glb')));
  assert.ok([...requests.keys()].every(path => path.includes('/parts/') || path.endsWith('animations.glb') || path.endsWith('avatar-catalog.json')));
  assert.ok([...requests.values()].every(count => count === 1));
  const skeletons = [];
  for (const actor of members) {
    const bound = new Set();
    actor.object.traverse(node => {if (node.isSkinnedMesh) bound.add(node.skeleton);});
    assert.equal(bound.size, 1, 'all parts use the same skeleton');
    skeletons.push(...bound);
  }
  assert.equal(new Set(skeletons).size, 8);
  const actor = members[0];
  actor.setState('walk');
  actor.tick(.27);
  const hand = actor.object.getObjectByName('hand_R_prop');
  const pose = hand.getWorldPosition(new Vector3());
  const count = requests.size;
  const changed = {...look, hair:'braids', colors:{...look.colors,top:'#235694',topAccent:'#de765e'}};
  await actor.setAvatar(changed);
  assert.equal(requests.size, count + 1, 'only the new hair is downloaded');
  assert.equal(actor.object.getObjectByName('hair/' + look.hair), undefined);
  assert.ok(actor.object.getObjectByName('hair/braids'));
  const color = (character, slot) => {
    let hex;
    character.object.traverse(node => {if (node.material?.name === slot) hex = '#' + node.material.color.getHexString();});
    return hex;
  };
  assert.equal(color(actor, 'top'), '#235694');
  assert.equal(color(members[1], 'top'), look.colors.top.toLowerCase());
  actor.setState('scan_badge');
  const {avatarPartPaths} = await import('../src/avatar.ts');
  const {loadModel} = await import('../src/gltf.ts');
  await Promise.all(avatarPartPaths(changed, true, catalog.suits[look.top].overlay)
    .map(path => loadModel(origin + '/assets/characters/parts/' + path + '.glb')));
  actor.setState('walk');
  actor.tick(.27);
  const change = actor.setSuit(true);
  assert.equal(actor.object.userData.suit, true, 'a prepared suit is visible in the marker render');
  await change;
  assert.equal(actor.object.getObjectByName('hair/braids'), undefined);
  assert.equal(color(actor, 'topAccent'), '#de765e');
  assert.equal(color(actor, 'shell'), catalog.suits[look.top].shell.toLowerCase());
  assert.ok(actor.object.getObjectByName('uniform/' + catalog.suits[look.top].overlay));
  assert.equal(actor.object.getObjectByName('hand_R_prop'), hand);
  assert.ok(pose.distanceTo(hand.getWorldPosition(new Vector3())) < .00001);
  assert.equal(actor.object.userData.clip, 'walk');
  assert.equal(actor.appearance.hair, 'braids');
  const remove = actor.setSuit(false);
  assert.equal(actor.object.userData.suit, false, 'the office clothes are visible in the exit marker render');
  await remove;
  assert.ok(actor.object.getObjectByName('hair/braids'));
  await Promise.all([actor.setAvatar({...changed,hair:'pixie'}), actor.setAvatar({...changed,hair:'bald'})]);
  assert.equal(actor.appearance.hair, 'bald', 'the last request wins if a previous hair is loading');
  await actor.resetAvatar(manifest.team.members[0]);
  assert.equal(actor.appearance.hair, look.hair);
  assert.equal(actor.object.getObjectByName('hand_R_prop'), hand);
});
