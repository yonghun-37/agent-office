import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomLook } from '../src/avatar-random.ts'
import { seasonalTops, seasonalHeadwear } from '@agent-office/world/avatar-random'

const catalog = JSON.parse(readFileSync(new URL('../../../assets/runtime/characters/avatar-catalog.json', import.meta.url), 'utf8'))

function seeded(seed) {
  // mulberry32
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let t = seed
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

test('random looks only use catalog parts and valid colours', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const look = randomLook(catalog, seeded(seed))
    for (const [slot, id] of Object.entries(look.parts)) {
      if (slot === 'accessories') continue
      assert.ok(catalog.parts[slot].includes(id), slot + '/' + id)
    }
    assert.ok(!Object.values(seasonalTops).includes(look.parts.top))
    assert.ok(look.parts.accessories.every(id => !seasonalHeadwear.includes(id)))
    assert.ok(look.parts.accessories.length <= 2)
    for (const id of look.parts.accessories) assert.ok(catalog.parts.accessories.includes(id))
    for (const value of Object.values(look.colors)) assert.match(value, /^#[0-9A-Fa-f]{6}$/)
  }
})

test('random looks never stack two hats and vary between draws', () => {
  const hats = ['clean-cap', 'cap', 'beanie', 'pom-beanie', 'bucket-hat', 'bandana']
  const hairs = new Set()
  for (let seed = 1; seed <= 200; seed++) {
    const look = randomLook(catalog, seeded(seed))
    assert.ok(look.parts.accessories.filter((id) => hats.includes(id)).length <= 1)
    hairs.add(look.parts.hair)
  }
  assert.ok(hairs.size > 10)
})
