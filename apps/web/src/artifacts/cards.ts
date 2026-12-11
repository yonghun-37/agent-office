import type { Row } from '../records'

export interface Artifact {
  id: string
  name: string
  type: string
  size?: number
  member?: string
  sessionID: string
  messageID: string
  created: number
  pathKey?: string
  available: boolean
  preview?: string
  local?: boolean
  reveal?: boolean
}
export type Card = Artifact & { root: string }
export type ReportReference = Pick<Card, 'id' | 'root' | 'name' | 'member' | 'sessionID' | 'messageID' | 'created'>
export interface ArtifactList {
  artifacts: Artifact[]
  localActions: boolean
}

export const artifactPath = (root: string) => 'artifacts/' + encodeURIComponent(root)
export const artifactResource = (file: Pick<Card, 'root' | 'id'>) =>
  artifactPath(file.root) + '/' + encodeURIComponent(file.id)
export const isHtmlArtifact = (name: string) => /\.html?$/i.test(name)

const answerId = (file: Card) => JSON.stringify([file.sessionID, file.messageID, 'message'])

// A native assistant can finish with file parts alone. The conversation's text
// projection then has no reply row. The inventory has the finished turn's ID.
export function fileOnlyAnswers(rows: Row[], files: Card[]) {
  const existing = new Set(rows.map(row => row.id))
  const extra: Row[] = []
  for (const file of files) {
    const id = answerId(file)
    if (existing.has(id)) continue
    existing.add(id)
    extra.push({
      id, kind: 'attachment', artifactRoot: file.root, time: file.created,
      evidenceAnswer: { sessionID: file.sessionID, messageID: file.messageID },
      actor: '', who: '', what: '파일 첨부', tool: '',
    })
  }
  return extra.length ? [...rows, ...extra].sort((a, b) => a.time - b.time) : rows
}

export function artifactIndex(files: Card[], rows: Row[], cutoff = Infinity) {
  const reached = new Set(rows.filter(row => row.artifactRoot).map(row => row.id))
  const byReply = new Map<string, Card[]>()
  const latest = new Map<string, Card>()
  for (const file of files) {
    const reply = answerId(file)
    if (file.created > cutoff || !reached.has(reply)) continue
    const group = byReply.get(reply) ?? []
    group.push(file)
    byReply.set(reply, group)
    const key = JSON.stringify([file.root, file.pathKey ?? file.id])
    if ((latest.get(key)?.created ?? -Infinity) <= file.created) latest.set(key, file)
  }
  return { byReply, panel: [...latest.values()].sort((a, b) => b.created - a.created) }
}

export function fileStyle(file: Artifact) {
  const extension = file.name.match(/\.([a-z0-9]{1,10})$/i)?.[1].toUpperCase()
  const label = extension || (file.type.split(';')[0].split('/').at(-1) || '파일').toUpperCase()
  if (file.type.startsWith('image/') || /^(PNG|JPE?G|GIF|WEBP|AVIF|BMP|TIFF?|ICO|SVG)$/.test(label)) return { label, icon: 'image' }
  if (/^(XLSX?|CSV|TSV|ODS)$/.test(label)) return { label, icon: 'table' }
  if (/^(PPTX?|ODP)$/.test(label)) return { label, icon: 'slides' }
  if (/^(HTML?|CSS|JSX?|TSX?|PY|RB|GO|RS|CPP|C|JSON|SH|YAML|YML|SQL|JAVA|XML)$/.test(label))
    return { label, icon: 'code' }
  return { label, icon: 'document' }
}

export function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  const kib = bytes / 1024
  const mb = kib >= 1024
  return (mb ? kib / 1024 : kib).toLocaleString('ko-KR', { maximumFractionDigits: 1 }) + (mb ? ' MiB' : ' KiB')
}
