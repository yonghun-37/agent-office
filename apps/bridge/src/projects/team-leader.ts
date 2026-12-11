import { isDeepStrictEqual } from 'node:util'
import { stringify } from 'yaml'
import { assignPartDesks, type Office } from '@agent-office/world'
import { editJson, FileConflict, parseConfig, type Document, type ProjectFiles } from '@agent-office/opencode-adapter/files'
import { rulesForLevel, setNamedRules, type PermissionTool, type Rule } from '@agent-office/opencode-adapter/permissions'
import { agentMarkdown } from '../agent-markdown.js'
import { HttpError, isObject } from '../transport.js'
import { agentFileId, localAgentSources } from './agents.js'
import { teamAppearance } from './part-teams.js'

const start = '<!-- agent-office:team-leader -->'
const end = '<!-- /agent-office:team-leader -->'
// An incomplete block remains editable without swallowing text in a later block.
const managed = /^<!-- agent-office:team-leader -->[^\S\r\n]*\r?\n(?:(?!^<!-- agent-office:team-leader -->)[\s\S])*?^<!-- \/agent-office:team-leader -->[^\S\r\n]*/gm

type Edit = { path: string; before: Document; text: string }

export function teamLeaderId(reserved: ReadonlySet<string>) {
  let id = 'team-lead'
  for (let suffix = 2; reserved.has(id); suffix++) id = 'team-lead-' + suffix
  return id
}

const nativeId = (actor: string) => actor.slice('agent/'.length)

function managedPrompt(office: Office, prompt: string, nl: string) {
  const directory = office.parts.map(({ id, name, description, leadAgent, memberIds, lineIds }) => ({
    id, name, description, leadAgent: leadAgent ? nativeId(leadAgent) : null,
    members: memberIds.map(member => ({
      id: nativeId(member), name: office.avatars[member]?.displayName ?? nativeId(member),
    })),
    lines: lineIds.map(id => ({ id, name: office.lines.find(line => line.id === id)?.name ?? id })),
  }))
  // Labels and descriptions are directory data, including braces used in native prompt references.
  const data = JSON.stringify(directory, null, 2)
    .replaceAll('{{', '｛｛').replaceAll('{file:', '｛file:').replaceAll('{env:', '｛env:')
  const block = [
    start,
    '당신은 사용자의 일을 적절한 파트에 배분하는 팀 리더입니다.',
    '요청과 조사 범위를 파악하고, 필요한 경우 조회 도구와 스킬을 사용하세요.',
    '아래 조직표에서 담당 파트 한 곳을 고르고 subagent 도구의 agent에 leadAgent를 지정해 위임하세요.',
    '위임할 때마다 sessionID를 생략해 새 하위 세션을 시작하세요.',
    '여러 파트의 작업이 필요한 경우 먼저 위임한 파트의 답변이 도착한 뒤 다음 파트에 순서대로 위임하세요.',
    '파트장의 답변이 도착하면 확인한 결과와 근거를 사용자에게 요약하세요.',
    '담당 파트장을 찾을 수 없으면 확인이 필요한 범위를 사용자에게 알려 주세요.',
    '',
    '파트 구성',
    ...data.split('\n'),
    end,
  ].join(nl)
  let inserted = false
  const updated = prompt.replace(managed, () => {
    if (inserted) return ''
    inserted = true
    return block
  })
  return inserted ? updated : prompt + (prompt ? (prompt.endsWith(nl) ? nl : nl + nl) : '') + block + nl
}

export function syncTeamLeaderMarkdown(office: Office, text: string) {
  const agent = agentMarkdown(text)
  const permissions = Array.isArray(agent.metadata.permissions) ? agent.metadata.permissions as Rule[] : rulesForLevel('read')
  const leads = office.parts.flatMap(part => part.leadAgent ? [nativeId(part.leadAgent)] : [])
  const synchronized = setNamedRules([
    ...permissions.filter(rule => rule?.action !== 'subagent' && rule?.action !== 'task'),
    // An administrator can customize lookup permissions while delegation stays within the organization.
    { action: 'subagent', resource: '*', effect: 'deny' },
  ], 'subagent', leads, 'allow')
  const nl = text.includes('\r\n') ? '\r\n' : '\n'
  const prompt = managedPrompt(office, agent.prompt, nl)
  const template = agent.template && managedPrompt(office, agent.template, nl)
  const edits = []
  if (agent.metadata.mode !== 'primary') edits.push({ path: ['mode'], value: 'primary' })
  if (!isDeepStrictEqual(agent.metadata.permissions, synchronized)) edits.push({ path: ['permissions'], value: synchronized })
  if (!edits.length && prompt === agent.prompt && template === agent.template) return text
  return agent.update(edits, prompt, template)
}

export function prepareTeamLeader(source: Office, id: string, tools: readonly PermissionTool[]) {
  const office = structuredClone(source)
  const actor = 'agent/' + id
  office.routing.leaderAgent = actor
  office.routing.mode = office.routing.llmFallback ? 'rules-first' : 'leader'
  delete office.routing.llmFallback
  teamAppearance(office)(actor, '팀 리더')
  const seated = assignPartDesks(office, 'reconcile')
  const header = stringify({
    mode: 'primary',
    description: '요청을 적합한 파트장에게 배분하고 조사 결과를 요약합니다.',
    permissions: rulesForLevel('read', tools),
  })
  const file = { id, path: '.opencode/agents/' + id + '.md', text: syncTeamLeaderMarkdown(seated, '---\n' + header + '---\n') }
  return { office: seated, file }
}

// OpenCode's subagent tool rejects primary-only agents. Part leads must also
// retain their ability to start work directly for rule routes and manual overrides.
function leaderEdits(files: ProjectFiles, office: Office): Edit[] {
  if (!office.routing.leaderAgent) return []
  const leaderId = nativeId(office.routing.leaderAgent)
  const leads = new Set(office.parts.flatMap(part => part.leadAgent ? [nativeId(part.leadAgent)] : []))
  const paths = new Map(files.agents().map(path => [agentFileId(path), path]))
  const edits: Edit[] = []
  for (const id of [leaderId, ...leads]) {
    const path = paths.get(id)
    if (!path) continue
    const before = files.read(path)
    if (before.text === null) continue
    const agent = agentMarkdown(before.text)
    const text = id === leaderId
      ? syncTeamLeaderMarkdown(office, before.text)
      : agent.metadata.mode === 'all' ? before.text : agent.update([{ path: ['mode'], value: 'all' }])
    if (text !== before.text) edits.push({ path, before, text })
  }
  const configs = files.configs()
  if (!configs.length) configs.push('opencode.json')
  const documents = configs.map(path => {
    const before = files.read(path)
    return { path, before, text: before.text ?? '{}\n', config: parseConfig(before.text ?? '{}') }
  })
  // Match native declaration precedence and keep other fields and comments in place.
  for (const id of leads) {
    if (paths.has(id)) continue
    const source = documents.find(({ config }) =>
      [config.agents, config.agent].some(values => isObject(values) && isObject(values[id])),
    )
    if (!source) continue
    const key = isObject(source.config.agents) && isObject(source.config.agents[id]) ? 'agents' : 'agent'
    const agents = source.config[key]
    const agent = isObject(agents) ? agents[id] : undefined
    if (isObject(agent) && agent.mode !== 'all') source.text = editJson(source.text, [key, id, 'mode'], 'all')
  }
  // A team leader adds one level. Existing part heads can still call their own specialists.
  const depth = documents.map(({ config }) => isObject(config.experimental) ? config.experimental.subagent_depth : undefined)
    .find(value => typeof value === 'number')
  if (typeof depth !== 'number' || depth < 2) {
    const config = documents[0]
    config.text = editJson(config.text, ['experimental', 'subagent_depth'], 2)
  }
  edits.push(...documents.filter(({ before, text }) => text !== (before.text ?? '{}\n')))
  return edits
}

function writeEdits<T>(files: ProjectFiles, edits: Edit[], finish: () => T) {
  const undo: { edit: Edit; etag: string }[] = []
  try {
    for (const edit of edits)
      undo.push({ edit, etag: files.write(edit.path, edit.before.etag, edit.text).etag })
    return finish()
  } catch (error) {
    let failed = false
    for (const { edit, etag } of undo.reverse()) {
      try {
        if (edit.before.text === null) files.remove(edit.path, etag)
        else files.write(edit.path, etag, edit.before.text)
      } catch { failed = true }
    }
    if (failed) throw new HttpError(409, '팀 리더 설정을 복구하는 동안 프로젝트 파일이 변경되었습니다.')
    throw error
  }
}

export function saveWithLeaderSync<T>(files: ProjectFiles, office: Office, finish: () => T) {
  return writeEdits(files, leaderEdits(files, office), finish)
}

export function saveTeamLeader(
  files: ProjectFiles,
  state: { office: Office; etag: string },
  expected: string,
  tools: readonly PermissionTool[],
  saveOffice: (office: Office, etag: string) => Document,
) {
  if (state.etag !== expected) throw new FileConflict(state.etag)
  if (state.office.routing.leaderAgent) throw new HttpError(409, '이미 팀 리더가 있습니다.')
  const roster = localAgentSources(files, true)
  const reserved = new Set([...roster.ids, ...roster.configured, ...roster.files.map(agentFileId)])
  let team: ReturnType<typeof prepareTeamLeader>
  try {
    team = prepareTeamLeader(state.office, teamLeaderId(reserved), tools)
  } catch (error) {
    if (!(error instanceof Error)) throw error
    throw new HttpError(422, error.message)
  }
  const { office, file } = team
  return writeEdits(files, [{ ...file, before: { text: null, etag: '"missing"' } }], () => {
    const after = localAgentSources(files, true)
    if (after.configured.includes(file.id) ||
      after.files.some(path => path !== file.path && agentFileId(path) === file.id) ||
      after.ids.length !== roster.ids.length + 1 || ![...roster.ids, file.id].every(id => after.ids.includes(id)))
      throw new HttpError(409, '저장 중 프로젝트 에이전트가 변경되었습니다. 팀 리더를 다시 만들어 주세요.')
    return { office, etag: saveWithLeaderSync(files, office, () => saveOffice(office, expected)).etag }
  })
}
