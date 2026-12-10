import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { teamCharacter, loadModel } from '../src/models.ts';

async function officeAssets(origin = 'https://office.invalid', beforeRead) {
  const requests = new Map();
  const { fetch } = globalThis;
  globalThis.ProgressEvent ??= class ProgressEvent {};
  globalThis.fetch = async request => {
    const path = new URL(request.url).pathname;
    requests.set(path, (requests.get(path) ?? 0) + 1);
    await beforeRead?.(path);
    return new Response(await readFile(new URL('../public' + path, import.meta.url)));
  };
  const manifest = JSON.parse(await readFile(new URL('../public/manifest.json', import.meta.url)));
  const characters = structuredClone(manifest.characters);
  for (const spec of Object.values(characters)) {
    spec.asset = origin + spec.asset;
    if (spec.animationBank) spec.animationBank = origin + spec.animationBank;
  }
  return { manifest, characters, requests, restore() { globalThis.fetch = fetch; } };
}

test('authored performers share a bank, preserve pose across suit swaps and carry props at their sockets', async () => {
  const { manifest, characters, requests, restore } = await officeAssets();
  try {
    const member = { ...manifest.team.members[0], character: 'generic', suit: 'generic-suit',
      recolor: { primary: '#224466', secondary: '#806040', accent: '#556677' } };
    const a = teamCharacter(characters, member);
    const ring = new THREE.Group();
    a.object.add(ring);
    const b = teamCharacter(characters, { ...member, recolor: { accent: '#ee4422' } });
    await Promise.all([a.ready, b.ready]);
    assert.equal(ring.parent === a.object, true, 'actor indicators survive the initial skin load');
    assert.equal(requests.get('/assets/characters/animations.glb'), 1);
    assert.equal(requests.get('/assets/characters/generic.glb'), 1);
    const accentOf = actor => {
      let accent;
      actor.object.traverse(o => { if (o.material?.name === 'Accent') accent = o.material.color.getHexString(); });
      return accent;
    };
    assert.equal(accentOf(a), '556677');
    assert.equal(accentOf(b), 'ee4422');
    // Generic server colors must survive skin loading and reset on the next assigned server.
    const shared = teamCharacter(characters, { ...member, id:'generic', color:'#686C85', recolor:undefined });
    shared.setTint('#114477');
    await shared.ready;
    const primary = () => {
      let color;
      shared.object.traverse(o => { if (o.material?.name === 'Primary') color = o.material.color.getHexString(); });
      return color;
    };
    assert.equal(primary(), '114477');
    shared.setTint('#996633');
    shared.setSuit(true);
    assert.equal(primary(), '996633');
    shared.setTint('#686C85');
    assert.equal(accentOf(shared), '686c85');
    assert.equal(accentOf(a), '556677');
    a.setState('gown_up');
    a.tick(1.1);
    const prior = a.headPosition(new THREE.Vector3());
    const hand = actor => actor.object.getObjectByName('hand_R_prop').getWorldPosition(new THREE.Vector3());
    const binding = hand(a);
    a.setSuit(true);
    assert.equal(a.object.userData.suit, true);
    assert.equal(ring.parent === a.object, true, 'actor indicators survive a suit swap');
    assert.ok(prior.distanceTo(a.headPosition(new THREE.Vector3())) < 0.0001);
    assert.ok(binding.distanceTo(hand(a)) < 0.0001);
    a.setState('carry_walk');
    await a.setProp('foup');
    a.tick(.27);
    assert.equal(a.object.userData.clip, 'carry_walk');
    const midpoint = a.object.getObjectByName('hand_L_prop').getWorldPosition(new THREE.Vector3()).lerp(hand(a), .5);
    const box = a.object.getObjectByName('held-foup');
    assert.ok(box.getWorldPosition(new THREE.Vector3()).distanceTo(midpoint) < 0.00001);
    await a.setProp('coffee-cup');
    assert.equal(a.object.getObjectByName('held-coffee-cup').parent.name, 'hand_R_prop');
    a.setState('seated:nod_yes');
    a.tick(.27);
    const seatedY = a.headPosition(new THREE.Vector3()).y;
    a.tick(1.5);
    assert.equal(a.object.userData.clip, 'sit_idle');
    assert.ok(Math.abs(a.headPosition(new THREE.Vector3()).y - seatedY) < .2);
    a.setState('seated:nod_yes');
    assert.equal(a.object.userData.clip, 'sit_idle');
    a.setState('seated:wait_tap_foot');
    a.tick(.35);
    const toe = a.object.getObjectByName('FootR');
    const raised = toe.quaternion.clone();
    const hipsY = a.object.getObjectByName('Hips').position.y;
    a.tick(.35);
    assert.ok(raised.angleTo(toe.quaternion) > .05, 'the seated foot still taps');
    assert.equal(a.object.getObjectByName('Hips').position.y, hipsY);
    // The tip is measured in clipboard coordinates. Its paper faces +Z and the
    // checklist is 22 cm wide, with the sheet surface at 0.017 m.
    a.setState('take_notes');
    await a.setProp('clipboard');
    a.tick(.3);
    assert.equal(a.object.userData.clip, 'take_notes');
    for (const suit of [false, true]) {
      const tip = () => {
        const pen = a.object.getObjectByName('held-stylus');
        const paper = a.object.getObjectByName('held-clipboard');
        return paper.worldToLocal(pen.localToWorld(new THREE.Vector3(0,-.067,0)));
      };
      const before = tip();
      a.setSuit(suit);
      assert.ok(before.distanceTo(tip()) < .0001, 'page contact survives an outfit swap');
      const stroke = [];
      for (let i = 0; i < 32; i++) {
        a.tick(.05);
        stroke.push(tip());
      }
      for (const {x,y,z} of stroke) {
        assert.ok(Math.abs(x) < .111 && y > -.025 && y < .28);
        assert.ok(z > .008 && z < .049, 'tip stays over the sheet: ' + z);
      }
      assert.ok(Math.min(...stroke.map(p => p.z)) < .020, 'stylus meets the paper at each stroke');
      const dx = stroke.slice(1).map((v,i) => v.x - stroke[i].x).filter(v => Math.abs(v) > .001);
      assert.ok(dx.filter((v,i) => i && Math.sign(v) !== Math.sign(dx[i-1])).length >= 3, 'multiple writing strokes');
    }
    await a.setProp(null);
    assert.equal(a.object.getObjectByName('held-stylus'), undefined);
    for (const clip of ['seated:take_notes','seated:think','seated:phone_call','standing:read_screen']) {
      a.setState(clip);
      a.tick(.4);
      assert.equal(a.object.userData.clip, clip);
    }
    a.setState('seated:phone_call');
    await a.setProp('phone');
    a.tick(.4);
    assert.equal(a.object.getObjectByName('held-phone').parent.name, 'hand_R_prop');
    assert.equal(a.object.getObjectByName('Hips').position.y, hipsY);
    a.setState('carry_box');
    await a.setProp('printouts');
    a.tick(.4);
    assert.equal(a.object.getObjectByName('held-phone'), undefined);
    assert.ok(a.object.getObjectByName('held-printouts'));
  } finally { restore(); }
});

test('a slow first PPE download holds the gown clip until its marked swap can render', async t => {
  let release;
  const download = new Promise(resolve => { release = resolve; });
  const {manifest, characters, restore} = await officeAssets('https://slow-office.invalid',
    path => path.endsWith('-suit.glb') && path.includes('/parts/') ? download : undefined);
  t.after(() => { release(); restore(); });
  const actor = teamCharacter(characters, manifest.team.members[0]);
  t.after(() => actor.dispose());
  await actor.ready;
  assert.ok(actor.appearance);
  const {AnalystPassage} = await import('../src/analyst-passage.ts');
  const passage = new AnalystPassage({root: new THREE.Group(), update() {}}, [[1,0,0]],
    {gown: 'gown_boots', ungown: 'degown_boots', entryShower: 'air_shower_turn', exitShower: 'air_shower_jog'});
  passage.place(actor, false);
  let now = 0;
  const tick = dt => passage.update(actor, true, false, now += dt * 1000, dt, false, 'idle');
  for (let i = 0; i < 150; i++) tick(.1);
  assert.equal(actor.object.userData.suit, false);
  assert.equal(passage.phase, 'gown', 'airlock holds for the missing geometry');
  assert.notEqual(actor.object.userData.clip, 'gown_boots');
  release();
  const {avatarPartPaths, loadAvatarCatalog} = await import('../src/avatar.ts');
  const directory = new URL('.', characters.default.animationBank).href;
  const catalog = await loadAvatarCatalog(directory + 'avatar-catalog.json');
  const look = actor.appearance;
  await Promise.all(avatarPartPaths(look, true, catalog.suits[look.top].overlay)
    .map(path => loadModel(directory + 'parts/' + path + '.glb')));
  await new Promise(resolve => setImmediate(resolve));
  tick(0);
  assert.equal(actor.object.userData.clip, 'gown_boots');
  const frame = actor.getMotion('gown_boots').suitSwapFrame;
  tick((frame - 1) / 24);
  assert.equal(actor.object.userData.suit, false);
  tick(1 / 24);
  assert.equal(actor.object.userData.suit, true);
  assert.ok(actor.object.getObjectByName('body/' + actor.appearance.body + '-suit'));
});

test('both rig types keep the authored gown and de-gown poses across their marked frames', async t => {
  const { manifest, characters, restore } = await officeAssets();
  t.after(restore);
  const bank = await loadModel(characters.default.animationBank);
  const modular = manifest.team.members[0];
  const separate = { ...modular, character: 'generic', suit: 'generic-suit', recolor: {primary: '#446688'} };
  const sockets = ['head_top', 'hand_R_prop', 'hand_L_prop'];
  for (const member of [modular, separate]) {
    const actor = teamCharacter(characters, member);
    const reference = teamCharacter(characters, member);
    t.after(() => { actor.dispose(); reference.dispose(); });
    await Promise.all([actor.ready, reference.ready]);
    const pose = who => sockets.map(key => who.object.getObjectByName(key).getWorldPosition(new THREE.Vector3()));
    for (const name of ['gown_classic', 'gown_hop', 'gown_check', 'gown_boots', 'gown_wave']) {
      for (const entering of [true, false]) {
        const clip = entering ? name : 'de' + name;
        const frame = bank.parser.json.animations.find(a => a.name === clip).extras.suitSwapFrame;
        assert.ok(Number.isInteger(frame) && frame > 0);
        assert.equal(actor.getMotion(clip).suitSwapFrame, frame);
        actor.setState(clip);
        reference.setState(clip);
        actor.tick(.4, frame / 24);
        reference.tick(frame / 24);
        const expected = pose(reference);
        const check = stage => pose(actor).forEach((p, i) => {
          assert.ok(p.distanceTo(expected[i]) < .0001, clip + ' ' + stage + ' ' + sockets[i]);
        });
        check('before swap');
        await actor.setSuit(entering);
        check('after swap');
        assert.equal(actor.object.userData.clip, clip);
        assert.equal(actor.object.userData.suit, entering);
      }
    }
  }
});

test('a suited operator reaches the visualization wall and both physical scope controls', async t => {
  const { manifest, characters, restore } = await officeAssets();
  t.after(restore);
  const actor = teamCharacter(characters, manifest.team.members.find(m => m.id === 'structure'));
  await actor.ready;
  await actor.setSuit(true);
  const glove = [];
  actor.object.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const joints = mesh.geometry.getAttribute('skinIndex');
    for (let i = 0; i < joints.count; i++) {
      if (mesh.skeleton.bones[joints.getX(i)].name === 'HandR') glove.push([mesh, i]);
    }
  });
  assert.ok(glove.length);
  const point = new THREE.Vector3(), tip = new THREE.Vector3();
  const ahead = new THREE.Vector3(0, 0, -1);
  const ray = new THREE.Raycaster();
  for (const [station, clip] of [['visualization', 'write_whiteboard'], ['timeseries', 'operate_panel']]) {
    const instrument = manifest.cleanroom.instruments.find(item => item.id === station);
    const panel = (await loadModel('https://office.invalid/assets/instruments/' + station + '.glb')).scene.clone(true);
    panel.position.fromArray(instrument.position);
    panel.updateMatrixWorld(true);
    actor.object.position.fromArray(manifest.office.navigation.nodes[instrument.spot]);
    actor.object.rotation.y = Math.PI;
    actor.setState(clip);
    actor.tick(.25);
    const gaps = [], touches = new Set();
    for (let frame = 0; frame < 48; frame++) {
      actor.tick(1 / 12);
      actor.object.updateMatrixWorld(true);
      tip.z = Infinity;
      for (const [mesh, index] of glove) {
        mesh.localToWorld(mesh.getVertexPosition(index, point));
        if (point.z < tip.z) tip.copy(point);
      }
      ray.set(point.set(tip.x, tip.y, actor.object.position.z), ahead);
      const hit = ray.intersectObject(panel)[0];
      if (!hit) continue;
      const gap = tip.z - hit.point.z;
      gaps.push(gap);
      // The scope's two front controls sit on the right-hand column.
      for (const height of [1.52, 1.265]) {
        if (Math.hypot(tip.x - (panel.position.x + 1.01), tip.y - height) < .10 && Math.abs(gap) < .06) {
          touches.add(height);
        }
      }
    }
    assert.ok(Math.min(...gaps) < .08, station + ' is within reach');
    assert.ok(Math.min(...gaps) > -.05, station + ' surface is clear of the glove');
    if (station === 'timeseries') assert.equal(touches.size, 2, 'both rows of controls are used');
  }
});
