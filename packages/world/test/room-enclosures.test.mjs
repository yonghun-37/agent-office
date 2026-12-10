import assert from 'node:assert/strict'
import test from 'node:test'
import { createDefaultOffice, defaultLayoutRecipe, deriveNavigation, generateOfficeLayout, repairOfficeWindows } from '../dist/index.js'
import { addSpace, duplicateSpace, resizeRoom } from '../dist/decor.js'

const enclosed = (office, id) => Object.values(office.world.walls).filter(w => w.room === id && w.kind === 'glass')
const room = (kind, bounds) => ({ kind, label: kind, bounds, finish: 'tile', ...(kind === 'office' ? {} : { parent: 'office' }) })
const point = (room, x, z) => ({ room, type: 'waypoint', label: room, pose: [x,0,z,0], tags: [], capabilities: [],
  workSpots: [{id:'visit', offset:[0,0,0], yawDeg:0, use:'work'}], oht:false })

test('default and wizard enclose office rooms with an aisle door, leaving work areas and fab equipment open', () => {
  const base = createDefaultOffice(['agent/editor'])
  for (const office of [base, generateOfficeLayout(base, defaultLayoutRecipe(['agent/editor']))]) {
    for (const id of ['meeting','meeting-2','lounge','office-analysis']) {
      const walls = enclosed(office, id)
      assert.equal(walls.length, 4, id)
      const [door] = walls.filter(w => w.openings.length)
      assert.ok(door, id)
      const [l,,r] = office.world.rooms[id].bounds
      const aisleEdge = r < -17 ? r : l
      assert.equal(door.from[0], aisleEdge)
      assert.equal(door.to[0], aisleEdge)
    }
    assert.deepEqual(['part-cpkg','part-spkg','analysis'].flatMap(id => enclosed(office,id)), [])
    assert.ok(!Object.keys(office.world.items).some(id => id.startsWith('part-partition-')))
    const nav = deriveNavigation(office)
    for (const [id, item] of Object.entries(office.world.items).filter(([, i]) => i.room === 'lounge' || i.room === 'meeting' || i.deskOwner)) {
      for (const spot of item.workSpots) {
        const route = nav.route('entrance/inside', id + '/' + spot.id)
        assert.ok(route.length, id)
        if (item.deskOwner) continue
        const door = enclosed(office, item.room).find(w => w.openings.length)
        const [x, z] = door.from
        const { at, width } = door.openings[0]
        const walk = ['entrance/inside', ...route].map(key => nav.nodes[key])
        assert.ok(walk.slice(1).some(([ex, , ez], index) => {
          const [sx, , sz] = walk[index]
          if (sx === ex) return false
          const fraction = (x - sx) / (ex - sx)
          const crossZ = sz + (ez - sz) * fraction
          return fraction >= 0 && fraction <= 1 && Math.abs(crossZ - z - at) < width / 2
        }), id + ' enters through the aisle door')
      }
    }
  }
})

test('adjacent occupied rooms share one wall, preserve a split authored doorway and can both reach the lobby', () => {
  const office = createDefaultOffice()
  office.world = {rooms:{office:room('office',[0,0,30,24]), a:room('meeting',[2,2,12,12]), b:room('archive',[12,2,24,12])},
    items:{left:point('a',7,7), right:point('b',18,7)}, bays:{}, walls:{
      doorLeft:{kind:'glass',room:'a',from:[2,12],to:[5,12],openings:[]},
      doorRight:{kind:'glass',room:'a',from:[9,12],to:[12,12],openings:[]}}}
  const repaired = repairOfficeWindows(office).office
  const walls = Object.values(repaired.world.walls).filter(w => w.kind === 'glass')
  assert.equal(walls.filter(w => w.from[0] === 12 && w.to[0] === 12).length,1)
  assert.equal(walls.filter(w => w.from[1] === 12 && w.to[1] === 12 && w.from[0] < 12).length,2)
  assert.deepEqual(repaired.world.walls.doorLeft, office.world.walls.doorLeft)
  const nav = deriveNavigation(repaired)
  for (const id of ['left','right']) assert.ok(nav.route('entrance/inside',id+'/visit').length)
  assert.equal(repairOfficeWindows(repaired).office, repaired)
})

test('new and copied rooms have reachable doors and resized walls follow their floor', () => {
  const source = createDefaultOffice()
  const {office, id} = addSpace(source,'meeting','office')
  const copy = duplicateSpace(office, id)
  const [l,n,r,s] = copy.office.world.rooms[copy.id].bounds
  const edited = resizeRoom(copy.office, copy.id, [l,n,r,s+2])
  const nav = deriveNavigation(edited)
  for (const key of [copy.id,id]) {
    const partitions = enclosed(edited, key)
    assert.ok(partitions.length > 0)
    assert.ok(partitions.some(w => w.openings.length))
    const [x,z,ex,ez] = edited.world.rooms[key].bounds
    for (const w of partitions) assert.ok((w.from[0] === w.to[0] && [x,ex].includes(w.from[0]))
      || (w.from[1] === w.to[1] && [z,ez].includes(w.from[1])))
    for (const [itemId,i] of Object.entries(edited.world.items).filter(([,i]) => i.room === key))
      for (const spot of i.workSpots) assert.ok(nav.route('entrance/inside',itemId+'/'+spot.id).length)
  }
})

test('the catalog archive preserves the through route from the lobby to the rear meeting room', async () => {
  const { catalogLayout } = await import('./fixtures/catalog-office.mjs')
  const office = repairOfficeWindows(catalogLayout()).office
  const nav = deriveNavigation(office)
  for (const [id, item] of Object.entries(office.world.items)) {
    if (!['archive','meeting-2'].includes(item.room)) continue
    for (const spot of item.workSpots) assert.ok(nav.route('entrance/inside', id+'/'+spot.id).length, id)
  }
})

test('an unrelated unreachable spot does not add doors to reachable rooms', () => {
  const base = createDefaultOffice()
  base.world.items.isolated = point('office', -17, 0)
  const corners = [[-18,-1],[-16,-1],[-16,1],[-18,1]]
  for (let i=0; i<4; i++) {
    base.world.walls['box-' + i] = {room:'office', kind:'glass', from:corners[i], to:corners[(i+1)%4], openings:[]}
  }
  const office = repairOfficeWindows(base).office
  assert.equal(enclosed(office,'lounge').flatMap(w => w.openings).length, 1)
})

test('a desk and its work spot straddling the room edge keep their floor clearance', () => {
  const base = createDefaultOffice()
  const desk = { ...point('meeting', 7, 12), footprint: [-1,-1,1,1] }
  base.world = { rooms: { office: room('office',[0,0,16,24]), meeting: room('meeting',[2,2,12,12]) },
    walls: {}, bays: {}, items: { desk } }
  const office = repairOfficeWindows(base).office
  const south = enclosed(office,'meeting').filter(w => w.from[1] === 12 && w.to[1] === 12)
  assert.ok(south.length)
  assert.ok(south.every(w => w.to[0] < 6 || w.from[0] > 8))
  assert.ok(deriveNavigation(office).route('entrance/inside','desk/visit').length)
})
