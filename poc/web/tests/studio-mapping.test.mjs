import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assignRule, suggestActivity, testRules, toolKey} from '../src/studio/rules.ts';
import {memberRouter} from '../src/team.ts';

test('tester and exact overrides use ordered glob, literal punctuation and case-insensitive description keywords', () => {
  const rules = [{match:'fab:*',activity:'terminal'}, {match:'keyword:outlier',activity:'anomaly'}];
  const key = toolKey('fab', 'fab_inspect');
  assert.equal(testRules(rules,key,'Outlier detection'),0);
  const updated = assignRule(rules,key,'validation','Outlier detection');
  assert.equal(testRules(updated,key),0);
  assert.equal(updated[0].activity,'validation');
  assert.equal(testRules(updated,'fab:other'),1);
  assert.equal(testRules(updated,'inspect','Outlier detection'),2);
  assert.equal(testRules([{match:'a[1]?',activity:'other'}],'a1x'),-1);
  assert.equal(suggestActivity({tool:'inspect',server:'fab',description:'histogram sample'}),'histogram');
});

test('custom fab group selects matching operator spot, plays explicit motion, and uses chat verb', () => {
  const world = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url),'utf8'));
  const motion = {working:'typing',success:'nod_yes',error:'error_shock'};
  const config = {choices:{},mapping:[{match:'keyword:quality',activity:'fab-study'}],
    tool_descriptions:{'lab:inspect':'quality inspection'}, catalog:[
      {id:'fab-study',label:'팹 분석',chat_verb:'샘플 검토',station:'terminal',requires_cleanroom:true,places:['tag:pkg'],motion:'inspect_crouch',motions:motion},
      {id:'other',label:'책상 작업',station:'other',places:['other'],requires_cleanroom:false,motions:motion},
    ]};
  const team = memberRouter(world,undefined,config);
  const event = {agent_id:'opencode',step_type:'tool',tool_name:'lab_inspect',mcp_server:'lab',run_id:'run',step_id:'step'};
  const activity = team.activityFor(event);
  assert.equal(activity.chat_verb,'샘플 검토');
  assert.equal(activity.motions.working,'inspect_crouch');
  assert.ok(activity.station.id.startsWith('pkg-'));
  assert.ok(activity.station.spot.startsWith('fab-service-'));
  assert.equal(team.stationFor({...event,tool_name:'lab_other'}).id,'other');
  assert.equal(team.stationFor({...event,mcp_server:null,tool_name:'subagent'}),undefined);
});
