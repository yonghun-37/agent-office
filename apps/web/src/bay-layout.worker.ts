import { applyBayPreset, type BayPresetId } from '@agent-office/world/presets'
import { previewOhtOptimization, type Office, type OhtPreview } from '@agent-office/world/scene'

export type PreviewRequest =
  | { tool: 'preset'; office: Office; templates: Office; preset: BayPresetId; bay?: string; room: string }
  | { tool: 'oht'; office: Office; bay?: string }

export type PreviewResult =
  | { tool: 'preset'; office: Office; id: string }
  | { tool: 'oht'; report: OhtPreview }
  | { error: string }

self.onmessage = ({ data }: MessageEvent<PreviewRequest>) => {
  let reply: PreviewResult
  try {
    if (data.tool === 'preset') {
      const layout = applyBayPreset(data.office, data.preset, data.bay, data.templates, data.room)
      reply = { tool: 'preset', ...layout }
    } else {
      reply = { tool: 'oht', report: previewOhtOptimization(data.office, data.bay) }
    }
  } catch (e) {
    reply = { error: e instanceof Error ? e.message : String(e) }
  }
  self.postMessage(reply)
}
