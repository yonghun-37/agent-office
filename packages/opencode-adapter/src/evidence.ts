import { object, string } from './protocol.js'

/** Only this bounded projection may cross into the history store. */
export interface ToolEvidence {
  observed?: number
  input?: string
  output?: string
  filePath?: string
  fileName?: string
  resources?: string[]
  resourceCount?: number
}

const limit = 2048
const mask = '[redacted]'
const secretField =
  /password|passwd|api[-_]?key|token|credential|authorization|secret|cookie|signature|private[-_]?key/i
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
function scrub(text: string) {
  if (/^data:[^,]{0,100};base64,/i.test(text)) return '[바이너리 생략]'
  return text
    .slice(0, 8192)
    .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/gi, mask)
    .replace(/^(\s*(?:cookie|set-cookie|authorization)\s*:)[^\n]*/gim, '$1 ' + mask)
    .replace(/(--(?:password|passwd|api[-_]?key|token|secret)\s+)(?:"[^"]*"|'[^']*'|[^\s]+)/gi, '$1' + mask)
    .replace(/data:[^,\s]{0,100};base64,[a-z0-9+/=]+/gi, '[바이너리 생략]')
    .replace(/\b(?:Basic|Bearer)\s+[^\s"',;}]+/gi, mask)
    .replace(
      /((?:(?<![\w.-])[\w.-]{0,48}(?:password|passwd|api[-_]?key|token|credential|authorization|secret|cookie|signature)[\w.-]*|[?&]key)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s&,;}]+)/gi,
      '$1' + mask,
    )
    .replace(/(\b[a-z][\w+.-]{0,30}:\/\/)[^\/\s@]+@/g, '$1' + mask + '@')
    .replace(
      /\b(?:sk-[\w-]{10,}|gh[pousr]_[\w]{10,}|github_pat_[\w]+|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+)/g,
      mask,
    )
}

export function evidenceExcerpt(value: unknown): string | undefined {
  if (value === undefined || value === null) return
  if (typeof value === 'string') {
    if (value.length <= 8192 && /^\s*[[{]/.test(value)) {
      try {
        value = JSON.parse(value)
      } catch {
        /* Preserve non-JSON text. */
      }
    }
    if (typeof value === 'string') return cut(scrub(value), limit)
  }
  let remaining = 80
  function visit(item: unknown, depth: number): unknown {
    if (--remaining < 0 || depth > 5) return '…'
    if (typeof item === 'string') return cut(scrub(item), limit)
    if (Array.isArray(item)) return item.slice(0, 20).map((v) => visit(v, depth + 1))
    if (item && typeof item === 'object') {
      const pairs: [string, unknown][] = []
      for (const key in item) {
        if (!Object.hasOwn(item, key)) continue
        if (pairs.length === 24 || remaining <= 0) {
          pairs.push(['…', '…'])
          break
        }
        if (
          key === 'blob' ||
          (key === 'data' && ['image', 'audio', 'file'].includes(String(object(item).type)))
        ) {
          pairs.push([key, '[바이너리 생략]'])
          continue
        }
        pairs.push([
          cut(scrub(key), 120),
          secretField.test(key) || /^(?:headers|env|environment)$/i.test(key)
            ? mask
            : visit(object(item)[key], depth + 1),
        ])
      }
      return Object.fromEntries(pairs)
    }
    return item
  }
  return cut(JSON.stringify(visit(value, 0)), limit)
}

function resultExcerpt(output: unknown): string | undefined {
  const parts = Array.isArray(output) ? output : object(output).content
  if (!Array.isArray(parts)) return evidenceExcerpt(output)
  const lines: string[] = []
  let remaining = limit
  for (const raw of parts.slice(0, 32)) {
    const part = object(raw)
    const binary = ['image', 'audio', 'file'].includes(String(part.type)) || typeof part.blob === 'string'
    const value = binary
      ? '[' + (string(part.mimeType ?? part.mime) || String(part.type)) + ' · 바이너리 생략]'
      : evidenceExcerpt(part.type === 'text' ? part.text : raw)
    if (!value) continue
    lines.push(cut(value, remaining))
    remaining -= value.length + 1
    if (remaining <= 0) break
  }
  return lines.join('\n') || undefined
}

export function captureToolEvidence(
  tool: string,
  server: string | undefined,
  input: unknown,
  output: unknown,
): ToolEvidence {
  const args = object(input)
  // R14 keeps mutation destinations but never persists the file bodies.
  if (!server && ['write', 'edit', 'patch', 'apply_patch'].includes(tool)) {
    input = Object.fromEntries(
      Object.entries(args).map(([key, value]) => [
        key,
        /^(?:content|oldString|newString|patchText|patch)$/i.test(key) ? '[파일 내용 생략]' : value,
      ]),
    )
  }
  const file = !server && tool === 'read' ? string(args.filePath ?? args.path ?? args.file_path) : undefined
  if (file && /(?:^|[\\/])(?:\.[^\\/]+|id_(?:rsa|ed25519)|[^\\/]*\.(?:pem|key|p12|pfx))(?:$|[\\/])/i.test(file))
    return { fileName: file.split(/[\\/]/).at(-1)?.slice(0, 255), input: mask, output: mask }
  const resources = new Set<string>()
  function resource(value: unknown) {
    if (typeof value === 'string' && /^[\w+.-]+:\/\//.test(value) && resources.size < 12)
      resources.add(cut(scrub(value), 512))
  }
  resource(args.uri)
  resource(args.url)
  const blocks = Array.isArray(output) ? output : object(output).content
  if (Array.isArray(blocks))
    for (const block of blocks.slice(0, 32)) {
      const part = object(block)
      resource(part.uri)
      resource(object(part.resource).uri)
    }
  return {
    input: evidenceExcerpt(input),
    output: resultExcerpt(output),
    filePath: file && file.length <= 4096 ? file : undefined,
    resources: resources.size ? [...resources] : undefined,
  }
}
