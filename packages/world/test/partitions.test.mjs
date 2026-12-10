import assert from 'node:assert/strict'
import test from 'node:test'
import { catalogLayout } from './fixtures/catalog-office.mjs'
import { deriveNavigation } from '../dist/index.js'
import { placeItems, rotateItems } from '../dist/decor.js'

test('a partition placed across an aisle blocks the straight walk and leaves a route around its ends', () => {
  const office = catalogLayout()
  const partitions = Object.values(office.world.items).filter(item => item.tags.includes('partition'))
  assert.equal(new Set(partitions.map(item => item.type)).size, 4)
  const point = z => ({
    type: 'waypoint', label: '작업 지점', pose: [-8, 0, z, 0], room: 'work',
    tags: [], capabilities: [], workSpots: [{ id: 'visit', offset: [0, 0, 0], yawDeg: 0, use: 'work' }],
    oht: false,
  })
  office.world.items = { north: point(2), south: point(6) }
  const walk = o => deriveNavigation(o).route('north/visit', 'south/visit')
  assert.deepEqual(walk(office), ['south/visit'])
  for (const partition of partitions) {
    const placed = placeItems(office, partition, -8, 4, false)
    const [id] = placed.ids
    for (const layout of [placed.office, rotateItems(placed.office, [id], 90)]) {
      const path = walk(layout)
      assert.equal(path.at(-1), 'south/visit')
      assert.ok(path.some(node => node.startsWith('corner/' + id + '/')), partition.type)
      assert.throws(() => placeItems(layout, partition, -8, 4, false), /겹칩니다/)
    }
  }
})
