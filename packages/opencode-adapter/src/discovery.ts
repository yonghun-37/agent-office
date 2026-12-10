import { closeSync, constants, fstatSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, posix, win32 } from 'node:path'
import { parseConfig } from './config-text.js'
import { locationPaths } from './local-path.js'
import { LocalDirectory, openRegular } from './local-directory.js'
import type { ConfigEntry } from './native-client.js'
import { object, type ObjectValue } from './protocol.js'

export interface ConfigOrigin {
  path: string | null
  os: string
  layer: 'global' | 'config-dir' | 'explicit' | 'project' | 'project-dir' | 'managed' | 'content' | 'runtime'
}
export interface ConfigDocument {
  info: ObjectValue
  origin: ConfigOrigin
}
interface DiscoveryOptions {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  path?: typeof posix
  cwd?: string
  read?: (filename: string) => string | undefined
}

const names = ['opencode.json', 'opencode.jsonc']

export function configLocations(options: DiscoveryOptions = {}) {
  const os = options.platform ?? process.platform
  const path = options.path ?? (os === 'win32' ? win32 : posix)
  const env = options.env ?? process.env
  const cwd = options.cwd ?? process.cwd()
  const home = (os === 'win32' ? env.USERPROFILE : env.HOME) || homedir()
  // 2.3.2 @opencode/util/global-roots uses XDG on every desktop OS.
  const configDir = path.resolve(
    cwd,
    env.OPENCODE_CONFIG_DIR || path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode'),
  )
  const dataDir = path.resolve(cwd, env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'opencode')
  const system =
    os === 'win32'
      ? path.join(env.ProgramData || 'C:\\ProgramData', 'opencode')
      : os === 'darwin'
        ? '/Library/Application Support/opencode'
        : '/etc/opencode'
  const explicit = env.OPENCODE_CONFIG && path.resolve(cwd, env.OPENCODE_CONFIG)
  return { os, path, env, configDir, dataDir, system, explicit }
}

function ancestors(directory: string, path: typeof posix) {
  const result: string[] = []
  for (let dir = path.resolve(directory); ; dir = path.dirname(dir)) {
    result.push(dir)
    if (dir === path.dirname(dir)) return result.reverse()
  }
}

function candidates(project: string, opts: DiscoveryOptions) {
  const { os, path, env, configDir, system, explicit } = configLocations(opts)
  const entries: ConfigOrigin[] = []
  const add = (file: string, layer: ConfigOrigin['layer']) => entries.push({ path: file, os, layer })
  const directory = (dir: string, layer: ConfigOrigin['layer']) => {
    for (const name of names) add(path.join(dir, name), layer)
  }
  directory(configDir, env.OPENCODE_CONFIG_DIR ? 'config-dir' : 'global')
  if (explicit) add(explicit, 'explicit')
  const disabled = env.OPENCODE_CONFIG_PROJECT_DISABLE ?? env.OPENCODE_DISABLE_PROJECT_CONFIG
  if (
    !/^(1|true)$/i.test(disabled ?? '') &&
    ![configDir, system].some((dir) => path.relative(dir, project) === '')
  ) {
    const dirs = ancestors(project, path)
    const visible = (dir: string) => ![configDir, system].some((root) => path.relative(root, dir) === '')
    for (const dir of dirs.filter(visible)) directory(dir, 'project')
    for (const dir of dirs) {
      const supplementary = path.join(dir, '.opencode')
      if (visible(supplementary)) directory(supplementary, 'project-dir')
    }
  }
  if (env.OPENCODE_CONFIG_CONTENT !== undefined) entries.push({ path: null, os, layer: 'content' })
  directory(system, 'managed')
  return entries
}

// The fallback handles named JSON(C) files only. Never follow a project link to
// an arbitrary file, expand a {file:...} reference, or open credential storage.
function readConfig(filename: string) {
  let directory
  let fd
  try {
    directory = LocalDirectory.open(dirname(filename))
    fd = openRegular(directory.at(basename(filename)), constants.O_RDONLY)
    if (fstatSync(fd).size > 4 * 1024 * 1024) return
    return readFileSync(fd, 'utf8')
  } catch {
    // Missing, inaccessible and unsafe source paths do not contribute a document.
    return undefined
  } finally {
    if (fd !== undefined) closeSync(fd)
    directory?.close()
  }
}

// Older config files use provider/options/npm and place named MCP entries
// directly inside mcp. Normalize the fields exposed by the settings forms.
function fileSettings(info: ObjectValue) {
  const providers = Object.entries(object(info.provider)).map(([id, entry]) => {
    const { npm, api, options, name, env, models } = object(entry)
    const { baseURL, apiKey } = object(options)
    const providerID =
      id === 'azure-cognitive-services' ? 'azure' : id === 'google-vertex-anthropic' ? 'google-vertex' : id
    const pkg =
      typeof npm === 'string' && !npm.startsWith('aisdk:') && !npm.startsWith('@opencode/ai/')
        ? 'aisdk:' + npm
        : npm
    return [providerID, { name, env, models, package: pkg, settings: { baseURL: baseURL || api, apiKey } }]
  })
  if (providers.length) info.providers = { ...Object.fromEntries(providers), ...object(info.providers) }

  const mcp = object(info.mcp)
  const servers = Object.entries(mcp).flatMap(([id, value]) => {
    const { type, enabled, timeout, ...fields } = object(value)
    if (type !== 'local' && type !== 'remote') return []
    return [
      [
        id,
        {
          ...fields,
          type,
          ...(typeof enabled === 'boolean' && { disabled: !enabled }),
          ...(typeof timeout === 'number' && {
            timeout: { startup: timeout, catalog: timeout, execution: timeout },
          }),
        },
      ],
    ]
  })
  const nativeServers = object(mcp.servers)
  if (servers.length)
    info.mcp = {
      ...mcp,
      servers: {
        ...Object.fromEntries(servers),
        ...(nativeServers.type === 'local' || nativeServers.type === 'remote' ? {} : nativeServers),
      },
    }
  return info
}

export function discoverConfig(project: string, options: DiscoveryOptions = {}) {
  const { env, path, configDir, dataDir } = configLocations(options)
  const authPath = path.join(dataDir, 'auth.json')
  const documents: ConfigDocument[] = []
  const read = options.read ?? readConfig
  for (const origin of candidates(project, options)) {
    if (
      origin.path &&
      (/^\.env(?:\.|$)/i.test(path.basename(origin.path)) || path.relative(authPath, origin.path) === '')
    )
      continue
    const text = origin.path ? read(origin.path) : env.OPENCODE_CONFIG_CONTENT
    if (text === undefined) continue
    try {
      documents.push({ origin, info: fileSettings(parseConfig(text.replace(/^\uFEFF/, ''))) })
    } catch {
      // OpenCode rejects malformed documents individually while an editor saves.
    }
  }
  return { documents, configDir, dataDir, authPath }
}

export function classifyConfigPath(
  file: string | undefined,
  project: string,
  options: DiscoveryOptions & { remote?: boolean } = {},
): ConfigOrigin {
  if (!options.remote) {
    const { path, os } = configLocations(options)
    if (file) {
      // A duplicate can deliberately occur (e.g. OPENCODE_CONFIG points at a
      // project config). The last occurrence controls the effective setting.
      const matches = candidates(project, options).filter((e) => e.path && path.relative(e.path, file) === '')
      if (matches.length) return { ...matches[matches.length - 1], path: file }
    }
    return { path: file ?? null, os, layer: 'runtime' }
  }
  const sample = file || project
  const path = locationPaths(sample)
  const os = path === win32 ? 'win32' : path.isAbsolute(sample) ? 'posix' : 'unknown'
  const dir = file && path.dirname(file)
  let layer: ConfigOrigin['layer'] = 'runtime'
  if (dir && file && names.includes(path.basename(file).toLowerCase())) {
    const ancestor = (p: string) =>
      !!project && ancestors(project, path).some((a) => path.relative(a, p) === '')
    if (path.basename(dir).toLowerCase() === '.opencode' && ancestor(path.dirname(dir))) layer = 'project-dir'
    else if (
      path.relative('/etc/opencode', dir) === '' ||
      path.relative('/Library/Application Support/opencode', dir) === '' ||
      (os === 'win32' && path.relative('C:\\ProgramData\\opencode', dir) === '')
    )
      layer = 'managed'
    else if (
      path.basename(dir).toLowerCase() === 'opencode' &&
      path.basename(path.dirname(dir)).toLowerCase() === '.config'
    )
      layer = 'global'
    else if (ancestor(dir)) layer = 'project'
  }
  return { path: file ?? null, os, layer }
}

// 2.3.2 Config.load returns integration documents before the global
// directory marker; OPENCODE_CONFIG_CONTENT follows the file-backed layers.
// Directory entries identify even custom server-side global paths.
export function serverConfigDocuments(
  entries: ConfigEntry[],
  project: string,
  options: DiscoveryOptions & { remote?: boolean } = {},
): ConfigDocument[] {
  const global = entries.find((entry) => entry.type === 'directory')?.path
  let passedGlobal = false
  const result: ConfigDocument[] = []
  for (const entry of entries) {
    if (entry.type === 'directory') {
      passedGlobal = true
      continue
    }
    const origin = classifyConfigPath(entry.path, project, options)
    if (
      entry.path &&
      /^\/Library\/Managed Preferences\/(?:[^/]+\/)?ai\.opencode\.managed\.plist$/.test(entry.path)
    ) {
      origin.layer = 'managed'
      origin.os = 'darwin'
    }
    if (!entry.path && passedGlobal) origin.layer = 'content'
    if (entry.path && global) {
      const path = locationPaths(entry.path)
      const dir = path.dirname(entry.path)
      if (!passedGlobal && path.relative(dir, global) === '' && origin.layer !== 'config-dir') {
        origin.layer = 'global'
      } else if (passedGlobal && origin.layer === 'runtime' && !entry.path.endsWith('.plist')) {
        origin.layer = 'explicit'
      }
    }
    result.push({ info: entry.info, origin })
  }
  return result
}

function overlay(base: ObjectValue, next: ObjectValue): ObjectValue {
  const result = Object.assign(Object.create(null), base) as ObjectValue
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined) continue
    result[key] =
      value && typeof value === 'object' && !Array.isArray(value)
        ? overlay(object(result[key]), object(value))
        : value
  }
  return result
}

export function mergeConfigDocuments(documents: ConfigDocument[]) {
  let config: ObjectValue = {}
  const origins: {
    model?: ConfigOrigin
    smallModel?: ConfigOrigin
    providers: Record<string, ConfigOrigin>
    models: Record<string, Record<string, ConfigOrigin>>
    mcp: Record<string, ConfigOrigin>
  } = { providers: Object.create(null), models: Object.create(null), mcp: Object.create(null) }
  for (const { info, origin } of documents) {
    // Provider settings/models are overlays. MCP registrations and the default
    // model selection are replaced as a whole in the native registries.
    config = overlay(config, info)
    if (info.model !== undefined) {
      config.model = info.model
      origins.model = origin
    }
    for (const [id, agent] of Object.entries(object(info.agents))) {
      const selection = object(agent).model
      if (selection === undefined) continue
      object(object(config.agents)[id]).model = selection
      if (id === 'title') origins.smallModel = origin
    }
    for (const [provider, value] of Object.entries(object(info.providers))) {
      origins.providers[provider] = origin
      const models = (origins.models[provider] ??= Object.create(null))
      for (const id of Object.keys(object(object(value).models))) models[id] = origin
    }
    const servers = object(object(config.mcp).servers)
    for (const [id, server] of Object.entries(object(object(info.mcp).servers))) {
      servers[id] = server
      origins.mcp[id] = origin
    }
  }
  return { config, origins }
}
