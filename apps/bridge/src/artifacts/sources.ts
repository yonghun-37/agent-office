import { locationPaths, isAbsoluteDirectory } from '@agent-office/opencode-adapter/files'
import { createHash } from 'node:crypto'
import { posix, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mutationPaths, type Message } from '@agent-office/opencode-adapter'
import { isObject } from '../transport.js'

export interface ArtifactSource {
  key: string
  name: string
  path?: string
  content?: string
  encoding?: 'base64'
  fromAnswer?: true
}

const maxEmbedded = 4 * 1024 * 1024
export const digest = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32)

function nameOf(path: string) {
  const name = path.split(/[\\/]/).at(-1)
  return name && name !== '.' && name !== '..' && name.length <= 255 && !/[\x00-\x1f\x7f]/.test(name)
    ? name
    : undefined
}
export type LocationNormalizer = (path: string) => string

export function pathSource(
  raw: string,
  directory?: string,
  normalizeLocal?: LocationNormalizer,
): ArtifactSource | undefined {
  if (!raw || raw.length > 4096 || /[\x00-\x1f\x7f]/.test(raw)) return
  const pathApi = directory ? locationPaths(directory) : posix
  if (pathApi === win32 && pathApi.parse(raw).root && !isAbsoluteDirectory(raw, pathApi)) return
  if (directory && normalizeLocal && pathApi === win32 && pathApi.isAbsolute(raw)) {
    directory = normalizeLocal(directory)
    raw = normalizeLocal(raw)
  }
  const path = (
    directory ? pathApi.relative(directory, pathApi.resolve(directory, raw)) : pathApi.normalize(raw)
  )
    .split(pathApi.sep)
    .join('/')
  if (!path || path === '..' || path.startsWith('../') || pathApi.isAbsolute(path) || win32.isAbsolute(path))
    return
  if (path.split(/[\\/]/).some((s) => /^\.(git|agent-office)$/i.test(s) || /^\.env(?:\.|$)/i.test(s)))
    return
  const name = nameOf(path)
  if (name) return { key: 'path:' + digest('path/' + (pathApi === win32 ? path.toLowerCase() : path)), name, path }
}

const languages: Record<string, string> = {
  python: 'py',
  py: 'py',
  javascript: 'js',
  js: 'js',
  typescript: 'ts',
  ts: 'ts',
  jsx: 'jsx',
  tsx: 'tsx',
  html: 'html',
  xml: 'xml',
  svg: 'svg',
  css: 'css',
  markdown: 'md',
  md: 'md',
  json: 'json',
  jsonl: 'jsonl',
  shell: 'sh',
  bash: 'sh',
  sh: 'sh',
  sql: 'sql',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  csv: 'csv',
  java: 'java',
  c: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  'c#': 'cs',
  csharp: 'cs',
  go: 'go',
  rust: 'rs',
  ruby: 'rb',
  kotlin: 'kt',
  swift: 'swift',
  php: 'php',
  plaintext: 'txt',
  text: 'txt',
}
function substantial(text: string) {
  return (
    text.trim().length >= 24 &&
    (text.split(/\r?\n/).filter((line) => line.trim()).length >= 3 || text.trim().length >= 120)
  )
}
export function answerSources(answer: string): ArtifactSource[] {
  if (answer.length > maxEmbedded || Buffer.byteLength(answer) > maxEmbedded) return []
  const found: ArtifactSource[] = []
  const lines = answer.split('\n')
  let htmlStart = -1,
    markdownStart = -1
  let fence: { delimiter: string; lang: string; start: number } | undefined
  for (const [i, line] of lines.entries()) {
    if (fence) {
      const close = /^ {0,3}(`+|~+)\s*$/.exec(line)
      if (close && close[1][0] === fence.delimiter[0] && close[1].length >= fence.delimiter.length) {
        const content = lines.slice(fence.start, i).join('\n') + '\n'
        if (substantial(content)) {
          const ext = Object.hasOwn(languages, fence.lang) ? languages[fence.lang] : 'txt'
          const name = 'code-' + (found.length + 1) + '.' + ext
          found.push({ key: digest('fence/' + name), name, content, fromAnswer: true })
        }
        fence = undefined
      }
      continue
    }
    const start = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^\n]*$/.exec(line)
    if (start) fence = { delimiter: start[1], lang: start[2].toLowerCase(), start: i + 1 }
    else if (htmlStart < 0 && /^\s*(?:<!doctype\s+html\b|<html\b)/i.test(line)) htmlStart = i
    else if (markdownStart < 0 && /^ {0,3}#{1,3}\s+\S/.test(line)) markdownStart = i
  }
  if (htmlStart >= 0) {
    const tail = lines.slice(htmlStart).join('\n')
    const close = /<\/html\s*>/i.exec(tail)
    if (close) {
      const end = close.index + close[0].length
      const content = tail.slice(end).trim() ? tail.slice(0, end) : tail
      if (substantial(content))
        found.push({ key: digest('doc/html'), name: 'document.html', content, fromAnswer: true })
    }
  } else if (markdownStart >= 0) {
    const document = lines.slice(markdownStart)
    const content = document.join('\n')
    if (substantial(content) && document.filter((line) => line.trim()).length >= 4) {
      found.push({ key: digest('doc/md'), name: 'document.md', content, fromAnswer: true })
    }
  }
  return found
}

const mimeExtensions: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/html': 'html',
  'text/markdown': 'md',
  'application/json': 'json',
}
function attachment(
  part: unknown,
  directory?: string,
  normalizeLocal?: LocationNormalizer,
): ArtifactSource | undefined {
  if (!isObject(part)) return
  const origin = isObject(part.source) ? part.source : {}
  const uri = [part.uri, part.url, origin.uri].find((v): v is string => typeof v === 'string')
  if (typeof part.path === 'string' || typeof origin.path === 'string')
    return pathSource(String(part.path ?? origin.path), directory, normalizeLocal)
  if (uri?.startsWith('file:')) {
    try {
      return pathSource(
        fileURLToPath(uri, {
          windows: !!directory && locationPaths(directory) === win32,
        }),
        directory,
        normalizeLocal,
      )
    } catch {
      return
    }
  }
  const mime = String(part.mime ?? '').split(';')[0]
  const name = nameOf(
    String(
      part.filename ??
        part.name ??
        'attachment.' + (Object.hasOwn(mimeExtensions, mime) ? mimeExtensions[mime] : 'bin'),
    ),
  )
  if (!name) return
  const base = { key: digest('attachment/' + name), name }
  if (uri?.startsWith('data:')) {
    const comma = uri.indexOf(',')
    if (comma < 5 || comma > 256 || uri.length > maxEmbedded * 1.4) return base
    const payload = uri.slice(comma + 1)
    if (/;base64$/i.test(uri.slice(0, comma))) {
      if (
        payload.length % 4 === 0 &&
        /^[a-z0-9+/]*={0,2}$/i.test(payload) &&
        Buffer.byteLength(payload, 'base64') <= maxEmbedded
      )
        return { ...base, content: payload, encoding: 'base64' }
    } else {
      try {
        const value = decodeURIComponent(payload)
        if (Buffer.byteLength(value) <= maxEmbedded) return { ...base, content: value }
      } catch {
        /* Invalid encoding leaves the name visible. */
      }
    }
  } else if (
    typeof part.data === 'string' &&
    part.data.length <= maxEmbedded * 1.4 &&
    part.data.length % 4 === 0 &&
    /^[a-z0-9+/]*={0,2}$/i.test(part.data) &&
    Buffer.byteLength(part.data, 'base64') <= maxEmbedded
  ) {
    return { ...base, content: part.data, encoding: 'base64' }
  }
  return base
}

export function messageSources(
  message: Message,
  directory?: string,
  normalizeLocal?: LocationNormalizer,
): ArtifactSource[] {
  if (message.type !== 'assistant') return []
  const sources: ArtifactSource[] = []
  function addMutations(name: string, input: unknown, metadata: unknown) {
    const tool = name.replace(/^tools\./, '').replace(/^opencode\./, '')
    for (const raw of mutationPaths(tool, input, metadata)) {
      const source = pathSource(raw, directory, normalizeLocal)
      if (source) sources.push(source)
    }
  }
  const addFile = (v: unknown) => {
    const result = attachment(v, directory, normalizeLocal)
    if (result) sources.push(result)
  }
  for (const part of message.content ?? []) {
    if (part.type === 'file') addFile(part)
    if (part.type !== 'tool' || !isObject(part.state) || part.state.status !== 'completed') continue
    const state = part.state
    if (isObject(state.metadata) && state.metadata.error === true) continue
    if (typeof part.name === 'string') addMutations(part.name, state.input ?? part.input, state.metadata)
    if (part.name === 'execute' && isObject(state.metadata) && Array.isArray(state.metadata.toolCalls)) {
      for (const call of state.metadata.toolCalls) {
        if (isObject(call) && call.status === 'completed' && typeof call.tool === 'string')
          addMutations(call.tool, call.input, call.metadata)
      }
    }
    if (Array.isArray(state.content)) {
      for (const row of state.content) if (isObject(row) && row.type === 'file') addFile(row)
    }
    if (Array.isArray(state.attachments)) state.attachments.forEach(addFile)
  }
  for (const list of [message.files, message.attachments]) if (Array.isArray(list)) list.forEach(addFile)
  return [...new Map(sources.map((source) => [source.key, source])).values()]
}
