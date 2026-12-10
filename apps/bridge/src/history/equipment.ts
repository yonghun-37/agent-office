import type { ArtifactStep } from '../artifacts/detect.js'
import type { Step } from '@agent-office/opencode-adapter'
import { createInterpreter, type Office } from '@agent-office/world'

export type HistoryStep = ArtifactStep & { equipment?: string | null }

export const assignmentID = (s: Step) =>
  s.stepId ?? JSON.stringify([s.sessionID, s.messageID ?? '', s.callID ?? s.id])

// Native archives contain no scene assignments. Use the same seeded pipeline as replay.
export function reconstructPlaces(office: Office) {
  const world = createInterpreter(office)
  return (step: Step) => {
    if (!step.kind.startsWith('tool.') && step.kind !== 'delegation' && step.timelineKind !== 'execution')
      return
    const scene = world.apply(step)
    if (step.kind === 'tool.end')
      return scene.assignments.find((a) => a.id === assignmentID(step))?.place ?? null
  }
}
