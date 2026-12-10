import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { AnimationMixer, LoopOnce, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const gownFrames = { classic: 102, hop: 74, check: 94, boots: 100, wave: 84 };

const bytes = await readFile(new URL('../../../assets/runtime/characters/animations.glb', import.meta.url));
const bank = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  .parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');

test('the airlock bank preserves the 46 original decoded clips and fits its growth budget', () => {
  const hash = createHash('sha256');
  for (const [i, clip] of bank.animations.slice(0, 46).entries()) {
    hash.update(JSON.stringify([clip.name, clip.duration, bank.parser.json.animations[i].extras]));
    for (const track of clip.tracks) {
      hash.update(JSON.stringify([track.name, track.getInterpolation()]));
      hash.update(Buffer.from(track.times.buffer, track.times.byteOffset, track.times.byteLength));
      hash.update(Buffer.from(track.values.buffer, track.values.byteOffset, track.values.byteLength));
    }
  }
  // Digest and byte length of the baseline bank at 7913aeb.
  assert.equal(hash.digest('hex'), 'b0e3386fd0fb5e84ab8ba1e54658cfbf1c62f551c6af8dc3991ea4eee9b396d7');
  assert.ok(bytes.length - 208632 < 150000);
});

test('one-shot gown, removal and shower clips use 24 fps with matched poses at each suit marker', () => {
  const clips = new Map(bank.animations.slice(46).map((clip, i) => [clip.name, {
    clip, extras: bank.parser.json.animations[46 + i].extras,
  }]));
  const styles = Object.entries(gownFrames).map(([style, frames]) => {
    const id = 'gown_' + style;
    assert.equal(Math.round(clips.get(id).clip.duration * 24), frames, id + ' preview length');
    return style;
  });
  const names = ['gown', 'degown'].flatMap(prefix => styles.map(style => prefix + '_' + style))
    .concat(['air_shower_turn', 'air_shower_jog', 'air_shower_shake']);
  assert.deepEqual([...clips.keys()].sort(), names.sort());
  const mixer = new AnimationMixer(bank.scene);
  const hands = ['hand_L_prop', 'hand_R_prop'].map(name => bank.scene.getObjectByName(name));
  function handPositions({ clip }, frame) {
    const action = mixer.clipAction(clip).reset().setLoop(LoopOnce, 1).play();
    action.clampWhenFinished = true;
    mixer.setTime(frame / 24);
    const positions = hands.map(hand => hand.getWorldPosition(new Vector3()));
    action.stop();
    return positions;
  }
  for (const [name, { clip, extras }] of clips) {
    assert.equal(extras.loop, false);
    const frames = Math.round(clip.duration * 24);
    assert.ok(frames >= 60 && frames <= 108);
    for (const track of clip.tracks) {
      assert.ok(track.times.every(t => Math.abs(24 * t - Math.round(24 * t)) < .0001), name);
    }
    if (name.startsWith('air_shower_')) assert.equal(extras.suitSwapFrame, undefined);
    else assert.ok(Number.isInteger(extras.suitSwapFrame) && extras.suitSwapFrame > 0 && extras.suitSwapFrame < frames, name);
  }
  for (const style of styles) {
    const entry = clips.get('gown_' + style);
    const exit = clips.get('degown_' + style);
    assert.equal(entry.clip.duration, exit.clip.duration);
    assert.equal(entry.extras.suitSwapFrame + exit.extras.suitSwapFrame, Math.round(entry.clip.duration * 24));
    const frames = Math.round(entry.clip.duration * 24);
    for (let frame = 0; frame <= frames; frame++) {
      const handsOn = handPositions(entry, frame);
      const handsOff = handPositions(exit, frames - frame);
      for (const [i, hand] of handsOn.entries()) {
        assert.ok(hand.distanceTo(handsOff[i]) < .001, style + ' frame ' + frame);
      }
    }
  }
});
