import definitions from './definitions.json' with { type: 'json' }

export type BayPresetId = (typeof definitions)[number]['id']
interface BayPreset {
  id: BayPresetId
  label: string
  columns: number
  ordered: boolean
  predecessors?: Record<string, string | undefined>
  groups: { label: string; types: string[] }[]
}
export const bayPresets: BayPreset[] = definitions
