import assert from 'node:assert/strict';
import test from 'node:test';
import { PanelChoices } from '../src/office-panel.ts';

const config = (choices = {}) => ({ catalog: [], choices, mapping: [], unmapped: [], editable: true });
const roster = { default_agent: 'office-analyst', agents: [{name: 'office-analyst'}, {name: 'explore'}] };
const roleForAgent = name => name === 'explore' ? 'junior' : name;
const choice = (role, ...activities) => ({ role, activities });

test('agent list combines defaults, roster, saved and observed identities with one leader', () => {
  const model = new PanelChoices(config({ overnight: choice('senior') }), roster, roleForAgent);
  model.observe({ agent_id: 'opencode', subagent_type: 'explore' });
  model.observe({ agent_id: 'office-analyst', subagent_type: 'new-worker' });
  model.observe({ agent_id: 'incoming' });
  assert.deepEqual(model.names, ['leader', 'query', 'steward', 'research', 'structure', 'explore', 'overnight', 'new-worker', 'incoming']);
  assert.deepEqual(model.get('explore'), choice('junior'));
});

test('unsaved choices update ownership immediately and can release an activity for another agent', () => {
  const model = new PanelChoices(config({ leader: choice('leader', 'analysis') }), roster, roleForAgent);
  assert.equal(model.owner('analysis'), 'leader');
  model.set('leader', choice('leader'));
  model.set('explore', choice('research', 'analysis'));
  assert.equal(model.owner('analysis'), 'explore');
  assert.deepEqual(model.payload(), { leader: choice('leader'), explore: choice('research', 'analysis') });
  model.set('explore', choice('junior'));
  model.set('leader', choice('leader', 'analysis'));
  assert.equal(model.dirty, false);
  assert.deepEqual(model.payload(), { leader: choice('leader', 'analysis') });
});

test('polling retains pending edits, picks up untouched choices and clears an edit once persisted', () => {
  const model = new PanelChoices(config({ leader: choice('leader') }), roster, roleForAgent);
  model.set('explore', choice('spc', 'chart'));
  const untouched = choice('equipment', 'inspect');
  model.refresh(config({ leader: choice('leader'), inspector: untouched }));
  assert.deepEqual(model.payload(), {leader: choice('leader'), inspector: untouched, explore: choice('spc', 'chart')});
  assert.ok(model.names.includes('inspector'));
  assert.equal(model.dirty, true);
  model.refresh(config(model.payload()));
  assert.equal(model.dirty, false);
});

test('specialists and agents with matching names remain separately selectable', () => {
  const roster = {default_agent:'steward',agents:[{name:'steward'},{name:'query'}]};
  const model = new PanelChoices(config({query:choice('query','terminal')}),roster,roleForAgent);
  assert.ok(model.names.includes('agent:query'));
  model.observe({agent_id:'opencode',subagent_type:'structure'});
  assert.ok(model.names.includes('agent:structure'));
  assert.equal(model.get('query').role,'query');
});

test('renaming and resetting an agent participate in the save and refresh flow', () => {
  const original = choice('research', 'library');
  const renamed = { ...original, name: '지민' };
  const model = new PanelChoices(config({ research: original }), roster, roleForAgent);
  model.set('research', renamed);
  assert.equal(model.dirty, true);
  assert.deepEqual(model.payload(), { research: renamed });
  model.refresh(config({ research: renamed }));
  assert.equal(model.dirty, false);
  model.set('research', original);
  assert.equal(model.dirty, true);
  assert.deepEqual(model.payload(), { research: original });
});

test('refresh preserves changes to the other settings while a name or role is being edited', () => {
  const original = { ...choice('research', 'library'), name: '지민' };
  const remoteRole = { ...choice('senior', 'library'), name: '지민' };
  const remoteRename = { ...choice('senior', 'library'), name: '민지' };
  const model = new PanelChoices(config({ research: original }), roster, roleForAgent);
  model.set('research', choice('research', 'library'));
  model.refresh(config({ research: remoteRole }));
  assert.deepEqual(model.payload().research, choice('senior', 'library'));

  model.refresh(config({ research: choice('senior', 'library') }));
  model.set('research', choice('junior', 'library'));
  model.refresh(config({ research: remoteRename }));
  assert.deepEqual(model.payload().research, { ...choice('junior', 'library'), name: '민지' });
});

test('appearance edits survive polling while external name changes are merged, and reset clears only the avatar', () => {
  const old = {...choice('generic'), suit:'spc-suit', recolor:{accent:'#123456'}};
  const model = new PanelChoices(config({explore:old}), roster, roleForAgent);
  const avatar = {hair:'braids', colors:{top:'#685188'}};
  model.set('explore', {...old, avatar});
  model.refresh(config({explore:{...old, name:'지민'}}));
  assert.deepEqual(model.payload().explore, {...old, name:'지민', avatar});
  model.refresh(config(model.payload()));
  assert.equal(model.dirty, false);
  model.set('explore', {...old, name:'지민'});
  assert.equal(model.dirty, true);
  model.refresh(config({explore:{...old, name:'민지', avatar}}));
  assert.deepEqual(model.payload().explore, {...old, name:'민지'});
});

test('a gowning edit survives polling and restoring random matches an older choice', () => {
  const original = choice('research', 'library');
  const model = new PanelChoices(config({research: original}), roster, roleForAgent);
  model.set('research', {...original, gowning:'gown_boots'});
  assert.equal(model.dirty, true);
  model.refresh(config({research:{...original, name:'지민'}}));
  assert.deepEqual(model.payload().research, {...original, name:'지민', gowning:'gown_boots'});
  model.set('research', {...model.get('research'), gowning:'random'});
  assert.equal(model.dirty, false);
  model.set('research', {...model.get('research'), role:'junior', gowning:'random'});
  model.refresh(config({research:{...original, name:'지민', gowning:'gown_check'}}));
  assert.equal(model.get('research').role, 'junior');
  assert.equal(model.get('research').gowning, 'gown_check');
});
