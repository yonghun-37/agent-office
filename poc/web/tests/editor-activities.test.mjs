import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesPlace, setPlace } from '../src/editor/activities.ts';

test('bindings include placed ids, all new machines of a tag, and shelf aliases', () => {
  assert.equal(matchesPlace('pkg-new', { id: 'pkg-new', type: 'pkg-dicing-saw' }), true);
  assert.equal(matchesPlace('tag:pkg', { id: 'pkg-new', type: 'pkg-dicing-saw' }), true);
  assert.equal(matchesPlace('tag:analysis', { id: 'h', type: 'histogram' }), true);
  assert.equal(matchesPlace('type:bookshelf', { id: 'new', type: 'binderBookcase' }), true);
  assert.equal(matchesPlace('type:bookshelf', { id: 'new', type: 'kiosk' }), false);
});
test('changing one direct place preserves group rules, owner and custom fields', () => {
  const original = [{ id: 'inspect', owner: 'mira', places: ['tag:pkg'], motion: 'clipboard_check' }];
  const added = setPlace(original, 'inspect', 'new', true);
  assert.deepEqual(added[0], { ...original[0], places: ['tag:pkg', 'new'] });
  assert.deepEqual(setPlace(added, 'inspect', 'new', false), original);
  assert.deepEqual(original[0].places, ['tag:pkg']);
});
