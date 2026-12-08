import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { teamCharacter } from '../src/models.ts';

test('authored performers share a bank, preserve pose across suit swaps and carry props at their sockets', async () => {
  const requests = new Map();
  const { fetch } = globalThis;
  globalThis.ProgressEvent ??= class ProgressEvent {};
  globalThis.fetch = async request => {
    const path = new URL(request.url).pathname;
    requests.set(path, (requests.get(path) ?? 0) + 1);
    return new Response(await readFile(new URL('../public' + path, import.meta.url)));
  };
  try {
    const manifest = JSON.parse(await readFile(new URL('../public/manifest.json', import.meta.url)));
    const characters = structuredClone(manifest.characters);
    for (const spec of Object.values(characters)) {
      spec.asset = 'https://office.invalid' + spec.asset;
      if (spec.animationBank) spec.animationBank = 'https://office.invalid' + spec.animationBank;
    }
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
  } finally { globalThis.fetch = fetch; }
});
