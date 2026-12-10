import { sameDirectory } from '@agent-office/opencode-adapter/files'
import type { Location, Message, OpenCodeClient, Step } from '@agent-office/opencode-adapter'
import type { HistoryStore } from '../history/store.js'
import { archiveArtifactMessages } from './archive.js'

// Attachments can be present only in OpenCode's final message projection. Capture the
// completed turn even when nobody has the chat panel open, before reports are produced.
async function captureTurn(
  history: HistoryStore,
  client: OpenCodeClient,
  location: Location,
  step: Step,
  signal: AbortSignal,
  refresh: () => void,
) {
  const session = await client.session(step.sessionID)
  if (
    signal.aborted ||
    session.id !== step.sessionID ||
    session.projectID !== location.project.id ||
    !sameDirectory(session.location.directory, location.directory)
  )
    return
  const messages: Message[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await client.messages(session.id, { cursor })
    if (signal.aborted) return
    messages.push(...page.data)
    cursor = page.cursor.next
    if (page.data.some((m) => m.type === 'user' && m.time?.created <= step.created)) break
    if (cursor && seen.has(cursor)) break
    if (cursor) seen.add(cursor)
  } while (cursor)
  refresh()
  archiveArtifactMessages(history, session, step.rootSessionID ?? step.sessionID, messages)
}

export function turnCaptures(
  history: HistoryStore,
  client: OpenCodeClient,
  location: Location,
  signal: AbortSignal,
  refresh: () => void,
) {
  const pending = new Map<string, Promise<void>>()
  return {
    completed(step: Step) {
      if (step.timelineKind !== 'execution' || step.status !== 'succeeded') return
      const root = step.rootSessionID ?? step.sessionID
      const current = Promise.all([
        pending.get(root),
        captureTurn(history, client, location, step, signal, refresh).catch(() => {
          // Native tool events still supply file paths when the message endpoint is offline.
        }),
      ]).then(() => {
        if (pending.get(root) === current) pending.delete(root)
      })
      pending.set(root, current)
    },
    ready(root?: string) {
      return root === undefined ? Promise.all(pending.values()) : pending.get(root)
    },
  }
}
