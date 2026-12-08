import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { validateManifest } from '../src/manifest.ts';
import { OfficeState } from '../src/state.ts';
import { conversation } from '../src/chat.ts';

const json = name => JSON.parse(readFileSync(new URL('../public/' + name, import.meta.url)));
const schema = json('manifest.schema.json');
const manifest = json('manifest.json');

test('the shipped manifest passes schema and reference validation', () => {
  assert.equal(validateManifest(manifest, schema), manifest);
});

test('validation identifies invalid coordinates and station references by path', () => {
  const invalid = structuredClone(manifest);
  invalid.office.navigation.nodes['home-leader'] = [0, 0];
  assert.throws(() => validateManifest(invalid, schema), /office\/navigation\/nodes\/home-leader/);
  invalid.office.navigation.nodes['home-leader'] = [0, 0, 0];
  invalid.stations[0].member = 'absent';
  invalid.stations[0].spot = 'absent';
  assert.throws(() => validateManifest(invalid, schema), /stations\/0\/member.*absent[\s\S]*stations\/0\/spot.*absent/);
});

const tool = (name, kind) => ({
  schema_version: 1, event_id: 'event', run_id: 'run', session_id: 'session', step_id: 'call', seq: 1,
  step_type: 'tool', status: 'started', tool_name: name, tool_kind: kind, occurred_at: '2026-12-07T12:00:00Z',
});

test('station name overrides the broad kind in routing, assignment, and chat', () => {
  const config = structuredClone(manifest);
  config.stations.unshift({
    id: 'spc', label: 'SPC 모니터', tool_kinds: [], tool_name_patterns: ['spc_chart_lookup'],
    member: 'research', zone: 'board', prop: { type: 'wallMonitor' }, spot: 'zone-board', requires_cleanroom: false,
  });
  const state = new OfficeState(config);
  const call = tool('spc_chart_lookup', 'sql');
  state.apply(call);
  assert.equal(state.route(call), 'spc');
  assert.equal(state.assignments('run')[0].member.id, 'research');
  assert.equal(state.metrics('run').entries, 0);
  const messages = conversation([call], state.team, []).messages;
  const work = messages.find(message => message.kind === 'work');
  assert.equal(work.memberId, 'research');
  assert.match(work.text, /SPC 모니터.*spc_chart_lookup/);
});

test('unknown calls show the real name at either the default or a configured fallback', () => {
  const call = { ...tool('vendor_custom_call'), label: '사용자 지정 작업' };
  for (const [fallback, member, label] of [['other', 'leader', '기타 도구'], ['catalog', 'steward', '데이터 카탈로그']]) {
    const state = new OfficeState({ ...manifest, default_station: fallback });
    state.apply(call);
    const [task] = state.assignments('run');
    assert.equal(task.member.id, member);
    assert.equal(task.station.label, label);
    const work = conversation([call], state.team, []).messages.find(message => message.kind === 'work');
    assert.match(work.text, new RegExp(label + '.*vendor_custom_call'));
  }
});

test('typed events retain their kind ahead of historical name guesses', () => {
  const state = new OfficeState(manifest);
  const call = tool('mcp:mes_query', 'catalog');
  state.apply(call);
  assert.equal(state.route(call), 'catalog');
  assert.equal(state.metrics('run').entries, 0);
  assert.equal(state.route(tool('mcp:mes_query')), 'terminal');
});

test('an explicit station can request cleanroom access for a name-only event', () => {
  const config = structuredClone(manifest);
  config.stations.push({
    id: 'spc', label: 'SPC 모니터', tool_kinds: ['spc'], tool_name_patterns: ['spc_*'],
    member: 'research', zone: 'cleanroom', prop: { type: 'wallMonitor' },
    position: [11.5, 0, 7.2], spot: [11.5, 0, 8.2], requires_cleanroom: true,
  });
  const state = new OfficeState(validateManifest(config, schema));
  state.apply(tool('clickhouse_query', 'sql'));
  const retrieval = { ...tool('spc_chart_lookup'), seq: 2, event_id: 'second', step_id: 'spc', step_type: 'retrieval' };
  state.apply(retrieval);
  assert.equal(state.assignments('run')[1].station.requires_cleanroom, true);
  assert.deepEqual(state.metrics('run'), { calls: 2, entries: 2 });
  const work = conversation([retrieval], state.team, []).messages.find(message => message.kind === 'work');
  assert.equal(work.memberId, 'research');
});

test('all default and spare characters have office and suit skins and a shared bank', () => {
  const ids = ['leader', 'steward', 'query', 'research', 'structure'];
  assert.deepEqual(manifest.team.members.map(member => [member.character, member.suit]),
    ids.map(id => [id, id + '-suit']));
  for (const id of [...ids, 'spc', 'equipment', 'qa', 'junior', 'senior', 'infra', 'generic']) {
    for (const key of [id, id + '-suit']) {
      const path = manifest.characters[key].asset;
      const file = readFileSync(new URL('../public' + path, import.meta.url));
      const gltf = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)));
      assert.ok(gltf.skins.length);
      assert.equal(gltf.animations, undefined);
      assert.ok(gltf.nodes.some(node => node.name === 'head_top'));
    }
  }
  assert.equal(manifest.characters.default.animationBank, '/assets/characters/animations.glb');
});

test('invalid suit references and recolor keys report the offending member', () => {
  const config = structuredClone(manifest);
  config.team.members[0].suit = 'missing';
  assert.throws(() => validateManifest(config, schema), /team\/members\/0\/suit.*missing/);
  config.team.members[0].suit = 'generic-suit';
  config.team.members[0].recolor = { primary: '#FFFFFF', accent: 'red' };
  assert.throws(() => validateManifest(config, schema), /team\/members\/0\/recolor\/accent/);
});

test('cast rules validate member, station, motion and spare standing places', () => {
  for (const [field, value] of [['member','absent'],['station','absent'],['motions',{working:'bogus',success:'nod_yes',error:'sad'}]]) {
    const config = structuredClone(manifest);
    config.mcp_servers = [{id:'test', match:'*demo*', member:'query', station:'terminal', [field]:value}];
    assert.throws(() => validateManifest(config, schema), new RegExp('mcp_servers/0/' + field));
  }
  const config = structuredClone(manifest);
  config.spare_members = [{id:'equipment',label:'설비',badge:'설비',color:'#123456',home:'missing',lounge:'lounge-near'}];
  assert.throws(() => validateManifest(config, schema), /spare_members\/0\/home/);
});

test('explicit generic server tints apply per call and an untinted server uses its configured base', () => {
  const config = structuredClone(manifest);
  config.mcp_servers = ['#114477','#996633',undefined].map((tint,i) => ({
    id:'server-' + i, match:'vendor' + i, member:'generic', station:'catalog', ...(tint && {tint}),
  }));
  const state = new OfficeState(validateManifest(config,schema));
  for (let i=0;i<3;i++) state.apply({...tool('lookup'),seq:i+1,step_id:String(i),agent_id:'opencode',mcp_server:'vendor' + i});
  assert.deepEqual(state.assignments('run').map(({member}) => member.color), ['#114477','#996633','#686C85']);
  config.mcp_servers[0].tint = 'red';
  assert.throws(() => validateManifest(config,schema), /mcp_servers\/0\/tint/);
});

test('analysis routes resolve instrument IDs and their operator spots', () => {
  const call = tool('validate_freshness', 'sql');
  const state = new OfficeState(manifest);
  assert.equal(state.route(call), 'validation');
  assert.equal(state.route(tool('mcp:stat_distribution', 'sql')), 'histogram');
  assert.equal(state.route(tool('detect_anomaly_spc')), 'anomaly');
  state.apply(call);
  assert.equal(state.assignments('run')[0].member.id, 'steward');
  const config = structuredClone(manifest);
  config.stations.find(s => s.id === 'terminal').fab_route = ['missing'];
  assert.throws(() => validateManifest(config, schema), /fab_route.*missing/);
});
