import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AgentDraft } from '../src/studio/agent-state.ts';
import { memberRouter } from '../src/team.ts';

test('team drafts isolate pending edits and maintain delegation on rename and removal', () => {
  const agents = [{id:'lead', role:'leader', activities:['terminal'], delegates_to:[]}];
  const draft = new AgentDraft(agents,['strong','fast']);
  draft.add();
  assert.equal(draft.current.model, 'fast');
  assert.equal(draft.owner('terminal').id, 'lead');
  draft.agents[0].delegates_to.push('agent-1');
  draft.rename('inspector');
  assert.deepEqual(draft.agents[0].delegates_to, ['inspector']);
  draft.remove();
  assert.deepEqual(draft.agents, agents);
});

test('studio seats named agents only, applies outfits, and never stacks overflow on spare seats', () => {
  const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
  const cap = manifest.team.members.length + manifest.spare_members.length;
  const agents = Array.from({length:cap+1}, (_,i)=>({name:'agent-'+i, role:i===0?'leader':'subagent'}));
  const config = {roster:{default_agent:'agent-0',agents},mapping:[],catalog:[],choices:{
    'agent-1':{role:'intern', suit:'process-suit', name:'검토자', activities:[]}
  }};
  const team = memberRouter(manifest, undefined, config);
  assert.equal(team.members.filter(team.isRegular).length,cap);
  assert.equal(team.members.find(m=>m.displayName==='검토자').suit,'process-suit');
  assert.ok(![...team.cards.values()].some(a=>a.name===agents.at(-1).name));
  config.roster.agents = [agents[0]];
  const reduced = memberRouter(manifest,undefined,config);
  assert.deepEqual(reduced.members.filter(reduced.isRegular).map(m=>m.id), ['leader']);
});
