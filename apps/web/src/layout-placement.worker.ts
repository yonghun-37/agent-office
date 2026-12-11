import { solvePlacement, type Placement, type PlacementRequest } from './layout-placement'
import type { Office } from '@agent-office/world/scene'

export type PlacementReply = { result: Placement; unchanged: boolean } | { message: string }

self.onmessage = ({ data }: MessageEvent<{ draft: Office; request: PlacementRequest }>) => {
  let reply: PlacementReply
  try {
    const result = solvePlacement(data.draft, data.request)
    reply = { result, unchanged: result.office === data.draft }
  } catch (e) {
    reply = { message: e instanceof Error ? e.message : '가까운 곳에 배치할 자리가 없습니다.' }
  }
  self.postMessage(reply)
}
