import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultOffice,
  assertOffice,
  createInterpreter,
  deriveNavigation,
  deriveOht,
  tourPool,
} from '../dist/index.js';

test('default project derives real desks, routes, production docks and independent analysis indicators', () => {
  const office = createDefaultOffice();
  assertOffice(office);
  assert.equal(Object.keys(office.activities).length, 16);
  assert.ok(office.world.items['desk-query']);
  assert.ok(tourPool(office, 'terminal').includes('instrument-terminal'));
  const nav = deriveNavigation(office);
  assert.ok(
    nav.route('desk-query/operator', 'instrument-terminal/operator').some((n) => n.includes('airlock')),
  );
  const oht = deriveOht(office);
  assert.deepEqual(Object.keys(office.world.bays), ['pkg']);
  assert.equal(office.world.bays.pkg.label, 'C.PKG');
  assert.equal(Object.values(office.world.items).filter((item) => item.bay === 'pkg').length, 12);
  assert.ok(!Object.values(office.world.items).some((item) => /^(hbm|rt|met)-/.test(item.type)));
  const docks = oht.nodes.flatMap((n) => n.port ?? []);
  assert.equal(docks.length, 12);
  assert.ok(docks.every((id) => id === 'instrument-stocker' || office.world.items[id].bay === 'pkg'));
  assert.equal(oht.links.length, docks.length - 1);
  assert.ok(
    !oht.nodes.some((n) => ['terminal', 'histogram', 'pkg-xray-aoi', 'hbm-xray-sat'].includes(n.port)),
  );
});

test('measurement rules send fresh offices to an available inspection station', () => {
  const office = createDefaultOffice(['agent/analyst']);
  for (const tool of ['measure', 'measure_warpage', 'measure_thickness', 'sam', 'xray', 'shear', 'pull']) {
    const [work] = createInterpreter(office).apply({
      id: 'one', sessionID: 'fresh', kind: 'tool.start', created: 0, tool,
    }).assignments;
    assert.equal(work.place, tool === 'xray' ? 'pkg-xray-aoi' : 'instrument-validation', tool);
    assert.equal(work.spot, work.place + '/operator');
  }
});

test('catalog metrology equipment receives specific measurement calls when placed', async () => {
  const { optionalEquipmentTemplates, placeItems } = await import('../dist/decor.js');
  let office = createDefaultOffice(['agent/analyst']);
  const templates = optionalEquipmentTemplates('cleanroom').filter((i) => i.tags.includes('metrology'));
  for (const [index, item] of templates.entries()) {
    const x = 5 + (index % 6) * 7;
    const z = 39 + Math.floor(index / 6) * 7;
    office = placeItems(office, item, x, z, false).office;
  }
  const nav = deriveNavigation(office);
  const instruments = Object.entries(office.world.items).filter(([, i]) => i.tags.includes('metrology'));
  const ports = new Set(deriveOht(office).nodes.map((n) => n.port));
  assert.equal(instruments.length, 12);
  assert.equal(new Set(instruments.map(([, i]) => i.type)).size, instruments.length);
  for (const [id, i] of instruments) {
    assert.ok(i.tags.includes(i.type), id);
    assert.equal(i.oht, false, id);
    assert.ok(!ports.has(id), id);
    assert.ok(nav.route('desk-query/operator', id + '/operator').some((n) => n.includes('airlock')), id);
  }
  const events = [
    ['measure', '', null],
    ['measure_warpage', '', 'met-shadow-moire'],
    ['scan', 'Measure film thickness', 'met-film-ellipsometer'],
    ['read_sam_scan', '', 'met-acoustic-scan'],
    ['inspect', 'Run a C-SAM inspection', 'met-acoustic-scan'],
    ['sam', '', 'met-acoustic-scan'],
    ['pull', '', 'met-wire-pull'],
    ['pull', '', 'met-wire-pull', 'fab_metrology'],
    ['sam', '', 'met-acoustic-scan', 'inspection'],
    ['inspect', 'Xray measurement', 'met-xray-laminography'],
    ['die_shear', '', 'met-die-shear'],
    ['load', 'Wire pull measurement', 'met-wire-pull'],
  ];
  for (const [tool, description, expected, server] of events) {
    const scene = createInterpreter(office).apply({
      id: 'one', sessionID: 'metrology', kind: 'tool.start', created: 0, tool, description, server,
    });
    const [work] = scene.assignments;
    assert.ok(office.world.items[work.place]?.tags.includes('metrology'), tool);
    if (expected) assert.equal(work.place, expected + '-1', tool);
    assert.equal(work.spot, work.place + '/operator');
    assert.equal(scene.lights[work.place], 'run');
  }
  const [existing] = createInterpreter(office).apply({
    id: 'known', sessionID: 'catalog', kind: 'tool.start', created: 0,
    server: 'sensor_catalog', tool: 'measure', description: 'Measure xray data',
  }).assignments;
  assert.equal(existing.activity, 'catalog');
  for (const tool of ['sample_rows', 'git_pull', 'git:pull', 'list_pull_requests']) {
    const [work] = createInterpreter(office).apply({
      id: 'other', sessionID: 'query', kind: 'tool.start', created: 0, tool,
    }).assignments;
    assert.equal(work.activity, 'other', tool);
  }
});

test('invalid references, duplicate desks, cycles and foreign data cannot be saved', () => {
  for (const change of [
    (o) => o.schemaVersion++,
    (o) => (o.world.rooms.office.parent = 'office'),
    (o) => (o.world.items['desk-query'].deskOwner = o.world.items['desk-leader'].deskOwner),
    (o) => (o.activities.terminal.main = 'missing'),
    (o) => (o.display.token = 'secret'),
  ]) {
    const o = createDefaultOffice(['agent/analyst']);
    change(o);
    assert.throws(() => assertOffice(o));
  }
});

test('tool end and late redelivery cannot resurrect a tour; scenes and chat use one assignment', () => {
  const o = createDefaultOffice();
  const a = createInterpreter(o, 42);
  const step = {
    id: 's',
    sessionID: 'ses',
    created: 10,
    kind: 'tool.start',
    callID: 'c',
    agent: 'alice',
    tool: 'clickhouse_query',
    server: 'plant_clickhouse',
  };
  const s = a.apply(step);
  assert.equal(s.assignments[0].place, 'instrument-terminal');
  assert.equal(s.lights['instrument-terminal'], 'run');
  assert.equal(s.lights['pkg-back-grinder'], 'run');
  assert.ok(s.chat.some((row) => row.speaker === s.assignments[0].actor));
  a.apply({ ...step, id: 'e', kind: 'tool.end', status: 'failed' });
  a.apply({ ...step, id: 'old' });
  assert.equal(a.snapshot().lights['instrument-terminal'], 'down');
  const b = createInterpreter(o, 42);
  assert.deepEqual(b.apply(step), s);
});

test('simultaneous calls reserve distinct spots, queue a busy owner, then release on completion', () => {
  const office = createDefaultOffice(),
    interpreter = createInterpreter(office, 7);
  const step = { sessionID: 's', created: 0, agent: 'a', kind: 'tool.start', tool: 'clickhouse_query' };
  interpreter.apply({ ...step, id: 'a', callID: '1' });
  const both = interpreter.apply({ ...step, id: 'b', callID: '2' }).assignments;
  assert.equal(both[1].status, 'waiting');
  assert.equal(both[1].spot, null);
  const released = interpreter.apply({
    ...step,
    id: 'c',
    kind: 'tool.end',
    status: 'succeeded',
    callID: '1',
  });
  assert.equal(released.assignments[1].status, 'running');
  assert.equal(released.assignments[1].spot, released.assignments[0].spot);
});

test('native abort releases active and queued work; a configured gown keeps its matched return clip', () => {
  const o = createDefaultOffice(['agent/r']);
  o.avatars['agent/r'] = { gowning: 'gown_wave' };
  const interp = createInterpreter(o, 42);
  const s = { sessionID: 's', created: 0, agent: 'r', kind: 'tool.start', tool: 'clickhouse_query' };
  interp.apply({ ...s, id: '1', callID: '1' });
  const opened = interp.apply({ ...s, id: '2', callID: '2' });
  assert.equal(opened.assignments[0].gowning.ungown, 'degown_wave');
  const ended = interp.apply({
    ...s,
    id: 'cancel',
    kind: 'session.status',
    timelineKind: 'execution',
    status: 'cancelled',
  });
  assert.ok(ended.assignments.every((a) => a.status === 'cancelled'));
  assert.equal(ended.lights['instrument-terminal'], 'idle');
});

test('legacy rotated machine, desk owner, labels and custom activity survive overlay migration', async () => {
  const { officeFromLegacy } = await import('../dist/index.js');
  const o = officeFromLegacy({
    layout: {
      version: 1,
      items: {
        'new-machine': {
          type: 'pkg-die-bonder',
          label: 'QA',
          x: 41,
          z: -7,
          yaw: 90,
          color: '#112233',
          accent: '#abcdef',
          linked_instrument: 'sampler',
          visitable: false,
        },
        'desk-query': { x: -13, z: 13, yaw: 180, desk_owner: 'strict-reader' },
      },
    },
    activities: {
      activities: [
        { id: 'test', label: 'Check', chat_verb: '검토', zone: 'office', places: ['type:workstation'] },
      ],
    },
    team: { agents: { 'strict-reader': { name: '진우', activities: ['test'] } } },
    officeConfig: {
      choices: { 'strict-reader': { role: 'query', gowning: 'gown_check', activities: ['test'] } },
      titles: { teamName: '현장' },
    },
    activityMap: { rules: [{ match: 'keyword:inspect', activity: 'test' }] },
  });
  const machine = o.world.items['new-machine'];
  assert.deepEqual(machine.pose, [41, 0, -7, 90]);
  assert.equal(machine.style['#e8f0eb'], '#112233');
  assert.equal(machine.label, 'QA');
  assert.equal(machine.oht, true);
  assert.equal(machine.visitable, false);
  assert.ok(!tourPool(o, 'terminal').includes('new-machine'));
  assert.equal(o.world.items['desk-query'].deskOwner, 'agent/strict-reader');
  assert.equal(o.activities.test.owner, 'agent/strict-reader');
  assert.equal(o.avatars['agent/strict-reader'].gowning, 'gown_check');
  assert.equal(o.display.titles.teamName, '현장');
  const s = createInterpreter(o).apply({
    id: '1',
    kind: 'tool.start',
    created: 0,
    agent: 'other',
    sessionID: 's',
    tool: 'go',
    description: 'inspect notes',
  });
  assert.equal(s.assignments[0].activity, 'test');
  assert.ok(
    Object.values(o.world.items).some(
      (i) => i.type === 'workstation' && i === o.world.items[s.assignments[0].place],
    ),
  );
});

test('a sealed internal wall makes an explicit work spot unreachable until the opening is restored', () => {
  const o = createDefaultOffice();
  const room = { kind: 'office', label: 'work', bounds: [0, 0, 8, 5], finish: 'carpet' };
  const desk = (x) => ({
    type: 'workstation',
    label: 'desk',
    room: 'office',
    pose: [x, 0, 2, 0],
    capabilities: ['seat'],
    tags: [],
    workSpots: [{ id: 'work', offset: [0, 0, 0], yawDeg: 0, use: 'work' }],
    oht: false,
  });
  o.world = {
    rooms: { office: room },
    bays: {},
    items: { a: desk(1), b: desk(7) },
    walls: { wall: { room: 'office', from: [4, 0], to: [4, 5], kind: 'glass', openings: [] } },
  };
  o.activities = { other: { label: 'Work', verb: 'Work', zone: 'office', places: ['cap:seat'] } };
  o.rules = [];
  o.parts[0].areaId = 'office';
  o.parts[0].memberIds = [];
  o.lines = [];
  assert.throws(() => assertOffice(o), /unreachable/);
  o.world.walls.wall.openings.push({ at: 2.5, width: 2, toRoom: 'office' });
  assertOffice(o);
});
