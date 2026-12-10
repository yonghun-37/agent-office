import test from 'node:test'
import assert from 'node:assert/strict'
import { createDefaultOffice } from '../dist/legacy.js'
import { assertOffice } from '../dist/validate.js'
import { deriveNavigation } from '../dist/paths.js'
import { tourPool } from '../dist/projection.js'
import { itemBounds, transform } from '../dist/scene.js'
import { applyBayPreset, bayPresets } from '../dist/presets/index.js'

const defaults = createDefaultOffice()
const members = (office, id) => Object.entries(office.world.items).filter(([, item]) => item.bay === id)
const overlaps = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]
const encloses = (a, b) => a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3]

test('each preset covers its catalog, preserves special-purpose work tags, and is reachable from the air shower', () => {
  assert.deepEqual(
    bayPresets.map((p) => p.id),
    ['pkg', 'hbm', 'reltest', 'metrology'],
  )
  for (const preset of bayPresets) {
    const { office, id } = applyBayPreset(defaults, preset.id)
    const bay = office.world.bays[id]
    const equipment = members(office, id)
    assert.deepEqual(
      equipment.map(([, item]) => item.type),
      preset.groups.flatMap((g) => g.types),
    )
    assert.deepEqual(
      equipment.map(([, item]) => item.type).sort(),
      members(defaults, preset.id)
        .map(([, i]) => i.type)
        .sort(),
    )
    assert.ok(encloses(office.world.rooms[bay.room].bounds, bay.bounds))
    for (const other of Object.values(defaults.world.bays)) assert.ok(!overlaps(other.bounds, bay.bounds))
    const nav = deriveNavigation(office)
    for (const [key, item] of equipment) {
      assert.deepEqual(item.tags, defaults.world.items[item.type].tags)
      assert.ok(encloses(bay.bounds, itemBounds(item)))
      assert.equal(item.pose[3], 0)
      for (const spot of item.workSpots) {
        const [x, , z] = transform(spot.offset, item.pose, item.scale)
        assert.ok(z > item.pose[2])
        assert.ok(encloses(bay.bounds, [x, z, x, z]))
        assert.ok(nav.route('airlock/exit', key + '/' + spot.id).length)
      }
      for (const [otherId, other] of Object.entries(office.world.items)) {
        if (otherId !== key) assert.ok(!overlaps(itemBounds(item), itemBounds(other)), key + '/' + otherId)
      }
    }
    const rows = Map.groupBy(
      equipment.map(([, i]) => i),
      (i) => i.pose[2],
    )
    for (const [index, row] of [...rows.values()].entries())
      for (let i = 1; i < row.length; i++)
        assert.equal(Math.sign(row[i].pose[0] - row[i - 1].pose[0]), index % 2 ? -1 : 1)
    assertOffice(office)
    assert.deepEqual(applyBayPreset(office, preset.id, id).office, office)
  }
})

test('replacing another line keeps unrelated machines, linked selectors and the bay identity across reload', () => {
  const input = structuredClone(defaults)
  input.activities.other.main = 'pkg-wafer-mounter'
  input.activities.other.places = ['pkg-wafer-mounter']
  const { office, id } = applyBayPreset(input, 'metrology', 'pkg', defaults)
  assert.equal(id, 'pkg')
  assert.deepEqual(office.world.items['instrument-sampler'], input.world.items['instrument-sampler'])
  assert.deepEqual(office.activities.other.places, ['type:pkg-wafer-mounter'])
  assert.equal(office.activities.other.main, 'type:pkg-wafer-mounter')
  assert.ok(!office.world.items['pkg-wafer-mounter'])
  const places = tourPool(office, 'metrology-warpage')
  assert.ok(places.some((key) => office.world.items[key].bay === id))
  assertOffice(office)
  assert.deepEqual(
    applyBayPreset(JSON.parse(JSON.stringify(office)), 'metrology', id, defaults).office,
    office,
  )
  assert.equal(input.world.items['pkg-wafer-mounter'].bay, 'pkg')
})

test('same-type replacements preserve authored IDs and canonical process precedence', () => {
  const { office, id } = applyBayPreset(defaults, 'pkg', 'pkg')
  assert.equal(id, 'pkg')
  assert.equal(office.world.items['pkg-back-grinder'].processFrom, 'pkg-wafer-mounter')
  assert.equal(office.world.items['pkg-xray-aoi'].processFrom, 'pkg-final-test-handler')
  assert.deepEqual(office.activities, defaults.activities)
  const hbm = applyBayPreset(defaults, 'hbm', 'hbm').office.world.items
  assert.equal(hbm['hbm-cmp'].processFrom, 'hbm-backside-reveal')
  assert.equal(hbm['hbm-tc-bonder'].processFrom, 'hbm-kgd-prober')
  assert.equal(hbm['hbm-hybrid-bonder'].processFrom, 'hbm-kgd-prober')
})

test('missing bays and disconnected target floors reject the edit atomically', () => {
  assert.throws(() => applyBayPreset(defaults, 'hbm', 'missing'), /베이/)
  const remote = structuredClone(defaults)
  remote.world.rooms.remote = { ...remote.world.rooms.cleanroom, bounds: [100, 100, 120, 120] }
  assert.throws(() => applyBayPreset(remote, 'metrology', undefined, defaults, 'remote'), /동선|연결|도달/)
  assert.deepEqual(Object.keys(remote.world.bays), Object.keys(defaults.world.bays))
})

test('replacement keeps bay identity, signage, authored tags and usable existing floor area', () => {
  const input = structuredClone(defaults)
  const bay = input.world.bays.pkg
  bay.label = 'A동 1라인'
  bay.tags.push('shift-a')
  bay.signPose = [5, 0.09, 27, 90]
  const { office } = applyBayPreset(input, 'metrology', 'pkg', defaults)
  const result = office.world.bays.pkg
  assert.equal(result.label, bay.label)
  assert.deepEqual(result.signPose, bay.signPose)
  assert.ok(result.tags.includes('shift-a') && result.tags.includes('metrology'))
  assert.ok(encloses(result.bounds, bay.bounds))
  assert.deepEqual(applyBayPreset(office, 'metrology', 'pkg', defaults).office, office)
})

test('successive additions select the fab for an office or bay selection and use distinct bay labels', () => {
  let office = defaults
  for (const p of bayPresets) {
    const placement = applyBayPreset(office, p.id, undefined, defaults, 'office')
    for (const i of members(placement.office, placement.id).map(([, i]) => i))
      assert.equal(i.room, 'cleanroom')
    office = placement.office
  }
  const another = applyBayPreset(office, 'reltest', undefined, defaults, 'reltest')
  const names = Object.values(another.office.world.bays).map((b) => b.label)
  assert.equal(new Set(names).size, names.length)
  const ordered = members(another.office, another.id)
  assert.equal(ordered[1][1].processFrom, ordered[0][0])
  assertOffice(another.office)
})

test('a larger replacement in the narrow metrology bay expands into free floor while retaining the original bay', () => {
  const { office } = applyBayPreset(defaults, 'reltest', 'metrology')
  const bounds = office.world.bays.metrology.bounds
  assert.ok(encloses(bounds, defaults.world.bays.metrology.bounds))
  assert.equal(members(office, 'metrology').length, 17)
  assert.deepEqual(applyBayPreset(office, 'reltest', 'metrology').office, office)
})

test('custom footprints and operator positions fit the generated bay and keep neighboring cabinets accessible', () => {
  const templates = structuredClone(defaults)
  const cabinet = templates.world.items['met-bump-aoi']
  cabinet.footprint[1] = -5
  cabinet.footprint[2] = 6
  cabinet.workSpots[0].offset[0] = 7
  const { office, id } = applyBayPreset(defaults, 'metrology', undefined, templates)
  const bounds = office.world.bays[id].bounds
  for (const [key, item] of members(office, id)) {
    const body = itemBounds(item)
    assert.ok(encloses(bounds, body), key + ' extends past bay')
    for (const spot of item.workSpots) {
      const [x, , z] = transform(spot.offset, item.pose, item.scale)
      assert.ok(encloses(bounds, [x, z, x, z]))
      for (const [otherId, other] of members(office, id))
        if (otherId !== key) {
          assert.ok(!overlaps(body, itemBounds(other)), key + ' overlaps ' + otherId)
          assert.ok(!encloses(itemBounds(other), [x, z, x, z]), key + ' operator blocked by ' + otherId)
        }
    }
  }
  assert.deepEqual(applyBayPreset(office, 'metrology', id, templates).office, office)
})
