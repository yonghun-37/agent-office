import { api } from './api'
import type { Office } from '@agent-office/world/scene'

export function officeMembers(office: Office) {
  return [
    ...new Set([
      ...office.parts.flatMap((p) => p.memberIds),
      ...Object.keys(office.avatars),
      ...Object.values(office.world.items).flatMap((i) => (i.deskOwner ? [i.deskOwner] : [])),
    ]),
  ]
}

export async function nativeMembers() {
  const sources = await api<{ files: string[]; configured: string[] }>('native/agents')
  const internal = new Set(['build', 'plan', 'general', 'explore', 'compaction', 'title', 'summary'])
  return [
    ...new Set(
      [
        ...sources.files.map((file) => file.replace(/^\.opencode\/agents?\//, '').replace(/\.md$/, '')),
        ...sources.configured.filter((id) => !internal.has(id)),
      ].map((id) => 'agent/' + id),
    ),
  ]
}

export function memberName(office: Office, id: string) {
  return office.avatars[id]?.displayName || id.replace(/^(agent|cast)\//, '')
}

export function nextEntityId(prefix: string, ids: Set<string>) {
  let n = 1
  while (ids.has(prefix + n)) n++
  const id = prefix + n
  ids.add(id)
  return id
}
