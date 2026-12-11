import { createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { OpenCodeError, type OpenCodeClient } from '@agent-office/opencode-adapter'
import { FileConflict, editJson, isWithin, locationPaths, parseConfig, sameDirectory, validSkillName, type ProjectFiles } from '@agent-office/opencode-adapter/files'
import { capabilityDisabled, capabilityPolicy, namedPermissionEffect, type CapabilityPolicy } from '@agent-office/opencode-adapter/permissions'
import { agentMarkdown } from './agent-markdown.js'
import { configSource, ifMatch } from './project-routes.js'
import { body, HttpError, json } from './transport.js'

const root = '/api/native/skills'
const skillFile = (id: string) => '.opencode/skills/' + id + '/SKILL.md'
const registryBase = (url: string) => url.endsWith('/') ? url : url + '/'

export async function skillCatalog(
  client: Pick<OpenCodeClient, 'skills' | 'agents' | 'config'>,
  directory: string,
  files?: ProjectFiles,
  policies: CapabilityPolicy[] = [],
  previous = new Map<string, { name: string; description: string; source: 'project' | 'url' | 'global'; editable: boolean }>(),
) {
  const skills = await client.skills().catch(error => {
    if (error instanceof OpenCodeError && error.status === 501) return []
    throw error
  })
  const disabledIds = policies.flatMap(policy => policy.action === 'skill.use' &&
    validSkillName(policy.resource) && capabilityDisabled(policies, capabilityPolicy('skill', policy.resource)) ? [policy.resource] : [])
  if (!skills.length && !disabledIds.length) return []
  const paths = locationPaths(directory)
  const cacheKey = (path: string) => /(?:^|\/)skills\/([a-f0-9]{40})\//.exec(path.replaceAll('\\', '/'))?.[1]
  const hasCachedSkills = skills.some(skill => cacheKey(skill.path))
  const [agents, config] = await Promise.all([
    client.agents(),
    hasCachedSkills ? client.config().catch(error => {
      if (error instanceof OpenCodeError && [401, 403, 501].includes(error.status)) return []
      throw error
    }) : [],
  ])
  const urlKeys = new Set(config.flatMap(entry =>
    entry.type === 'document' && Array.isArray(entry.info.skills)
      ? entry.info.skills.filter((url): url is string => typeof url === 'string' && /^https?:/i.test(url))
        .map(url => createHash('sha1').update(registryBase(url)).digest('hex'))
      : [],
  ))
  const rows = new Map(skills.map(({ id, name, description, path }) => {
    const key = cacheKey(path)
    const inProject = paths.isAbsolute(path) && isWithin(directory, path, paths)
    const editable = !!files && inProject && validSkillName(id) &&
      sameDirectory(path, paths.join(directory, skillFile(id)), paths)
    const document = editable ? files.read(skillFile(id)).text : null
    const imported = document && agentMarkdown(document).metadata.agent_office_source === 'url'
    const source = key && urlKeys.has(key) || imported ? 'url' as const : inProject ? 'project' as const : 'global' as const
    return [id, { name, description: description ?? '', source, editable }]
  }))
  for (const [id, row] of rows) previous.set(id, row)
  for (const id of disabledIds) {
    if (rows.has(id)) continue
    const document = files?.read(skillFile(id)).text
    const stored = document ? agentMarkdown(document).metadata : undefined
    const prior = previous.get(id)
    // An editable skill can be removed while globally disabled.
    if (!stored && prior?.editable) continue
    rows.set(id, stored ? {
      name: typeof stored.name === 'string' ? stored.name : id,
      description: typeof stored.description === 'string' ? stored.description : '',
      source: stored.agent_office_source === 'url' ? 'url' : 'project',
      editable: true,
    } : prior ?? { name: id, description: '', source: 'global', editable: false })
  }
  return [...rows].map(([id, row]) => {
    const disabled = capabilityDisabled(policies, capabilityPolicy('skill', id))
    return {
      id, ...row, ...(disabled && { disabled }),
      agents: disabled ? [] : agents.flatMap(agent => {
        const effect = namedPermissionEffect(agent.permissions, 'skill', id, paths.sep === '\\') ?? 'ask'
        return effect === 'deny' ? [] : [{ id: agent.id, effect }]
      }),
    }
  }).sort((a, b) => a.id.localeCompare(b.id))
}

const importLimit = 1024 * 1024
async function importMarkdown(raw: string) {
  const endpoint = URL.canParse(raw) ? new URL(raw) : null
  if (!endpoint || !['http:', 'https:'].includes(endpoint.protocol) ||
    endpoint.username || endpoint.password || endpoint.hash || raw.length > 2048)
    throw new HttpError(422, 'HTTP(S) Markdown 문서 주소를 입력하세요.', 'url')
  try {
    const response = await fetch(endpoint, { redirect: 'error', signal: AbortSignal.timeout(8000) })
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      throw new Error('invalid response')
    }
    const chunks: Uint8Array[] = []
    const reader = response.body.getReader()
    let size = 0
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > importLimit) {
        await reader.cancel()
        throw new Error('file too large')
      }
      chunks.push(value)
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  } catch {
    throw new HttpError(422, 'URL에서 Markdown 문서를 읽지 못했습니다.', 'url')
  }
}

export async function skillRoute(req: IncomingMessage, res: ServerResponse, url: URL, files: ProjectFiles) {
  if (url.pathname === root + '/import' && req.method === 'POST') {
    const { id, url: remote, content } = await body(req)
    if (typeof id !== 'string' || !validSkillName(id))
      throw new HttpError(422, '스킬 ID는 영문 소문자, 숫자, 하이픈으로 1~64자를 입력하세요.', 'id')
    const path = skillFile(id)
    if (files.read(path).text !== null) throw new FileConflict(files.read(path).etag)
    const source = typeof remote === 'string' ? await importMarkdown(remote.trim()) : content
    if (typeof source !== 'string' || Buffer.byteLength(source) > importLimit)
      throw new HttpError(422, '1MB 이하의 Markdown 문서를 입력하세요.', 'markdown')
    const doc = agentMarkdown(source.replace(/^\uFEFF/, ''))
    const { name, description } = doc.metadata
    if (typeof description !== 'string' || !description.trim() || description.length > 1024)
      throw new HttpError(422, 'SKILL.md의 description 필드를 확인하세요.', 'description')
    const text = agentMarkdown('').update([
      { path: ['name'], value: typeof name === 'string' && name.trim() ? name : id },
      { path: ['description'], value: description.trim() },
      ...(typeof remote === 'string' ? [{ path: ['agent_office_source'], value: 'url' }] : []),
    ], doc.prompt)
    return json(res, 200, { id }, files.write(path, '"missing"', text).etag)
  }
  if (url.pathname === root && req.method === 'POST') {
    const path = configSource(files, url.searchParams.get('file'))
    const expected = ifMatch(req)
    const input = await body(req)
    const raw = typeof input.url === 'string' ? input.url.trim() : ''
    const parsed = URL.canParse(raw) ? new URL(raw) : null
    if (!parsed || !['http:', 'https:'].includes(parsed.protocol) ||
      parsed.username || parsed.password || /[?#{}]/.test(raw) || raw.length > 2048)
      throw new HttpError(422, '인증 정보, 쿼리, 프래그먼트가 없는 HTTP(S) 스킬 저장소 주소를 입력하세요.', 'url')
    const doc = files.read(path)
    if (doc.etag !== expected) throw new FileConflict(doc.etag)
    const text = doc.text ?? '{}\n'
    const skills = parseConfig(text).skills
    if (skills !== undefined && (!Array.isArray(skills) || skills.some(item => typeof item !== 'string')))
      throw new HttpError(422, 'OpenCode 설정의 skills 필드는 경로나 URL 문자열 배열이어야 합니다.', 'url')
    const base = registryBase(parsed.href)
    const exists = skills?.some(item => URL.canParse(item) && registryBase(new URL(item).href) === base)
    const etag = exists ? doc.etag : files.write(path, expected,
      skills ? editJson(text, ['skills', skills.length], base) : editJson(text, ['skills'], [base]),
    ).etag
    return json(res, 200, { path }, etag)
  }

  if (!url.pathname.startsWith(root + '/')) throw new HttpError(405, '지원하지 않는 요청입니다.')
  let id: string
  try {
    id = decodeURIComponent(url.pathname.slice(root.length + 1))
  } catch {
    throw new HttpError(400, '올바르지 않은 스킬 ID입니다.')
  }
  if (!validSkillName(id))
    throw new HttpError(400, '스킬 ID는 영문 소문자, 숫자, 하이픈으로 1~64자를 입력하세요.')
  const path = skillFile(id)
  const current = files.read(path)
  if (req.method === 'GET') {
    const doc = agentMarkdown(current.text ?? '')
    return json(res, 200, {
      id, exists: current.text !== null, name: doc.metadata.name ?? id,
      description: doc.metadata.description ?? '', markdown: doc.prompt,
    }, current.etag)
  }
  const expected = ifMatch(req)
  if (current.etag !== expected) throw new FileConflict(current.etag)
  if (req.method === 'DELETE') {
    if (current.text === null) throw new HttpError(404, '스킬 파일을 찾을 수 없습니다.')
    return json(res, 200, { id }, files.remove(path, expected).etag)
  }
  if (req.method !== 'PUT') throw new HttpError(405, '지원하지 않는 요청입니다.')
  const { description, markdown } = await body(req)
  if (typeof description !== 'string' || !description.trim() || description.length > 1024)
    throw new HttpError(422, '스킬 설명을 1~1024자로 입력하세요.', 'description')
  if (typeof markdown !== 'string')
    throw new HttpError(422, 'Markdown 본문을 입력하세요.', 'markdown')
  const doc = agentMarkdown(current.text ?? '')
  const text = doc.update([
    ...(doc.metadata.name === undefined ? [{ path: ['name'], value: id }] : []),
    { path: ['description'], value: description.trim() },
  ], markdown)
  return json(res, 200, { id }, files.write(path, expected, text).etag)
}
