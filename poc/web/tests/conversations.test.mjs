import assert from 'node:assert/strict';
import test from 'node:test';
import { ConversationPicker, contextMeter, groupChatRuns } from '../src/conversations.ts';

test('the picker restores only an indexed conversation, updates titles, and remembers new conversation', () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (k,v) => values.set(k,v), removeItem: k => values.delete(k) };
  const picker = new ConversationPicker(storage);
  picker.replace([{id:'b',title:'두 번째'}, {id:'a',title:'첫 번째'}]);
  assert.equal(picker.id, '');
  picker.select('a');
  const reopened = new ConversationPicker(storage);
  reopened.replace([{id:'a',title:'새 제목'}]);
  assert.equal(reopened.id, 'a');
  assert.equal(reopened.current.title, '새 제목');
  reopened.replace([]);
  assert.equal(reopened.id, '');
  assert.equal(new ConversationPicker(storage).id, '');
  picker.select('b');
  picker.select('');
  assert.equal(new ConversationPicker(storage).id, '');
});

test('context meter displays the latest token footprint and distinguishes missing data from zero', () => {
  assert.deepEqual(contextMeter({used:0,limit:1000}), {percent:0,nearLimit:false,label:'0 / 1,000 토큰'});
  assert.equal(contextMeter({used:799,limit:1000}).nearLimit,false);
  assert.equal(contextMeter({used:800,limit:1000}).nearLimit,true);
  assert.equal(contextMeter({used:1020,limit:1000}).percent,100);
  assert.equal(contextMeter({used:10,limit:null}).percent,null);
  assert.equal(contextMeter({used:null,limit:1000}).percent,null);
});

test('interleaved runs group by root session in turn order', () => {
  const message = (session_id,run_id) => ({event:{agent_id:'opencode',session_id,run_id}});
  const first = message('a','lot1'), second = message('a','lot2'), other = message('b','lot3');
  const result = groupChatRuns([first,other,second,first]);
  assert.deepEqual([...result.get('a').keys()], ['lot1','lot2']);
  assert.deepEqual(result.get('a').get('lot1'), [first,first]);
  assert.deepEqual([...result.keys()], ['a','b']);
});
