import { applyEdits, modify, parse, type ParseError } from 'jsonc-parser'

export function parseConfig(text: string): Record<string, unknown> {
  const errors: ParseError[] = []
  const value: unknown = parse(text.replace(/^\uFEFF/, ''), errors, { allowTrailingComma: true })
  if (errors.length || !value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid project config')
  return value as Record<string, unknown>
}
export function editJson(text: string, path: (string | number)[], value: unknown): string {
  if (!path.length || path.some((key) => ['__proto__', 'prototype', 'constructor'].includes(String(key)))) {
    throw new Error('Invalid config field')
  }
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : ''
  text = text.slice(bom.length)
  parseConfig(text)
  const indent = text.match(/\n([ \t]+)"/)?.[1] || '  '
  const edits = modify(text, path, value, {
    formattingOptions: {
      tabSize: indent.length,
      insertSpaces: !indent.startsWith('\t'),
      eol: text.includes('\r\n') ? '\r\n' : '\n',
    },
  })
  const result = applyEdits(text, edits)
  parseConfig(result)
  return bom + result
}
