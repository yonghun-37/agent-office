import { createHash } from 'node:crypto'
import { FileConflict, ProjectFiles, parseConfig, type Document } from '@agent-office/opencode-adapter/files'
import type { PermissionTool } from '@agent-office/opencode-adapter/permissions'
import { createDefaultOffice, migrateOffice, reconcileOfficeAgents, type Office } from '@agent-office/world'
import { partTeamMembers } from '@agent-office/world/part-team'
import { updateJsonText } from '../native-edits.js'
import { HttpError } from '../transport.js'
import { agentFileId, localAgentSources, memberIds } from './agents.js'
import { partTeamMarkdown, teamAppearance, writeTeamFiles } from './part-teams.js'
import { prepareTeamLeader, saveWithLeaderSync, teamLeaderId } from './team-leader.js'

type State = { office: Office; etag: string }
type Roster = Pick<ReturnType<typeof localAgentSources>, 'ids' | 'files' | 'configured'>
interface Target {
  id: string
  path: string
  partId: string
  partName: string
  status: 'create' | 'skip'
}

export function defaultTeamPreview(state: State, roster: Roster) {
  const reserved = new Set([...roster.ids, ...roster.configured, ...roster.files.map(agentFileId)])
  const files: Target[] = []
  for (const part of state.office.parts) {
    const roles = partTeamMembers(part)
    let vacancies = roles.length - part.memberIds.length
    if (vacancies <= 0) continue
    for (const { id } of roles) {
      const skip = reserved.has(id)
      if (!skip && vacancies <= 0) continue
      files.push({ id, path: '.opencode/agents/' + id + '.md', partId: part.id, partName: part.name,
        status: skip ? 'skip' : 'create' })
      if (!skip) {
        vacancies--
        reserved.add(id)
      }
    }
  }
  if (!state.office.routing.leaderAgent) {
    const id = teamLeaderId(reserved)
    files.push({ id, path: '.opencode/agents/' + id + '.md', partId: '', partName: '팀 리더', status: 'create' })
  }
  // Bind confirmation to exactly the paths that the administrator saw, even
  // when a disabled declaration changes without changing the office revision.
  const hash = createHash('sha256').update(JSON.stringify([state.etag, files, roster.ids])).digest('hex')
  return { etag: '"' + hash + '"', files }
}

export function saveDefaultTeam(
  files: ProjectFiles,
  state: State,
  roster: Roster,
  expected: string,
  confirmed: unknown,
  tools: readonly PermissionTool[],
  saveOffice: (office: Office, etag: string) => Document,
) {
  if (confirmed !== true) throw new HttpError(422, '기본 팀 생성을 확인하세요.')
  const preview = defaultTeamPreview(state, roster)
  if (preview.etag !== expected) throw new FileConflict(preview.etag)
  const pending = preview.files.filter(file => file.status === 'create')
  const result = {
    created: pending.map(file => file.path),
    skipped: preview.files.filter(file => file.status === 'skip').map(file => file.path),
  }
  if (!pending.length) return { ...state, ...result }
  const office = structuredClone(state.office)
  const style = teamAppearance(office)
  const native: { id: string; path: string; text: string }[] = []
  for (const part of office.parts) {
    const newRoles = pending.filter(file => file.partId === part.id)
    if (!newRoles.length) continue
    const available = new Set([...part.memberIds.map(key => key.slice('agent/'.length)), ...newRoles.map(file => file.id)])
    const roles = partTeamMembers(part, available)
    for (const file of newRoles) {
      const role = roles.find(role => role.id === file.id)!
      const key = 'agent/' + role.id
      // Keep the configured lead of an occupied part, including a deliberately empty lead.
      if (!part.memberIds.length && role.mode === 'primary') part.leadAgent = key
      part.memberIds.push(key)
      style(key, role.displayName)
      native.push({ ...file, text: partTeamMarkdown(role, tools) })
    }
  }
  let next: Office
  try {
    const leader = pending.find(file => !file.partId)
    let configured = office
    if (leader) {
      const team = prepareTeamLeader(office, leader.id, tools)
      configured = team.office
      native.push(team.file)
    }
    next = reconcileOfficeAgents(configured, memberIds([...roster.ids, ...pending.map(file => file.id)]))
  } catch (error) {
    throw new HttpError(422, error instanceof Error ? error.message : '파트 좌석을 확인하세요.')
  }
  return writeTeamFiles(files, native, roster.ids, () => saveWithLeaderSync(files, next, () => ({
    office: next, etag: saveOffice(next, state.etag).etag, ...result,
  })))
}

export function installDefaultTeamIfEmpty(project: string, tools: readonly PermissionTool[] = []) {
  const files = new ProjectFiles(project)
  const roster = localAgentSources(files, true)
  // A disabled declaration is still an operator-owned native agent.
  if (roster.files.length || roster.configured.length) return false
  const path = '.agent-office/office.json'
  const stored = files.read(path)
  const previous = stored.text === null ? undefined : parseConfig(stored.text)
  const office = previous ? migrateOffice(previous, []) : createDefaultOffice()
  const state = { office, etag: stored.etag }
  const saved = saveDefaultTeam(files, state, roster, defaultTeamPreview(state, roster).etag, true, tools,
    (next, etag) => files.write(path, etag, previous && stored.text !== null
      ? updateJsonText(stored.text, previous, next)
      : JSON.stringify(next, null, 2) + '\n'))
  return saved.created.length > 0
}
