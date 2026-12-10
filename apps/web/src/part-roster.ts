import { api } from './api'
import type { Office } from '@agent-office/world/scene'

export interface AgentSources {
  ids: string[]
  files: string[]
}

export async function nativeMembers() {
  const { ids } = await api<AgentSources>('native/agents')
  return ids.map(id => 'agent/' + id)
}

export function memberName(office: Office, id: string) {
  return office.avatars[id]?.displayName || id.replace(/^agent\//, '')
}

export function nextEntityId(prefix: string, ids: Set<string>) {
  let n = 1
  while (ids.has(prefix + n)) n++
  const id = prefix + n
  ids.add(id)
  return id
}
