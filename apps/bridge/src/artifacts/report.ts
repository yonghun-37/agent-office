import type { Step } from '@agent-office/opencode-adapter'
import { detectArtifacts } from './detect.js'
import { artifactType } from './files.js'

export function reportArtifacts(steps: Step[], from: number, to: number) {
  const conversations = new Map<string, Step[]>()
  for (const step of steps) {
    const root = step.rootSessionID ?? step.sessionID
    const group = conversations.get(root)
    if (group) group.push(step)
    else conversations.set(root, [step])
  }
  return [...conversations].flatMap(([session, records]) => {
    const latest = new Map<string, { name: string; type: string; member?: string; created: number }>()
    for (const item of detectArtifacts(records, [], session)) {
      if (item.created < from || item.created >= to) continue
      latest.set(item.pathKey ?? item.id, {
        name: item.name,
        type: artifactType(item.name),
        member: item.path || item.content !== undefined ? item.member : undefined,
        created: item.created,
      })
    }
    return latest.size ? [{ session, artifacts: [...latest.values()] }] : []
  })
}
