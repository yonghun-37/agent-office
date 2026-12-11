import { sameDirectory, isWithin, isAbsoluteDirectory, localLocation } from '@agent-office/opencode-adapter/files'
import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { release } from 'node:os'
import pathApi, { extname } from 'node:path'
import { HttpError } from '../transport.js'

export interface ArtifactSource {
  name: string
  path?: string
  content?: string | Buffer
}

const limit = 16 * 1024 * 1024
const sampleLength = 4096
const unavailable = () => new HttpError(404, '산출물 파일을 찾을 수 없습니다.')
const tooLarge = () => new HttpError(413, '16 MiB를 넘는 산출물입니다.')
const mime: Record<string, string> = {
  md: 'text/markdown',
  markdown: 'text/markdown',
  html: 'text/html',
  htm: 'text/html',
  txt: 'text/plain',
  log: 'text/plain',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  js: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  ts: 'text/plain',
  tsx: 'text/plain',
  jsx: 'text/javascript',
  c: 'text/x-csrc',
  h: 'text/x-chdr',
  cpp: 'text/x-c++src',
  hpp: 'text/x-c++hdr',
  cs: 'text/x-csharp',
  go: 'text/x-go',
  rs: 'text/x-rust',
  java: 'text/x-java-source',
  kt: 'text/x-kotlin',
  swift: 'text/x-swift',
  rb: 'text/x-ruby',
  php: 'text/plain',
  sh: 'text/x-shellscript',
  jsonl: 'application/x-ndjson',
  toml: 'application/toml',
  css: 'text/css',
  py: 'text/x-python',
  sql: 'text/plain',
  json: 'application/json',
  xml: 'application/xml',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  doc: 'application/msword',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odt: 'application/vnd.oasis.opendocument.text',
  odp: 'application/vnd.oasis.opendocument.presentation',
  zip: 'application/zip',
}
const typeOf = (suffix: string) => (Object.hasOwn(mime, suffix) ? mime[suffix] : '')
const ext = (name: string) => extname(name).slice(1).toLowerCase()
export const artifactType = (name: string) => ext(name).toUpperCase() || '파일'
export const isHtmlArtifact = (name: string) => typeOf(ext(name)) === 'text/html'
const htmlPolicy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'none'; base-uri 'none'; form-action 'none'; sandbox"

function allowedName(name: string) {
  // Exclude bridge/OpenCode state, configuration, secret files and Windows alternate data streams.
  return (
    !!name &&
    Buffer.from(name).toString() === name &&
    !name.startsWith('.') &&
    !/[\\/:\x00-\x1f\x7f]/.test(name) &&
    !/[. ]$/.test(name) &&
    !/^(?:opencode\.jsonc?|con|nul|prn|aux|com[1-9]|lpt[1-9])(?:$|\.)/i.test(name) &&
    !/\.env(?:\.|$)|\.(?:pem|key|p12|pfx)$|^id_(?:rsa|dsa|ed25519|ecdsa)$/i.test(name)
  )
}

export function projectPath(root: string, source: ArtifactSource, api = pathApi, normalize = localLocation) {
  const input = source.path
  if (
    !input ||
    !allowedName(source.name) ||
    (api.sep === '\\'
      ? api.basename(input).toLowerCase() !== source.name.toLowerCase()
      : api.basename(input) !== source.name) ||
    (api.sep === '\\' && api.parse(input).root && !isAbsoluteDirectory(input, api)) ||
    (api.sep === '\\' ? input.split(/[\\/]/) : input.split('/')).includes('..')
  )
    throw unavailable()
  const base = normalize(root)
  const path = normalize(api.resolve(root, input))
  const rel = api.relative(base, path)
  if (!isWithin(base, path, api) || !rel.split(api.sep).every(allowedName)) throw unavailable()
  return path
}

export function hostPlatform(): 'linux' | 'darwin' | 'win32' | 'wsl' | 'other' {
  if (process.platform === 'linux')
    return /microsoft|wsl/i.test(release()) || process.env.WSL_DISTRO_NAME ? 'wsl' : 'linux'
  if (process.platform === 'win32' || process.platform === 'darwin') return process.platform
  return 'other'
}

function textual(type: string) {
  return (
    !type ||
    type.startsWith('text/') ||
    [
      'application/json',
      'application/x-ndjson',
      'application/xml',
      'application/yaml',
      'application/toml',
      'image/svg+xml',
    ].includes(type)
  )
}

function canOpen(name: string, mode: number | undefined, bytes: Buffer, truncated: boolean) {
  if (mode === undefined) return false
  const platform = hostPlatform()
  // WSL mount permissions can mark every Windows document executable.
  if (platform === 'other' || ((platform === 'linux' || platform === 'darwin') && mode & 0o111)) return false
  const type = typeOf(ext(name))
  if (!type) return false
  if (textual(type)) return decodeSample(bytes, truncated) !== undefined
  if (type.startsWith('image/') || type === 'application/pdf') return verifiedInline(type, bytes)
  return (
    !bytes.subarray(0, 2).equals(Buffer.from('MZ')) &&
    !bytes.subarray(0, 4).equals(Buffer.from([127, 69, 76, 70]))
  )
}

async function load(root: string | undefined, source: ArtifactSource, full: boolean) {
  if (!allowedName(source.name)) throw unavailable()
  if (source.path === undefined && source.content !== undefined) {
    const size = Buffer.byteLength(source.content)
    if (size > limit) throw tooLarge()
    const content = source.content
    const bytes = Buffer.isBuffer(content)
      ? content
      : Buffer.from(full ? content : content.slice(0, sampleLength))
    return { bytes: full ? bytes : bytes.subarray(0, sampleLength), size, mode: undefined }
  }
  if (!root) throw unavailable()
  try {
    const path = projectPath(root, source)
    if (!sameDirectory(await realpath(path), path, pathApi)) throw unavailable()
    const before = await stat(path, { bigint: true })
    if (!before.isFile() || before.nlink !== 1n) throw unavailable()
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const opened = await file.stat({ bigint: true })
      if (opened.dev !== before.dev || opened.ino !== before.ino || opened.nlink !== 1n || !opened.isFile())
        throw unavailable()
      // Inspect the actual open descriptor on Linux, including WSL, before reading any bytes.
      if (process.platform === 'linux' && (await realpath('/proc/self/fd/' + file.fd)) !== path)
        throw unavailable()
      if (!sameDirectory(await realpath(path), path, pathApi)) throw unavailable()
      const size = Number(opened.size)
      if (size > limit) throw tooLarge()
      const bytes = Buffer.alloc(full ? size : Math.min(size, sampleLength))
      let offset = 0
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
        if (!bytesRead) break
        offset += bytesRead
      }
      const after = await file.stat({ bigint: true })
      if (after.size !== opened.size || after.ctimeNs !== opened.ctimeNs || offset !== bytes.length)
        throw new HttpError(409, '산출물이 변경되었습니다. 다시 시도하세요.')
      return { bytes, size, path, mode: Number(opened.mode) }
    } finally {
      await file.close()
    }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw unavailable()
  }
}

function decodeSample(bytes: Buffer, truncated: boolean) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: truncated })
    return /[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(text) ? undefined : text
  } catch {
    return undefined
  }
}

function verifiedInline(type: string, bytes: Buffer) {
  const prefix = (value: string) => bytes.subarray(0, value.length).toString('latin1') === value
  switch (type) {
    case 'application/pdf':
      return prefix('%PDF-')
    case 'image/png':
      return prefix('\x89PNG\r\n\x1a\n')
    case 'image/jpeg':
      return prefix('\xff\xd8\xff')
    case 'image/gif':
      return prefix('GIF87a') || prefix('GIF89a')
    case 'image/webp':
      return prefix('RIFF') && bytes.toString('latin1', 8, 12) === 'WEBP'
    case 'image/avif':
      return /^ftyp(?:avif|avis)/.test(bytes.toString('latin1', 4, 12))
    case 'image/bmp':
      return prefix('BM')
    default:
      return false
  }
}

export async function describeArtifact(root: string | undefined, source: ArtifactSource) {
  const { bytes, size, mode } = await load(root, source, false)
  const type = typeOf(ext(source.name))
  const binaryFormat =
    (type.startsWith('image/') && type !== 'image/svg+xml') ||
    /^application\/(?:pdf|zip|msword|vnd\.)/.test(type)
  const sample = binaryFormat ? undefined : decodeSample(bytes, bytes.length < size)
  return {
    size,
    nativeOpen: canOpen(source.name, mode, bytes, bytes.length < size),
    binary: sample === undefined,
    preview: sample?.split(/\r?\n/, 3).join('\n').slice(0, 320),
  }
}

export async function readArtifact(root: string | undefined, source: ArtifactSource, download: boolean, viewHtml = false) {
  if (viewHtml && !isHtmlArtifact(source.name)) throw unavailable()
  const { bytes, size } = await load(root, source, true)
  const suffix = ext(source.name)
  let type = typeOf(suffix)
  const inlineMedia = (type.startsWith('image/') && type !== 'image/svg+xml') || type === 'application/pdf'
  let inline = !!inlineMedia && verifiedInline(type, bytes)
  if (inlineMedia && !inline) type = 'application/octet-stream'
  if (textual(type)) {
    if (decodeSample(bytes, false) === undefined) type = 'application/octet-stream'
    else {
      type = (type || 'text/plain') + '; charset=utf-8'
      inline = ['txt', 'log'].includes(suffix)
    }
  }
  if (viewHtml) {
    if (type !== 'text/html; charset=utf-8') throw unavailable()
    inline = true
  }
  // RFC 6266 ASCII fallback plus the real UTF-8 filename for modern clients.
  const fallback = source.name.replace(/[^A-Za-z0-9 ._-]/g, '_')
  const encoded = encodeURIComponent(source.name).replace(
    /['()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
  )
  return {
    bytes,
    headers: {
      'content-type': type,
      'content-disposition': `${inline && !download ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encoded}`,
      'content-length': String(size),
      'x-content-type-options': 'nosniff',
      'content-security-policy': viewHtml ? htmlPolicy : inline ? "default-src 'none'" : "sandbox; default-src 'none'",
      'cache-control': 'no-store',
    },
  }
}

export async function nativeArtifactPath(root: string, source: ArtifactSource, action: 'open' | 'reveal') {
  const file = await load(root, source, action === 'open')
  if (!file.path) throw unavailable()
  if (action === 'open' && !canOpen(source.name, file.mode, file.bytes, false))
    throw new HttpError(403, '이 파일 형식은 다운로드하여 확인하세요.')
  return file.path
}
