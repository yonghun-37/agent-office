// Render a small Markdown vocabulary as Svelte elements. Unrecognized markup is text.
type Block =
  | { kind: 'paragraph' | 'quote' | 'code'; text: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'list'; ordered: boolean; start: number; items: string[] }

const marker = /^(#{1,6})\s+|^\s*([-+*]|\d+\.)\s+|^>\s?|^ *```/
export function markdownBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i++]
    if (!line.trim()) continue
    const m = line.match(marker)
    if (line.trimStart().startsWith('```')) {
      const code = []
      while (i < lines.length && !/^ *```\s*$/.test(lines[i])) code.push(lines[i++])
      i++
      blocks.push({ kind: 'code', text: code.join('\n') })
    } else if (m?.[1]) {
      blocks.push({ kind: 'heading', level: m[1].length, text: line.slice(m[0].length) })
    } else if (m?.[2]) {
      const ordered = m[2].endsWith('.')
      const pattern = ordered ? /^\s*\d+\.\s+/ : /^\s*[-+*]\s+/
      const items = [line.replace(pattern, '')]
      while (i < lines.length && pattern.test(lines[i])) items.push(lines[i++].replace(pattern, ''))
      blocks.push({ kind: 'list', ordered, start: ordered ? parseInt(m[2]) : 1, items })
    } else if (line.startsWith('>')) {
      const content = [line.replace(/^>\s?/, '')]
      while (i < lines.length && lines[i].startsWith('>')) content.push(lines[i++].replace(/^>\s?/, ''))
      blocks.push({ kind: 'quote', text: content.join('\n') })
    } else {
      const content = [line]
      while (i < lines.length && lines[i].trim() && !marker.test(lines[i])) content.push(lines[i++])
      blocks.push({ kind: 'paragraph', text: content.join('\n') })
    }
  }
  return blocks
}

export function inlineMarkdown(line: string) {
  const parts: { kind: 'text' | 'code' | 'strong' | 'em' | 'link'; text: string; href?: string }[] = []
  let offset = 0
  for (const match of line.matchAll(
    /`([^`\n]+)`|\*\*([^*\n]+)\*\*|(?<![\p{L}\p{N}_])__([^_\n]+)__(?![\p{L}\p{N}_])|\*([^*\n]+)\*|(?<![\p{L}\p{N}_])_([^_\n]+)_(?![\p{L}\p{N}_])|\[([^\]\n]+)\]\(([^()\s]+)\)/gu,
  )) {
    const [raw, code, bold, underlineBold, italic, underlineItalic, label, url] = match
    if (match.index > offset) parts.push({ kind: 'text', text: line.slice(offset, match.index) })
    if (label && /^https?:\/\//i.test(url)) parts.push({ kind: 'link', text: label, href: url })
    else if (code) parts.push({ kind: 'code', text: code })
    else if (bold || underlineBold) parts.push({ kind: 'strong', text: bold || underlineBold })
    else if (italic || underlineItalic) parts.push({ kind: 'em', text: italic || underlineItalic })
    else parts.push({ kind: 'text', text: raw })
    offset = match.index + raw.length
  }
  if (offset < line.length) parts.push({ kind: 'text', text: line.slice(offset) })
  return parts
}
