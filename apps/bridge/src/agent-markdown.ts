import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { isAlias, isMap, isSeq, parseDocument, stringify } from 'yaml'
import type { Rule } from '@agent-office/opencode-adapter/permissions'
import { HttpError, object } from './transport.js'

import { changes, fieldValue, type Edit } from './native-edits.js'

// The native runtime consumes only the expanded body. A digest lets editors discard the
// optional template when a human or another native client changes that body directly.
const templateMarker = /^# agent-office-template: ([a-f0-9]{64}) (.+)\r?\n/m
const digest = (text: string) => createHash('sha256').update(text).digest('hex')
export function agentMarkdown(text: string) {
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : ''
  text = text.slice(bom.length)
  const match = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(text)
  if ((!match || match.index !== 0) && text.startsWith('---'))
    throw new HttpError(422, '에이전트 머리말의 닫는 구분선을 확인하세요.')
  const header = match?.index === 0 ? match : null
  const prompt = header ? text.slice(header[0].length) : text
  const source = header?.[1] ?? ''
  const marker = templateMarker.exec(source)
  const yaml = marker ? source.replace(templateMarker, '') : source
  let template: string | undefined
  if (marker && marker[1] === digest(prompt)) {
    try {
      const parsed: unknown = JSON.parse(marker[2])
      if (typeof parsed === 'string') template = parsed
    } catch {
      /* A hand-edited comment doesn't change the native prompt. */
    }
  }
  const doc = parseDocument(yaml || '{}', { schema: 'core' })
  if (doc.errors.length || !isMap(doc.contents))
    throw new HttpError(422, '에이전트 YAML 머리말을 확인하세요.')
  const metadata = object(doc.toJS({ maxAliasCount: 32 }))
  return {
    metadata,
    prompt,
    template,
    updatePermissions(permissions: Rule[]) {
      if (!header) return null
      // Use the value's range in the original source, including any template comment.
      const value = parseDocument(source).get('permissions', true)
      if ((!isSeq(value) && !isAlias(value)) || !value.range) return null
      const [start, end] = value.range
      const block = isSeq(value) && !value.flow
      let replacement = stringify(permissions, { collectionStyle: block ? 'block' : 'flow', lineWidth: 0 }).trimEnd()
      if (block) {
        const nl = source.slice(start, end).match(/\r?\n$/)?.[0] ?? '\n'
        const column = start - source.lastIndexOf('\n', start - 1) - 1
        replacement = replacement.replaceAll('\n', nl + ' '.repeat(column)) + nl
      }
      const offset = header[0].indexOf('\n') + 1
      const next = bom + text.slice(0, offset + start) + replacement + text.slice(offset + end)
      // A YAML anchor can also be referenced from a different setting.
      const updated = agentMarkdown(next)
      return isDeepStrictEqual(updated.metadata, { ...metadata, permissions }) ? next : null
    },
    update(edits: Edit[], newPrompt?: unknown, newTemplate?: unknown) {
      if (newPrompt !== undefined && typeof newPrompt !== 'string')
        throw new HttpError(422, '시스템 프롬프트는 문자열이어야 합니다.')
      if (newTemplate !== undefined && typeof newTemplate !== 'string')
        throw new HttpError(422, '프롬프트 템플릿은 문자열이어야 합니다.')
      const body = newPrompt ?? prompt
      const pattern = newTemplate ?? (body === prompt ? template : undefined)
      const nl = text.includes('\r\n') ? '\r\n' : '\n'
      const comment =
        pattern && /\{\{(?:team|tools|activities)\}\}/.test(pattern)
          ? '# agent-office-template: ' + digest(body) + ' ' + JSON.stringify(pattern) + nl
          : ''
      if (!edits.length) {
        if (header) {
          const lines = header[0].indexOf('\n') + 1
          return (
            bom + header[0].slice(0, lines) + comment + yaml + header[0].slice(lines + source.length) + body
          )
        }
        return bom + (comment ? '---' + nl + comment + '{}' + nl + '---' + nl + body : body)
      }
      if (!header && isMap(doc.contents)) doc.contents.flow = false
      try {
        for (const edit of edits) {
          const existing = fieldValue(doc.toJS({ maxAliasCount: 32 }), edit.path)
          for (const part of changes(existing, edit.remove ? undefined : edit.value, edit.path)) {
            if (part.remove) doc.deleteIn(part.path)
            else doc.setIn(part.path, part.value)
          }
        }
      } catch {
        throw new HttpError(422, '에이전트 설정 필드를 수정할 수 없습니다.')
      }
      return (
        bom + '---' + nl + comment + doc.toString({ lineWidth: 0 }).replace(/\n/g, nl) + '---' + nl + body
      )
    },
  }
}
