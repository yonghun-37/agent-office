import type { IncomingMessage, ServerResponse } from 'node:http'
import { FileConflict, parseConfig, validSkillName, type ProjectFiles } from '@agent-office/opencode-adapter/files'
import { capabilityPolicy, setCapabilityPolicy, type CapabilityPolicy } from '@agent-office/opencode-adapter/permissions'
import { updateJsonText } from './native-edits.js'
import { configSource, ifMatch } from './project-routes.js'
import { body, HttpError, isObject, json } from './transport.js'

export function capabilityPolicies(value: unknown): CapabilityPolicy[] {
  if (!Array.isArray(value)) return []
  return value.filter((row): row is CapabilityPolicy => isObject(row) &&
    ['mcp.use', 'skill.use', 'tool.use'].includes(String(row.action)) &&
    typeof row.resource === 'string' && ['allow', 'deny'].includes(String(row.effect)))
}

const identifier = (id: unknown): id is string => typeof id === 'string' &&
  /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,255}$/.test(id) &&
  !['constructor', 'prototype', '__proto__'].includes(id)

export async function capabilityRoute(req: IncomingMessage, res: ServerResponse, url: URL, files: ProjectFiles) {
  const path = configSource(files, url.searchParams.get('file'))
  const doc = files.read(path)
  if (req.method === 'GET') return json(res, 200, { policies: capabilityPolicies(parseConfig(doc.text ?? '{}').policies) }, doc.etag)
  if (req.method !== 'PUT') throw new HttpError(405, '지원하지 않는 요청입니다.')
  const expected = ifMatch(req)
  if (doc.etag !== expected) throw new FileConflict(doc.etag)
  const { changes } = await body(req)
  if (!Array.isArray(changes) || !changes.length || changes.length > 500)
    throw new HttpError(422, '변경할 도구를 선택하세요.')
  const text = doc.text ?? '{}\n'
  const before = parseConfig(text).policies
  if (before !== undefined && !Array.isArray(before)) throw new HttpError(422, 'OpenCode policies 설정을 확인하세요.')
  let policies: unknown[] = before ?? []
  for (const change of changes) {
    if (!isObject(change)) throw new HttpError(422, '올바르지 않은 통합 도구 설정입니다.')
    const { kind, id, server, enabled } = change
    if (!identifier(id) || typeof enabled !== 'boolean' ||
      (kind !== 'tool' && kind !== 'mcp' && kind !== 'skill') ||
      (kind === 'skill' && !validSkillName(id)) ||
      (server !== undefined && (kind !== 'tool' || !identifier(server))))
      throw new HttpError(422, '통합 도구 ID와 활성화 상태를 확인하세요.')
    policies = setCapabilityPolicy(policies, [capabilityPolicy(kind, id, server as string | undefined)], enabled)
  }
  const next = updateJsonText(text, before, policies, ['policies'])
  const etag = next === text ? doc.etag : files.write(path, expected, next).etag
  return json(res, 200, { policies: capabilityPolicies(policies) }, etag)
}
