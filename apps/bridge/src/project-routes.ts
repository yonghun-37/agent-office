import { createRequire } from 'node:module'
import { editJson, ProjectFiles, parseConfig } from '@agent-office/opencode-adapter/files'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { HttpError, isObject, object, body, json } from './transport.js'
const yaml = createRequire(import.meta.url)('js-yaml') as {
  safeLoad(text: string, options: unknown): unknown
  JSON_SCHEMA: unknown
}
const secret = /(?:password|passwd|api[-_]?key|token|credential|authorization|secret|cookie|signature)/i
const reference = /^(?:Bearer |Basic )?\{(?:env:[A-Za-z_][A-Za-z_0-9]*|file:[^{}]+)\}$/
function sensitive(path: (string | number)[]) {
  return path.some((k) => secret.test(String(k)) || ['headers', 'environment'].includes(String(k)))
}
function masked(value: unknown, path: (string | number)[] = [], reading = true): unknown {
  if (Array.isArray(value))
    return value.map((v, i) => {
      if (path.at(-1) === 'command' && i > 0 && typeof v === 'string' && !reference.test(v)) {
        // The executable may interpret any positional argument as a secret.
        if (
          reading ||
          secret.test(String(value[i - 1])) ||
          (/^--?[^=]+=/.test(v) && secret.test(v.split('=')[0]))
        )
          return '[redacted]'
      }
      return masked(v, [...path, i], reading)
    })
  if (isObject(value))
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, masked(v, [...path, k], reading)]))
  if (typeof value === 'string' && !reference.test(value)) {
    if (sensitive(path)) return '[redacted]'
    if (/^https?:/i.test(value) && URL.canParse(value)) {
      const url = new URL(value)
      if (
        url.username ||
        url.password ||
        [...url.searchParams.keys()].some((k) => k === 'key' || secret.test(k))
      )
        return '[redacted]'
    }
  }
  return value
}
function agentMetadata(text: string) {
  const match = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(text)
  if (!match || match.index !== 0) {
    if (text.startsWith('---')) throw new HttpError(422, 'Incomplete agent frontmatter')
    return {}
  }
  try {
    return object(yaml.safeLoad(match[1], { schema: yaml.JSON_SCHEMA }))
  } catch {
    throw new HttpError(422, 'Invalid agent frontmatter')
  }
}
function checkMaskedFields(value: unknown, path: (string | number)[] = []) {
  if (
    JSON.stringify(masked(value, path, false)) !== JSON.stringify(value) ||
    JSON.stringify(value)?.includes('[redacted]')
  ) {
    throw new HttpError(422, 'Use a native credential reference')
  }
}
export function ifMatch(req: IncomingMessage) {
  const etag = req.headers['if-match']
  if (typeof etag !== 'string') throw new HttpError(428, 'If-Match required')
  return etag
}
export async function projectRoute(req: IncomingMessage, res: ServerResponse, url: URL, files: ProjectFiles) {
  const route = decodeURIComponent(url.pathname)
  if (route === '/api/native/agents' && req.method === 'GET') return json(res, 200, { files: files.agents() })
  if (route === '/api/native/configs' && req.method === 'GET')
    return json(res, 200, { files: files.configs() })
  const config = route === '/api/native/config'
  let path: string
  if (config) {
    path = url.searchParams.get('file') || files.configs()[0] || 'opencode.json'
    if (!/^(?:\.opencode\/)?opencode\.jsonc?$/.test(path))
      throw new HttpError(400, 'Invalid configuration source')
  } else {
    const match = /^\/api\/native\/agents\/(.+)$/.exec(route)
    if (!match || !match[1].split('/').every((s) => /^[\w-][\w.-]*$/.test(s)))
      throw new HttpError(404, 'Unknown agent path')
    const folder = url.searchParams.get('folder') ?? 'agents'
    if (!['agents', 'agent'].includes(folder)) throw new HttpError(400, 'Unknown agent directory')
    path = '.opencode/' + folder + '/' + match[1] + '.md'
  }
  const old = files.read(path)
  if (req.method === 'GET') {
    if (config)
      return json(
        res,
        200,
        { path, config: old.text === null ? null : masked(parseConfig(old.text)) },
        old.etag,
      )
    // A raw Markdown editor cannot round-trip masked frontmatter without
    // losing the literal. Keep that file local until the operator uses refs.
    if (old.text) checkMaskedFields(agentMetadata(old.text))
    return json(res, 200, { path, text: old.text }, old.etag)
  }
  if (req.method !== 'PUT') throw new HttpError(405, 'Unsupported method')
  const expected = ifMatch(req)
  const input = await body(req)
  let text = old.text ?? '{}\n'
  if (config) {
    if (!Array.isArray(input.edits) || !input.edits.length) throw new HttpError(422, 'Expected config edits')
    for (const raw of input.edits) {
      const edit = object(raw)
      if (
        !Array.isArray(edit.path) ||
        !edit.path.length ||
        edit.path.some((k) => typeof k !== 'string' && !Number.isSafeInteger(k)) ||
        (!Object.hasOwn(edit, 'value') && edit.remove !== true)
      )
        throw new HttpError(422, 'Invalid config edit')
      if (edit.remove !== true) checkMaskedFields(edit.value, edit.path)
      text = editJson(text, edit.path, edit.remove === true ? undefined : edit.value)
    }
  } else {
    if (typeof input.text !== 'string') throw new HttpError(422, 'Expected Markdown text')
    text = input.text
    checkMaskedFields(agentMetadata(text))
  }
  const saved = files.write(path, expected, text)
  json(res, 200, { path, etag: saved.etag }, saved.etag)
}
