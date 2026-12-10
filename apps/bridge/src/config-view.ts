import { parseConfig, type ProjectFiles } from '@agent-office/opencode-adapter/files'
import { isObject } from './transport.js'
type Fields = Record<string, unknown>
const record = (x: unknown): Fields => (isObject(x) ? x : {})
export function configuredAgentIds(configs: Fields[]) {
  return [...new Set(configs.flatMap((config) => Object.keys(record(config.agents))))]
}
export function projectMemberIds(files: ProjectFiles): string[] {
  const config = files.configs().flatMap(path => {
    const text = files.read(path).text
    // A partially edited native config must not prevent the floor from opening.
    try { return [parseConfig(text ?? '{}')] } catch { return [] }
  })
  const builtIns = new Set(['build', 'plan', 'general', 'explore', 'compaction', 'title', 'summary'])
  const names = [...files.agents().map(path => path.replace(/^\.opencode\/agents?\//, '').replace(/\.md$/, '')),
    ...configuredAgentIds(config).filter(id => !builtIns.has(id))]
  return [...new Set(names.map(id => 'agent/' + id))]
}
export const select = (x: unknown, keys: string[]) =>
  Object.fromEntries(Object.entries(record(x)).filter(([key]) => keys.includes(key)))
const secret = /(?:password|passwd|api[-_]?key|token|credential|authorization|secret|cookie|signature)/i
const reference = /^(?:Bearer |Basic )?\{(?:env:[A-Za-z_][A-Za-z_0-9]*|file:[^{}]+)\}$/
function sensitive(path: (string | number)[]) {
  return path.some((k) => secret.test(String(k)) || ['headers', 'environment'].includes(String(k)))
}
export function masked(value: unknown, path: (string | number)[] = [], reading = true): unknown {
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
// Only data displayed by a settings form may be returned to an unauthenticated viewer.
// Source files may also contain arbitrary plugins, custom headers and native extension data.
export function settingsConfig(doc: Fields) {
  const providers = Object.fromEntries(
    Object.entries(record(doc.providers)).map(([id, v]) => [
      id,
      {
        ...select(v, ['name', 'package', 'disabled', 'env']),
        settings: select(record(v).settings, ['baseURL', 'apiKey']),
        models: Object.fromEntries(
          Object.entries(record(record(v).models)).map(([key, model]) => [
            key,
            select(model, ['name', 'disabled']),
          ]),
        ),
      },
    ]),
  )
  const servers = Object.fromEntries(
    Object.entries(record(record(doc.mcp).servers)).map(([id, v]) => [
      id,
      select(v, ['type', 'disabled', 'url', 'command', 'oauth', 'timeout']),
    ]),
  )
  const overrides = Object.fromEntries(
    Object.entries(record(doc.agents)).map(([id, v]) => [id, select(v, ['model'])]),
  )
  return masked({
    ...select(doc, ['model', 'default_agent', 'permissions']),
    providers,
    mcp: { servers },
    agents: overrides,
  })
}

export function agentSettings(metadata: Fields) {
  return {
    ...select(metadata, ['description', 'mode', 'model', 'permissions']),
    request: { body: select(record(record(metadata.request).body), ['temperature']) },
  }
}
