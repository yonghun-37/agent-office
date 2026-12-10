import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultDisplay, validateDisplay, lightingPhase, transitionLighting } from '../src/display-settings.ts';

const auto = { ...defaultDisplay, mode: 'auto', sunrise: 8, sunset: 20 };
const at = (hour, minute = 0) => new Date(2026, 11, 10, hour, minute);

test('automatic light uses browser-local time including sunrise and excluding sunset', () => {
  for (const [hour, minute, phase] of [[0,0,'night'], [7,59,'night'], [8,0,'day'], [19,59,'day'], [20,0,'night'], [23,59,'night']])
    assert.equal(lightingPhase(auto, at(hour, minute)), phase);
});

test('manual light ignores the clock; transition can reverse and reduced motion snaps', () => {
  assert.equal(lightingPhase({ ...auto, mode: 'day' }, at(3)), 'day');
  assert.equal(lightingPhase({ ...auto, mode: 'night' }, at(12)), 'night');
  const partial = transitionLighting(0, 'night', .25, false);
  assert.ok(partial > 0 && partial < 1);
  assert.ok(transitionLighting(partial, 'day', .1, false) < partial);
  assert.equal(transitionLighting(partial, 'night', .01, true), 1);
  assert.equal(transitionLighting(1, 'day', 4, false), 0);
});

test('display config accepts complete settings, rejects invalid schedules and camera names', () => {
  for (const mode of ['day', 'night', 'auto']) {
    for (const cameraPreset of ['front', 'iso', 'top'])
      assert.equal(validateDisplay({ mode, cameraPreset, sunrise: 0, sunset: 23 }), true);
  }
  for (const bad of [null, {}, {...auto,sunrise:6.5}, {...auto,sunrise:-1}, {...auto,sunset:24},
    {...auto,sunset:8}, {...auto,sunset:7}, {...auto,sunrise:'8'}, {...auto,mode:'off'},
    {...auto,cameraPreset:'back'}, {...auto,mode:['day']}, {...auto,cameraPreset:['top']}, {...auto,typo:true}])
    assert.equal(validateDisplay(bad), false);
});

test('titles accept 1–40 Unicode characters and reject blank/control text or unknown fields', async () => {
  const { validLabel, validTitles } = await import('../src/display-settings.ts');
  assert.equal(validLabel('🌿'.repeat(40)), true);
  for (const bad of ['', '  ', '🌿'.repeat(41), 'a\nb', 'X\u007f', 'x\u0085']) assert.equal(validLabel(bad), false);
  assert.equal(validTitles({pageTitle:'현장',stage7:'완료'}), true);
  assert.equal(validTitles({typo:'현장'}), false);
});

test('team count formatting follows the live count and preserves literal team names', async () => {
  const {formatMemberCount, validTitles} = await import('../src/display-settings.ts');
  assert.equal(formatMemberCount({},5),'분석팀 5명');
  assert.equal(formatMemberCount({teamName:'연구 $& {count}',countFormat:'{count}명 · {team}'},8),'8명 · 연구 $& {count}');
  assert.equal(formatMemberCount({countFormat:'접속 {count}명'},0),'접속 0명');
  assert.equal(validTitles({countFormat:'접속 중'}),false);
});
