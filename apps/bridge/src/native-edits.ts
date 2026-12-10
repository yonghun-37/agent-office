import { isDeepStrictEqual } from 'node:util'
import { editJson } from '@agent-office/opencode-adapter/files'
import { HttpError, isObject, object } from './transport.js'

export interface Edit {
  path: (string | number)[]
  value?: unknown
  remove?: boolean
}
export function editsOf(input: unknown): Edit[] {
  if (!Array.isArray(input)) throw new HttpError(422, '필드 변경 목록이 필요합니다.')
  return input.map((raw) => {
    const edit = object(raw)
    if (
      !Array.isArray(edit.path) ||
      !edit.path.length ||
      edit.path.some(
        (k) =>
          (typeof k !== 'string' && !Number.isSafeInteger(k)) ||
          ['__proto__', 'prototype', 'constructor'].includes(String(k)),
      ) ||
      (!Object.hasOwn(edit, 'value') && edit.remove !== true)
    ) {
      throw new HttpError(422, '올바르지 않은 설정 필드입니다.')
    }
    return { path: edit.path, remove: edit.remove === true, value: edit.value }
  })
}

export function fieldValue(value: unknown, path: Edit['path']): unknown {
  for (const key of path)
    value =
      (isObject(value) || Array.isArray(value)) && Object.hasOwn(value, key)
        ? (value as Record<string, unknown>)[key]
        : undefined
  return value
}
// Edit the smallest existing nodes, including when a form submits a whole list of rules.
// YAML/JSONC comments on unaffected rules and unknown hand-authored fields then survive.
export function* changes(before: unknown, after: unknown, path: Edit['path']): Generator<Edit> {
  if (isDeepStrictEqual(before, after)) return
  if (isObject(before) && isObject(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)]))
      yield* changes(before[key], after[key], [...path, key])
  } else if (Array.isArray(before) && Array.isArray(after)) {
    for (let i = 0; i < after.length; i++) yield* changes(before[i], after[i], [...path, i])
    for (let i = before.length - 1; i >= after.length; i--) yield { path: [...path, i], remove: true }
  } else yield after === undefined ? { path, remove: true } : { path, value: after }
}
export function updateJsonText(text: string, before: unknown, after: unknown, path: Edit['path'] = []) {
  for (const change of changes(before, after, path))
    text = editJson(text, change.path, change.remove ? undefined : change.value)
  return text
}
