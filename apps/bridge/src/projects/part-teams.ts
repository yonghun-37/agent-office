import { readFileSync } from 'node:fs'
import { stringify } from 'yaml'
import { FileConflict, type Document, type ProjectFiles } from '@agent-office/opencode-adapter/files'
import { reportEditRule, rulesForLevel, type PermissionTool } from '@agent-office/opencode-adapter/permissions'
import { assertOffice, assertOfficeShape, assignPartDesks, prepareFabSave, reconcileOfficeAgents, repairOfficeWindows, type Office } from '@agent-office/world'
import { randomLook } from '@agent-office/world/avatar-random'
import { partTeamMembers, type PartTeamMember } from '@agent-office/world/part-team'
import { HttpError, type Fields } from '../transport.js'
import { agentFileId, localAgentSources, memberIds, type ProjectAgents } from './agents.js'

export function partTeamMarkdown(member: PartTeamMember, tools: readonly PermissionTool[]) {
  const permissions = rulesForLevel('read', tools)
  if (member.mode === 'primary') permissions.push({ ...reportEditRule })
  for (const id of member.delegateIds) permissions.push({ action: 'subagent', resource: id, effect: 'allow' })
  const metadata = stringify({ mode: member.mode, description: member.description, permissions })
  return '---\n' + metadata + '---\n' + member.prompt
}

export function reportTemplateEdit(files: ProjectFiles) {
  const path = '.opencode/report-template.html'
  const before = files.read(path)
  if (before.text !== null) return
  const text = readFileSync(new URL('../../../../opencode/templates/report-template.html', import.meta.url), 'utf8')
  return { path, before, text }
}

export function teamAppearance(office: Office) {
  const catalog = JSON.parse(readFileSync(new URL('../../../../assets/runtime/characters/avatar-catalog.json', import.meta.url), 'utf8'))
  const appearanceKey = (avatar: Office['avatars'][string]) => JSON.stringify([avatar.parts, avatar.colors])
  const looks = new Set(Object.values(office.avatars).map(appearanceKey))
  return (key: string, displayName: string) => {
    let look = randomLook(catalog)
    while (looks.has(appearanceKey(look))) look = randomLook(catalog)
    looks.add(appearanceKey(look))
    office.avatars[key] = { displayName, ...look }
  }
}

// The wizard may already have reserved these exact seats while previewing the layout.
export function preparePartTeams(source: Office, partIds: string[], tools: readonly PermissionTool[]) {
  const office = structuredClone(source)
  const style = teamAppearance(office)
  const files: { id: string; path: string; text: string }[] = []
  for (const partId of partIds) {
    const part = office.parts.find(p => p.id === partId)
    if (!part) throw new HttpError(422, '팀을 만들 파트를 확인하세요.')
    const team = partTeamMembers(part)
    const ids = team.map(member => 'agent/' + member.id)
    if (part.memberIds.length && !(part.memberIds.length === ids.length && ids.every(id => part.memberIds.includes(id))))
      throw new HttpError(409, part.name + '에 이미 구성원이 있습니다.')
    part.memberIds = ids
    part.leadAgent = ids[0]
    for (const [i, member] of team.entries()) {
      style(ids[i], member.displayName)
      files.push({ id: member.id, path: '.opencode/agents/' + member.id + '.md', text: partTeamMarkdown(member, tools) })
    }
  }
  const seated = assignPartDesks(office, 'reconcile')
  const labels = new Map(files.map(({ id }) => ['agent/' + id, seated.avatars['agent/' + id].displayName]))
  for (const item of Object.values(seated.world.items))
    if (item.deskOwner && labels.has(item.deskOwner)) item.label = labels.get(item.deskOwner) + ' 책상'
  return { office: seated, files }
}

export function savePartTeams(
  files: ProjectFiles,
  agents: ProjectAgents,
  state: { office: Office; etag: string },
  expected: string,
  input: Fields,
  tools: readonly PermissionTool[],
  saveOffice: (office: Office, etag: string) => Document,
) {
  if (input.confirmed !== true) throw new HttpError(422, '네이티브 팀 생성을 확인하세요.')
  if (expected !== state.etag) throw new FileConflict(state.etag)
  const ids = input.partIds
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string') || new Set(ids).size !== ids.length)
    throw new HttpError(422, '팀을 만들 파트를 선택하세요.')
  if (state.office.parts.some(p => ids.includes(p.id) && p.memberIds.length))
    throw new HttpError(409, '기존 구성원이 있는 파트에는 팀을 생성할 수 없습니다.')

  const roster = agents.view()
  const reserved = new Set([...roster.ids, ...roster.configured, ...files.agents().map(agentFileId)])
  let team: ReturnType<typeof preparePartTeams>
  let next: Office
  try {
    assertOfficeShape(input.office)
    const layout = repairOfficeWindows(prepareFabSave(input.office, state.office), state.office).office
    assertOffice(layout)
    const assigned = new Set(layout.parts.flatMap(part => part.memberIds))
    if (memberIds(roster.ids).some(id => id !== layout.routing.leaderAgent && !assigned.has(id)))
      throw new HttpError(409, '프로젝트 구성원의 파트 배정이 변경되었습니다. 배치를 다시 확인하세요.')
    team = preparePartTeams(layout, ids, tools)
    for (const { id } of team.files) {
      if (reserved.has(id)) throw new HttpError(409, '이미 사용 중인 에이전트 ID입니다 · ' + id)
      reserved.add(id)
    }
    next = reconcileOfficeAgents(team.office, memberIds([...roster.ids, ...team.files.map(f => f.id)]))
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(422, error instanceof Error ? error.message : '배치와 좌석을 확인하세요.')
  }
  try {
    return writeTeamFiles(files, team.files, roster.ids, () => ({ office: next, etag: saveOffice(next, expected).etag }))
  } finally {
    agents.refreshFiles()
  }
}

export function writeTeamFiles<T>(
  files: ProjectFiles,
  pending: { id: string; path: string; text: string }[],
  previousIds: string[],
  finish: () => T,
) {
  const created: { path: string; etag: string }[] = []
  try {
    const template = reportTemplateEdit(files)
    if (template) created.push({ path: template.path, etag: files.write(template.path, template.before.etag, template.text).etag })
    for (const { path, text } of pending)
      created.push({ path, etag: files.write(path, '"missing"', text).etag })
    const after = localAgentSources(files, true)
    const additionalSources = new Set([
      ...after.configured,
      ...after.files.filter(path => path.startsWith('.opencode/agent/')).map(agentFileId),
    ])
    if (pending.some(file => additionalSources.has(file.id)) || created.some(file => file.etag !== files.read(file.path).etag))
      throw new HttpError(409, '저장 중 다른 에이전트 선언이 발견되었습니다. 프로젝트 파일을 확인하세요.')
    const expectedIds = [...previousIds, ...pending.map(file => file.id)]
    if (after.ids.length !== expectedIds.length || expectedIds.some(id => !after.ids.includes(id)))
      throw new HttpError(409, '저장 중 프로젝트 구성원이 변경되었습니다. 배치를 다시 확인하세요.')
    return finish()
  } catch (error) {
    let failed = false
    for (const { path, etag } of created.reverse()) {
      try { files.remove(path, etag) } catch { failed = true }
    }
    if (failed) throw new HttpError(409, '팀 파일을 되돌리는 동안 충돌했습니다. 프로젝트 파일을 확인하세요.')
    throw error
  }
}
