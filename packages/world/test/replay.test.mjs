import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { StepNormalizer } from '@agent-office/opencode-adapter';
import { createDefaultOffice, createInterpreter, deriveOht, officeFromLegacy } from '../dist/index.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const frames = (path) => read(path).trim().split('\n').map(JSON.parse);
// These expectations were captured with the v1-final simulator, office state,
// chat grouper and rail planner before retiring those implementations.
const reference = JSON.parse(read('./fixtures/v1-reference.json'));
const office = createDefaultOffice();

function replay(name) {
  const normalizer = new StepNormalizer(['plant_docs', 'plant_catalog', 'plant_clickhouse']);
  const world = createInterpreter(office, 11);
  const steps = frames('../../opencode-adapter/test/fixtures/v2.3.2-' + name + '.jsonl').flatMap((row) =>
    normalizer.normalize(row),
  );
  for (const step of steps) world.apply(step);
  return { steps, scene: world.snapshot() };
}

test('recorded native timeline preserves mapped MCP actors, places and work summaries', () => {
  const { scene } = replay('timeline');
  for (const expected of reference.mappedTools) {
    const assignment = scene.assignments.find((a) => a.activity === expected.activity);
    assert.equal(assignment.actor, expected.actor);
    assert.equal(assignment.place, expected.place);
    assert.equal(assignment.status, 'succeeded');
  }
  assert.equal(
    scene.chat.find((c) => c.kind === 'work' && c.speaker === 'cast/research').text,
    reference.docSummary,
  );
  assert.ok(scene.chat.some((c) => c.kind === 'delegation'));
  assert.ok(scene.chat.some((c) => c.kind === 'reply' && c.speaker === 'agent/office-researcher'));
  assert.deepEqual(
    scene.chat.filter((c) => c.kind === 'todo').map((c) => c.text),
    ['할 일 0/2', '할 일 2/2'],
  );
});

test('recorded speech preserves four final utterances, speaker identities and markdown bytes', () => {
  const { scene } = replay('speech');
  assert.deepEqual(
    scene.chat.filter((c) => c.kind === 'text').map((c) => [c.speaker, c.text]),
    JSON.parse(read('./fixtures/speech.json')),
  );
});

test('a hook-only capture has no observable parent session', () => {
  const { steps, scene } = replay('todo-hooks');
  assert.deepEqual(steps, []);
  assert.deepEqual(scene.chat, []);
  assert.deepEqual(scene.assignments, []);
});

test('bond lift investigation preserves ten assignments, forty machine lamps and grouped reports', () => {
  const world = createInterpreter(officeFromLegacy({}), 11);
  const assignments = [];
  for (const step of frames('./fixtures/bond-lift.jsonl')) {
    const scene = world.apply(step);
    if (step.kind !== 'tool.start') continue;
    const assignment = scene.assignments.find((a) => a.id === step.stepId);
    assignments.push([step.tool, assignment.actor, assignment.place]);
    if (step.tool === 'clickhouse_query') {
      for (const [machine, activity] of Object.entries(reference.linked))
        assert.equal(scene.lights[machine] === 'run', activity === 'terminal', machine);
    }
  }
  assert.deepEqual(assignments, reference.assignments);
  assert.deepEqual(
    world
      .snapshot()
      .chat.filter((c) => c.kind === 'work')
      .map((c) => [c.speaker, c.text]),
    reference.summary,
  );
});

test('all neighbouring production docks retain the recorded stocker/PKG/HBM/test rail network', () => {
  const links = deriveOht(officeFromLegacy({}))
    .links.map((pair) => pair.slice().sort().join('/'))
    .sort();
  assert.deepEqual(links, reference.rails);
});
