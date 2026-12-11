import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../../world/data/v1/manifest.json', import.meta.url)));

test('all twenty deployed roles have independent editable part and color presets', async () => {
  const {presetAvatar, avatarColorSlots} = await import('../dist/avatar.js');
  const catalog = JSON.parse(readFileSync(new URL('../../../assets/runtime/characters/avatar-catalog.json', import.meta.url)));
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
  const {avatarPartPaths} = await import('../dist/avatar.js');
  const look = {body:'broad', eyes:'soft', brows:'arched', mouth:'smile', hair:'bun', top:'hoodie',
    bottom:'jeans', shoes:'boots', accessories:['cap'], colors:{topAccent:'#c88436'}};
  assert.deepEqual(avatarPartPaths(look, true), ['body/broad-suit','uniform/hoodie','eyes/soft','brows/arched']);
  assert.deepEqual(avatarPartPaths(look, false), ['body/broad','eyes/soft','brows/arched','mouth/smile',
    'hair/bun','top/hoodie','bottom/jeans','shoes/boots','accessories/cap']);
  assert.ok(!avatarPartPaths({...look,hair:'bald'},false).some(path => path.startsWith('hair/')));
  const bearded = {...look, hair:'man-bun', facialHair:'beard', accessories:['earrings','round-sunglasses']};
  assert.ok(avatarPartPaths(bearded, false).includes('facialHair/beard'));
  assert.ok(!avatarPartPaths({...bearded, facialHair:'none'}, false).includes('facialHair/none'));
  assert.deepEqual(avatarPartPaths(bearded, true), ['body/broad-suit','uniform/hoodie','eyes/soft','brows/arched']);
});

async function loadCast(t, look, count, origin, officeLook) {
  const { TeamCharacter } = await import('../dist/models.js');
  const characters = structuredClone(manifest.characters);
  for (const spec of Object.values(characters)) {
    spec.asset = origin + spec.asset;
    if (spec.animationBank) spec.animationBank = origin + spec.animationBank;
  }
  globalThis.document = { baseURI: origin + '/' };
  globalThis.location = new URL(origin);
  const original = globalThis.fetch;
  const requests = new Map();
  globalThis.ProgressEvent ??= class ProgressEvent {};
  globalThis.fetch = async request => {
    const path = new URL(request.url).pathname;
    requests.set(path, (requests.get(path) ?? 0) + 1);
    return new Response(readFileSync(new URL('../../../assets/runtime/' + path.slice('/assets/'.length), import.meta.url)));
  };
  t.after(() => {globalThis.fetch = original;});
  const members = Array.from({length:count}, (_,i) => new TeamCharacter(characters, {
    ...manifest.team.members[0], id:'member-' + i, avatar:structuredClone(look),
  }, undefined, undefined, officeLook));
  t.after(() => members.forEach(a => a.dispose()));
  await Promise.all(members.map(a => a.ready));
  return {members, requests};
}

test('eight avatars reuse downloaded parts, retain their own rig and palette, and swap in place', async t => {
  const { Vector3 } = await import('three');
  const catalog = JSON.parse(readFileSync(new URL('../../../assets/runtime/characters/avatar-catalog.json', import.meta.url)));
  const look = structuredClone(catalog.presets.leader);
  delete look.facialHair;
  delete look.colors.hairAccent;
  const origin = 'https://avatar.invalid';
  const {members, requests} = await loadCast(t, look, 8, origin);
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
  assert.equal(actor.appearance.facialHair, 'none');
  assert.equal(actor.appearance.colors.hairAccent, look.colors.hair);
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
  const {avatarPartPaths} = await import('../dist/avatar.js');
  const {loadModel} = await import('../dist/gltf.js');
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
  const rainbow = catalog.hairColorPresets.find(preset => preset.id === 'rainbow');
  const dyed = {...changed, hair:'two-tone-pony', facialHair:'goatee',
    colors:{...changed.colors, hair:rainbow.hair, hairAccent:rainbow.hairAccent}};
  await actor.setAvatar(dyed);
  await members[1].setAvatar({...dyed, colors:{...dyed.colors, hair:'#0a1020', hairAccent:'#80eaf0'}});
  const pony = actor.object.getObjectByName('hair/two-tone-pony');
  let gradient, other;
  pony.traverse(node => {if (node.material?.name === 'hairGradient') gradient = node;});
  members[1].object.traverse(node => {if (node.material?.name === 'hairGradient') other = node;});
  assert.ok(gradient.geometry.hasAttribute('uv'));
  assert.equal(gradient.geometry, other.geometry);
  assert.notEqual(gradient.material.map, other.material.map);
  const pixels = gradient.material.map.image.data;
  const rgb = hex => hex.slice(1).match(/../g).map(n => parseInt(n, 16));
  assert.deepEqual([...pixels.slice(0, 3)], rgb(rainbow.hair));
  assert.deepEqual([...pixels.slice(-4, -1)], rgb(rainbow.hairAccent));
  assert.ok([...pixels].some((_, i) => i % 4 === 0 && pixels[i] > 235 && pixels[i+1] > 190 && pixels[i+2] < 140), 'rainbow includes warm intermediate hues');
  assert.deepEqual([...other.material.map.image.data.slice(0, 3)], [10,16,32]);
  assert.equal(color(actor, 'hairAccent'), rainbow.hairAccent.toLowerCase());
  assert.ok(actor.object.getObjectByName('facialHair/goatee'));
  await actor.setSuit(true);
  assert.equal(actor.object.getObjectByName('facialHair/goatee'), undefined);
  await actor.setSuit(false);
  assert.ok(actor.object.getObjectByName('facialHair/goatee'));
  await Promise.all([actor.setAvatar({...changed,hair:'pixie'}), actor.setAvatar({...changed,hair:'bald'})]);
  assert.equal(actor.appearance.hair, 'bald', 'the last request wins if a previous hair is loading');
  await actor.resetAvatar(manifest.team.members[0]);
  assert.equal(actor.appearance.hair, look.hair);
  assert.equal(actor.object.getObjectByName('hand_R_prop'), hand);
});

test('full hats fit the crown only and share fitted hair without changing bare heads', async t => {
  const catalog = JSON.parse(readFileSync(new URL('../../../assets/runtime/characters/avatar-catalog.json', import.meta.url)));
  const look = {...catalog.presets.leader, facialHair:'beard', accessories:[]};
  const {members} = await loadCast(t, look, 3, 'https://hats.invalid');
  for (const hair of ['mohawk', 'afro', 'long-dreads']) {
    const bare = {...look, hair};
    await Promise.all(members.map(actor => actor.setAvatar(bare)));
    const meshes = actor => actor.object.getObjectByName('hair/' + hair).children;
    const original = meshes(members[2]).map(mesh => mesh.geometry);
    const positions = original.map(geometry => {
      const p = geometry.getAttribute('position');
      return Array.from({length:p.count}, (_, i) => [p.getX(i), p.getY(i), p.getZ(i)]);
    });
    const beard = members[0].object.getObjectByName('facialHair/beard');
    await Promise.all([members[0].setAvatar({...bare, accessories:['bucket-hat']}),
      members[1].setAvatar({...bare, accessories:['pom-beanie']})]);
    let upper = 0, lower = 0;
    for (const [index, mesh] of meshes(members[0]).entries()) {
      const fitted = mesh.geometry.getAttribute('position');
      const source = original[index].getAttribute('position');
      assert.equal(meshes(members[2])[index].geometry, original[index]);
      assert.equal(mesh.geometry, meshes(members[1])[index].geometry);
      for (let i = 0; i < fitted.count; i++) {
        const x = fitted.getX(i), y = fitted.getY(i), z = fitted.getZ(i);
        assert.deepEqual([source.getX(i), source.getY(i), source.getZ(i)], positions[index][i]);
        if (source.getY(i) <= 1.77) {
          assert.deepEqual([x, y, z], positions[index][i]);
          lower++;
        } else {
          assert.ok(y <= 1.80501 && Math.hypot(x / .355, z / .305) <= 1.00001, hair + ' crown protrudes');
          upper++;
        }
      }
    }
    assert.ok(upper > 0);
    if (hair === 'long-dreads') assert.ok(lower > 0);
    assert.equal(members[0].object.getObjectByName('facialHair/beard'), beard);
    await members[0].setAvatar(bare);
    meshes(members[0]).forEach((mesh, i) => assert.equal(mesh.geometry, original[i]));
  }
});

test('seasonal office outfits preserve saved dyes and the sealed uniform and select occasional stable headwear', async () => {
  const {themeOutfit,avatarPartPaths} = await import('../dist/avatar.js')
  const catalog = JSON.parse(readFileSync(new URL('../../../assets/runtime/characters/avatar-catalog.json',import.meta.url)))
  const base = structuredClone(catalog.presets.generic)
  const saved = structuredClone(base)
  const hats = []
  for (const [season,top] of Object.entries({
    spring:'spring-cardigan',summer:'summer-polo',autumn:'autumn-vest',winter:'winter-fairisle',
  })) for (let i=0;i<50;i++) {
    const look = themeOutfit(base,season,'agent/'+i)
    assert.deepEqual(look,themeOutfit(base,season,'agent/'+i))
    assert.equal(look.top,top)
    assert.ok(catalog.parts.top.includes(top))
    assert.ok(avatarPartPaths(look,false).includes('top/'+top))
    if (season !== 'winter') assert.deepEqual(look.colors,base.colors)
    else hats.push(...look.accessories.filter(id=>['santa-hat','reindeer-band'].includes(id)))
  }
  assert.deepEqual(new Set(hats),new Set(['santa-hat','reindeer-band']))
  assert.ok(hats.length<20)
  assert.deepEqual(base,saved)
  assert.equal(themeOutfit(base,'default','agent/0'),base)
})

test('a themed performer changes into the saved uniform and back into the seasonal knit', async t => {
  const {themeOutfit} = await import('../dist/avatar.js')
  const catalog = JSON.parse(readFileSync(new URL('../../../assets/runtime/characters/avatar-catalog.json',import.meta.url)))
  const base = catalog.presets.leader
  const {members:[actor]} = await loadCast(t,base,1,'https://season.invalid',look=>themeOutfit(look,'winter','agent/lead'))
  assert.ok(actor.object.getObjectByName('top/winter-fairisle'))
  await actor.setSuit(true)
  assert.ok(actor.object.getObjectByName('uniform/'+catalog.suits[base.top].overlay))
  assert.equal(actor.object.getObjectByName('top/winter-fairisle'),undefined)
  assert.deepEqual(actor.appearance.colors,base.colors)
  await actor.setSuit(false)
  assert.ok(actor.object.getObjectByName('top/winter-fairisle'))
})
