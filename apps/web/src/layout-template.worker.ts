import { generateOfficeLayout, type LayoutRecipe } from '@agent-office/world/layout'
import type { Office } from '@agent-office/world/scene'

self.onmessage = ({ data }: MessageEvent<{ office: Office; recipe: LayoutRecipe }>) => {
  try {
    self.postMessage({ office: generateOfficeLayout(data.office, data.recipe) })
  } catch (err) {
    self.postMessage({ error: (err as Error).message })
  }
}
