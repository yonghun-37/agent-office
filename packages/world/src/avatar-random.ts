// Picks a random but plausible avatar look from the catalog.
type Catalog = {
  parts: Record<string, string[]>
  presets: Record<string, { colors: Record<string, string> }>
  hairColorPresets: { hair: string; hairAccent: string }[]
}
export type RandomLook = { parts: Record<string, string | string[]>; colors: Record<string, string> }

const outfit = ['#29394E', '#2F4858', '#4F5F64', '#6B4E3D', '#2E6FD0', '#3C7A5A', '#8A3B3B', '#B7A27A', '#D8D2C4', '#1F2A30', '#5B4B8A', '#C9961E']
const naturalHair = ['#1E1A1B', '#302A2D', '#4A3426', '#6B4A2F', '#8C6A43', '#B89B72', '#9A9A9A']
export const seasonalTops = {
  spring: 'spring-cardigan', summer: 'summer-polo', autumn: 'autumn-vest', winter: 'winter-fairisle',
} as const
export const seasonalHeadwear = ['santa-hat', 'reindeer-band'] as const
const seasonalParts = new Set<string>([...Object.values(seasonalTops), ...seasonalHeadwear])
const hats = new Set(['clean-cap', 'cap', 'beanie', 'pom-beanie', 'bucket-hat', 'bandana'])
const ears = new Set(['headset', 'headphones', 'oversize-headphones'])
const eyewear = new Set(['square-glasses', 'round-glasses', 'safety-glasses', 'round-sunglasses'])

export function randomLook(catalog: Catalog, random: () => number = Math.random): RandomLook {
  const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)]
  const parts: Record<string, string | string[]> = {}
  for (const [slot, ids] of Object.entries(catalog.parts)) {
    if (slot === 'accessories') continue
    // Newly generated teams keep an everyday base outfit when a seasonal overlay ends.
    const everyday = slot === 'top' ? ids.filter(id => !seasonalParts.has(id)) : ids
    if (!everyday.length) continue
    parts[slot] = slot === 'facialHair' && random() < 0.7 && everyday.includes('none') ? 'none' : pick(everyday)
  }
  // At most one item per head area, zero to two in total.
  const chosen: string[] = []
  const groups = [hats, ears, eyewear]
  const pool = (catalog.parts.accessories ?? []).filter(id => !seasonalParts.has(id))
  for (let n = Math.floor(random() * 3); n > 0 && pool.length; n--) {
    const id = pool.splice(Math.floor(random() * pool.length), 1)[0]
    const group = groups.find((g) => g.has(id))
    if (group && chosen.some((c) => group.has(c))) continue
    chosen.push(id)
  }
  parts.accessories = chosen
  const skins = [...new Set(Object.values(catalog.presets).map((p) => p.colors.skin).filter(Boolean))]
  const dyed = random() < 0.3 && catalog.hairColorPresets.length ? pick(catalog.hairColorPresets) : undefined
  const hair = dyed?.hair ?? pick(naturalHair)
  const accent = pick(outfit)
  const colors = {
    skin: skins.length ? pick(skins) : '#EDB99B',
    hair,
    hairAccent: dyed?.hairAccent ?? hair,
    top: pick(outfit),
    topAccent: accent,
    bottom: pick(outfit),
    shoes: pick(['#403C3B', '#1F2A30', '#6B4E3D', '#D8D2C4']),
    accessory: accent,
  }
  return { parts, colors }
}
