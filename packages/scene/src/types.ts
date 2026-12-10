import type { AvatarLook } from './avatar.js'
export type { Position } from '@agent-office/world/scene'
export interface AssetSpec {
  asset?: string
  anim?: Record<string, string>
}
export interface CharacterSpec extends AssetSpec {
  scale?: number
  labelHeight?: number
  animationBank?: string
}
export interface TeamMember {
  id: string
  character?: string
  suit?: string
  color: string
  avatar?: AvatarLook
  recolor?: Record<string, string>
}
export interface Artifact {
  items?: string[] | null
  metrics?: { freshness_hours?: number }
}
