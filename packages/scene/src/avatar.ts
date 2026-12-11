import { seasonalHeadwear, seasonalTops } from '@agent-office/world/avatar-random'
import { sceneHash, type OfficeTheme } from '@agent-office/world/scene'
import type { TeamMember } from './types.js'

export const avatarColorSlots = [
  'skin',
  'hair',
  'hairAccent',
  'top',
  'topAccent',
  'bottom',
  'shoes',
  'accessory',
] as const
export type AvatarColors = Record<(typeof avatarColorSlots)[number], string>
export const avatarPartSlots = [
  'body',
  'eyes',
  'brows',
  'mouth',
  'hair',
  'facialHair',
  'top',
  'bottom',
  'shoes',
] as const
export type AvatarLook = Record<(typeof avatarPartSlots)[number], string> & {
  accessories: string[]
  colors: AvatarColors
}

export interface AvatarSuit {
  shell: string
  overlay: string
}
export interface HairColorPreset {
  id: string
  label: string
  hair: string
  hairAccent: string
  stops?: string[]
}

export interface AvatarCatalog {
  suits: Record<string, AvatarSuit>
  parts: Record<(typeof avatarPartSlots)[number] | 'accessories', string[]>
  presets: Record<string, AvatarLook>
  hairColorPresets: HairColorPreset[]
  twoToneHair: string[]
  hairUnderHat?: { accessories: string[]; brim: number; width: number; depth: number; rise: number }
  thumbnails: { columns: number; rows: number; order: string[] }
}

const catalogs = new Map<string, Promise<AvatarCatalog>>()

export function loadAvatarCatalog(path = '/assets/characters/avatar-catalog.json') {
  let result = catalogs.get(path)
  if (!result) {
    result = fetch(new Request(path)).then((response) => {
      if (!response.ok) throw new Error('캐릭터 파츠 목록을 읽을 수 없습니다.')
      return response.json() as Promise<AvatarCatalog>
    })
    catalogs.set(path, result)
    result.catch(() => catalogs.delete(path))
  }
  return result
}

export function copyAvatar(look: AvatarLook): AvatarLook {
  // Older custom looks and role presets predate facial hair and secondary dye.
  return {
    ...look,
    facialHair: look.facialHair ?? 'none',
    accessories: [...look.accessories],
    colors: { ...look.colors, hairAccent: look.colors.hairAccent ?? look.colors.hair },
  }
}

export function presetAvatar(
  catalog: AvatarCatalog,
  role: string,
  recolor?: TeamMember['recolor'],
): AvatarLook {
  const look = copyAvatar(catalog.presets[role] ?? catalog.presets.generic)
  if (role === 'generic' && recolor?.primary) look.colors.top = recolor.primary
  if (role === 'generic' && recolor?.secondary) look.colors.shoes = look.colors.bottom = recolor.secondary
  if (recolor?.accent) look.colors.topAccent = recolor.accent
  return look
}

export function avatarPartPaths(look: AvatarLook, suit: boolean, uniform = look.top) {
  if (suit)
    return [
      'body/' + look.body + '-suit',
      'uniform/' + uniform,
      'eyes/' + look.eyes,
      'brows/' + look.brows,
      ...look.accessories
        .filter((id) => id === 'round-glasses' || id === 'square-glasses')
        .map((id) => 'accessories/' + id),
    ]
  return [
    ...avatarPartSlots
      .filter((slot) => slot !== 'hair' || look.hair !== 'bald')
      .filter((slot) => slot !== 'facialHair' || (look.facialHair && look.facialHair !== 'none'))
      .map((slot) => slot + '/' + look[slot]),
    ...look.accessories.map((id) => 'accessories/' + id),
  ]
}

export function savedLook(
  catalog: AvatarCatalog,
  avatar: import('@agent-office/world/scene').Avatar,
): AvatarLook {
  const look = presetAvatar(catalog, avatar.preset ?? 'generic', avatar.recolor)
  for (const key of avatarPartSlots) {
    const value = avatar.parts?.[key]
    if (typeof value === 'string' && catalog.parts[key].includes(value)) look[key] = value
  }
  const accessories = avatar.parts?.accessories
  if (Array.isArray(accessories))
    look.accessories = accessories.filter((id) => catalog.parts.accessories.includes(id))
  Object.assign(look.colors, avatar.colors)
  return look
}

export function themeOutfit(saved: AvatarLook, theme: OfficeTheme, id: string) {
  if (theme === 'default') return saved
  const look = copyAvatar(saved)
  look.top = seasonalTops[theme]
  if (theme === 'winter') {
    const hash = sceneHash(id)
    look.colors.top = hash % 2 ? '#416857' : '#984D47'
    look.colors.topAccent = '#E8D9BB'
    const headwear = ['cap','beanie','clean-cap','pom-beanie','bucket-hat','bandana',...seasonalHeadwear,'headphones','headset','oversize-headphones']
    if (hash % 5 === 0 && !look.accessories.some(part => headwear.includes(part)))
      look.accessories.push(seasonalHeadwear[hash % 2])
  }
  return look
}
