import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { planFabRails, railObstacles } from '../src/fab-rails.ts';

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url)));
const fab = manifest.cleanroom;
const station = manifest.stations.find(item => item.prop.type === 'queryTool');
const obstacles = railObstacles(manifest);

test('every shelf bay feeds the separate query hoist and the spine ends at the physical terminal dock', () => {
  const { delivery, network, ports } = planFabRails(fab, station, obstacles);
  assert.equal(ports.length, 22);
  const [[x, y, z], [exitX, , exitZ]] = delivery;
  assert.equal(z, exitZ);
  for (const slot of [...fab.stocker.slots.map(s => s.position), fab.stocker.generic_position]) {
    assert.ok(x <= slot[0] && slot[0] <= exitX && z > slot[2] + 1);
  }
  const [dx,,dz] = fab.query_tool.position;
  assert.deepEqual(delivery.at(-1), [dx, y, dz + 1.2]);
  assert.ok(y - 1.57 > network.nodes[0].position[1] + .25, 'loaded query trolley clears the lower rail');
  assert.ok(!network.nodes.some(n => n.port === 'instrument-terminal'));
  for (let i = 1; i < delivery.length; i++) {
    const a = delivery[i - 1], b = delivery[i];
    assert.ok(a[0] === b[0] || a[2] === b[2]);
    for (const { id, bounds: [l,t,r,s] } of obstacles) {
      if (i === delivery.length - 1 && id === 'instrument-terminal') continue;
      assert.ok(Math.max(a[0], b[0]) <= l || Math.min(a[0], b[0]) >= r ||
        Math.max(a[2], b[2]) <= t || Math.min(a[2], b[2]) >= s, 'service rail crosses ' + id);
    }
  }
});

test('an authored path retains its height and bends unless auto generation is selected', () => {
  const path = [[2,4,-10],[17,4,-10],[17,4,3],[8,4,3]];
  const legacy = { ...fab, oht_path: path };
  delete legacy.oht_auto;
  assert.deepEqual(planFabRails(legacy, station, obstacles).delivery, path);
  assert.equal(planFabRails(legacy, station, obstacles).network, undefined);
  assert.notDeepEqual(planFabRails({ ...legacy, oht_auto: true }, station, obstacles).delivery, path);
});

test('an impossible layout reports the inaccessible process port before replacing the live rail', () => {
  const blocked = [...obstacles, { id: 'new-wall', bounds: [4,8.2,5.5,10.3] }];
  assert.throws(() => planFabRails(fab, station, blocked), /pkg-back-grinder/);
});

test('a terminal rotated into a diagonal aisle keeps a connected delivery spur', () => {
  const rotated = { ...station, yaw: Math.PI / 4 };
  const rectangle = obstacles.map(o => o.id === 'instrument-terminal' ?
    { ...o, bounds: [4.3,-7.5,10.8,-.8] } : o);
  const { dock, delivery } = planFabRails(fab, rotated, rectangle);
  assert.deepEqual(delivery.at(-1), [dock[0], delivery[0][1], dock[2]]);
});

test('a blocked stocker pickup lane identifies the obstruction', () => {
  const blocked = [...obstacles, { id: 'cabinet', bounds: [9,-12.7,10,-11.7] }];
  assert.throws(() => planFabRails(fab, station, blocked), /cabinet/);
});

test('successive plans isolate caller edits and invalidate changed equipment and obstacles in place', () => {
  const layout = structuredClone(fab), blocks = structuredClone(obstacles);
  const office = {id:'office-chair',bounds:[-30,2,-29,3]};
  blocks.push(office);
  const first = planFabRails(layout,station,blocks), original = structuredClone(first);
  first.network.edges.length = 0;
  first.delivery[0][0] += 20;
  first.ports[0].position[2] += 10;
  office.bounds[0] -= 2;
  const second = planFabRails(layout,station,blocks);
  assert.deepEqual(second, original);
  const machine = layout.equipment.find(item=>item.id==='pkg-wire-bonder');
  machine.oht_port = false;
  assert.ok(!planFabRails(layout,station,blocks).ports.some(port=>port.id===machine.id));
  const [x,,z] = second.ports.find(p=>p.id==='pkg-back-grinder').approach;
  office.bounds = [x-.1,z-.1,x+.1,z+.1];
  assert.throws(()=>planFabRails(layout,station,blocks),/pkg-back-grinder/);
});
