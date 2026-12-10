import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { StepNormalizer } from '@agent-office/opencode-adapter';
import { createDefaultOffice, createInterpreter } from '../dist/index.js';
import { fixture } from '../../../opencode/fixtures/plugin-harness.mjs';
import { OfficeState } from '../../../poc/web/src/state.ts';
import { conversation } from '../../../poc/web/src/chat.ts';
import { PkgEquipment } from '../../../poc/web/src/pkg-equipment.ts';

const repo = new URL('../../../', import.meta.url);
const read = (file) => readFileSync(new URL(file, repo), 'utf8');
const frames = (path) => read(path).trim().split('\n').filter(Boolean).map(JSON.parse);
const manifest = JSON.parse(read('poc/web/public/manifest.json'));
const office = createDefaultOffice();
const config = {
  mapping: JSON.parse(read('opencode/activity-map.example.json')).rules,
  catalog: manifest.stations.map((s) => ({
    ...s,
    station: s.id,
    label: office.activities[s.id].label,
    chat_verb: office.activities[s.id].verb,
  })),
  choices: Object.fromEntries(
    manifest.team.members.map((m) => [
      m.id,
      { role: m.id, activities: manifest.stations.filter((s) => s.member === m.id).map((s) => s.id) },
    ]),
  ),
};
const oldPlace = (id) =>
  manifest.stations.find((s) => s.id === id)?.requires_cleanroom ? 'instrument-' + id : 'resource-' + id;

async function replay(t, path) {
  const h = await fixture(t);
  const normalizer = new StepNormalizer(['plant_docs', 'plant_catalog', 'plant_clickhouse']);
  const world = createInterpreter(office, 11),
    steps = [];
  for (const row of frames(path)) {
    if (row.hook) await h.hooks[row.hook](row.event);
    else await h.replay(row);
    for (const step of normalizer.normalize(row)) {
      steps.push(step);
      world.apply(step);
    }
  }
  const events = h.events.map((e, i) => ({ ...e, seq: i + 1 }));
  const old = new OfficeState(manifest, undefined, config);
  for (const e of events) old.apply(e);
  return { events, old, steps, scene: world.snapshot(), chat: conversation(events, old.team).messages };
}

test('recorded native timeline preserves every mapped MCP actor, place and work summary', async (t) => {
  const r = await replay(t, 'opencode/fixtures/v2.3.2-timeline.jsonl');
  const mapped = r.events.filter((e) => e.step_type === 'tool' && e.status === 'started' && e.mcp_server);
  assert.equal(mapped.length, 2);
  for (const e of mapped) {
    const a = r.scene.assignments.find((a) => a.activity === r.old.team.stationFor(e).id);
    assert.equal(a.actor, 'cast/' + r.old.team.resolve(e).id);
    assert.equal(a.place, oldPlace(r.old.team.stationFor(e).id));
    assert.equal(a.status, 'succeeded');
  }
  const oldDocs = r.chat.find((c) => c.kind === 'work' && c.memberId === 'research');
  assert.equal(
    r.scene.chat.find((c) => c.kind === 'work' && c.speaker === 'cast/research').text,
    oldDocs.text,
  );
  assert.ok(r.scene.chat.some((c) => c.kind === 'delegation'));
  assert.ok(r.scene.chat.some((c) => c.kind === 'reply' && c.speaker === 'agent/office-researcher'));
  assert.deepEqual(
    r.scene.chat.filter((c) => c.kind === 'todo').map((c) => c.text),
    ['할 일 0/2', '할 일 2/2'],
  );
});

test('recorded speech preserves four final utterances, speaker identities and markdown bytes', async (t) => {
  const r = await replay(t, 'opencode/fixtures/v2.3.2-speech.jsonl');
  const speech = r.chat.filter((row) => row.speechKind),
    native = r.scene.chat.filter((row) => row.kind === 'text');
  assert.equal(speech.length, 4);
  assert.deepEqual(
    native.map((c) => [c.speaker, c.text]),
    speech.map((c) => [c.memberId === 'junior' ? 'agent/office-researcher' : 'agent/office-analyst', c.text]),
  );
});
test('hook-only capture alone has no native or legacy parent session', async (t) => {
  const r = await replay(t, 'opencode/fixtures/v2.3.2-todo-hooks.jsonl');
  assert.deepEqual(r.steps, []);
  assert.deepEqual(r.chat, []);
  assert.deepEqual(r.scene.assignments, []);
});

function simulatorEvents() {
  return JSON.parse(
    execFileSync(
      'python3',
      [
        '-c',
        [
          'import contextlib,io,json',
          'from poc.collector import simulator as s',
          'events=[]',
          's.post=lambda _,e:events.append(e)',
          's.sleep=lambda _:None',
          'with contextlib.redirect_stdout(io.StringIO()): s.simulate_analysis("",1,0,1,"bond_lift","2026-12-07")',
          'print(json.dumps(events))',
        ].join('\n'),
      ],
      {
        cwd: fileURLToPath(repo),
        encoding: 'utf8',
        env: { ...process.env, AGENT_OFFICE_DISABLE_DOTENV: '1', PYTHONDONTWRITEBYTECODE: '1' },
      },
    ),
  );
}
function checkV1(rows) {
  const old = new OfficeState(manifest, undefined, config),
    world = createInterpreter(office, 11),
    events = [];
  for (const [i, input] of rows.entries()) {
    const e = { ...input, seq: input.seq ?? i + 1 };
    events.push(e);
    old.apply(e);
    if (e.step_type !== 'tool') continue;
    const scene = world.apply({
      id: e.event_id,
      stepId: e.step_id,
      sessionID: e.session_id,
      lot: e.run_id,
      created: Date.parse(e.occurred_at),
      kind: e.status === 'started' ? 'tool.start' : 'tool.end',
      agent: e.agent_id,
      tool: e.tool_name,
      server: e.mcp_server,
      status: e.status,
      metrics: e.artifact?.metrics,
    });
    const a = scene.assignments.find((x) => x.id === e.step_id),
      base = old.team.stationFor(e);
    if (!base || !a || a.activity === 'other') continue;
    assert.equal(a.place, oldPlace(base.id));
    assert.equal(a.actor, 'cast/' + old.team.resolve(e).id);
    if (e.status === 'started' && base.requires_cleanroom) {
      // Execute the original machine's update function with its lamp driver
      // replaced by a recorder. This compares the linked-instrument semantics
      // without a renderer, renderer timing or a browser.
      for (const m of manifest.cleanroom.equipment) {
        let active;
        PkgEquipment.prototype.update.call(
          {
            mount: { name: m.id },
            instrument: m.linked_instrument,
            setBusy(v) {
              active = v;
            },
          },
          0,
          new Set([base.id]),
          true,
        );
        assert.equal(scene.lights[m.id] === 'run', active, m.id);
      }
    }
  }
  const state = world.snapshot(),
    oldChat = conversation(events, old.team).messages;
  return { state, oldChat };
}
test('web browser regression scenario matches all ten tool assignments, linked equipment lamps and grouped work lines', () => {
  const events = simulatorEvents(),
    r = checkV1(events);
  assert.equal(r.state.assignments.length, 10);
  for (const row of r.state.chat.filter((c) => c.kind === 'work'))
    assert.ok(
      r.oldChat.some((old) => old.text === row.text && 'cast/' + old.memberId === row.speaker),
      row.text,
    );
});
for (const f of readdirSync(new URL('poc/web/public/', repo)).filter((f) => f.endsWith('.jsonl'))) {
  test('public recording ' + f, () => checkV1(frames('poc/web/public/' + f)));
}

test('every neighbouring pair of production docks agrees with the v1 stocker/PKG/HBM/test rail planner', async () => {
  const { mergeLayout } = await import('../../../poc/web/src/editor/model.ts');
  const { planFabRails, railObstacles } = await import('../../../poc/web/src/fab-rails.ts');
  const { deriveOht } = await import('../dist/index.js');
  const m = mergeLayout(manifest, { version: 1, items: {} });
  const old = planFabRails(
    m.cleanroom,
    m.stations.find((s) => s.id === 'terminal'),
    railObstacles(m),
  ).network;
  const pairs = (n) => n.links.map((pair) => pair.slice().sort().join('/')).sort();
  assert.equal(old.links.length, 33);
  assert.deepEqual(pairs(deriveOht(office)), pairs(old));
});
