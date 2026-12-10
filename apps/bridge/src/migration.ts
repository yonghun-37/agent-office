import {
  readFileSync,
  mkdirSync,
  writeFileSync,
  constants,
  openSync,
  fstatSync,
  closeSync,
  fsyncSync,
} from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join, resolve, isAbsolute } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { editJson, parseConfig, ProjectFiles } from '@agent-office/opencode-adapter/files'
import type { OpenCodeClient } from '@agent-office/opencode-adapter'
import { assertOffice, officeFromLegacy } from '@agent-office/world'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
type Fields = Record<string, unknown>
function object(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
interface Team extends Fields {
  default_agent: string
  agents: Record<string, { prompt?: string; model: string }>
  models: Record<string, string>
}
type Compiled = { config: Fields; documents: Record<string, string> }
interface LegacyReader {
  expandAgents(
    team: unknown,
    path: string,
    readAgent: (ref: string) => string,
  ): { team: Team; promptBodies: Record<string, string> }
}
interface LegacyCompiler {
  compile(team: Team, options: { promptBodies: Record<string, string>; preview: boolean }): Compiled
}
const encode = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12)
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT'
const marker = 'agent-office'
export const ownedMetadata = { [marker]: true }

// Walk from a pinned project directory. A concurrent symlink swap in a
// legacy directory must not redirect a read or publish a backup outside it.
function withParent<T>(root: string, name: string, create: boolean, fn: (path: string) => T): T {
  const parts = name.split('/')
  if (
    isAbsolute(name) ||
    parts.some((p) => !p || p === '..' || p === '.' || p === '.git' || p.includes('.env'))
  ) {
    throw new Error('Invalid migration input path')
  }
  const flags = constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_RDONLY
  let fd = openSync(root, flags)
  try {
    for (const part of parts.slice(0, -1)) {
      const child = join('/proc/self/fd', String(fd), part)
      if (create) {
        try {
          mkdirSync(child, { mode: 0o700 })
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
        }
      }
      const next = openSync(child, flags)
      closeSync(fd)
      fd = next
    }
    return fn(join('/proc/self/fd', String(fd), parts.at(-1)!))
  } catch (e) {
    if (['ENOTDIR', 'ELOOP'].includes((e as NodeJS.ErrnoException).code ?? '')) {
      throw new Error('Symlink or invalid migration path')
    }
    throw e
  } finally {
    closeSync(fd)
  }
}

function readSource(root: string, name: string): string | undefined {
  try {
    return withParent(root, name, false, (path) => {
      const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      try {
        const stat = fstatSync(fd)
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4 * 1024 * 1024)
          throw new Error('Invalid migration input file')
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(fd))
      } finally {
        closeSync(fd)
      }
    })
  } catch (e) {
    if (missing(e)) return undefined
    throw e
  }
}

function backupSources(
  root: string,
  sources: Map<string, string | undefined>,
  sessionMarkers: Map<string, boolean | null>,
): string {
  const folder = '.agent-office/backups/migration-' + randomUUID()
  withParent(root, folder, true, (path) => mkdirSync(path, { mode: 0o700 }))
  const records = new Map(sources)
  if (sessionMarkers.size) {
    // Only this field can change. Other native metadata may contain private content.
    records.set('session-ownership.json', encode(Object.fromEntries(sessionMarkers)))
  }
  for (const [name, bytes] of records) {
    if (bytes === undefined) continue
    withParent(root, folder + '/' + name, true, (path) => {
      const fd = openSync(path, 'wx', 0o600)
      try {
        writeFileSync(fd, bytes)
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
    })
  }
  return folder
}
function mergeConfig(text: string, additions: Fields, name: string) {
  const changes: string[] = []
  function add(existing: Fields, incoming: Fields, path: string[]) {
    for (const [key, value] of Object.entries(incoming)) {
      const field = [...path, key]
      if (!Object.hasOwn(existing, key)) {
        text = editJson(text, field, value)
        changes.push(field.join('.'))
      } else if (object(value) && object(existing[key])) {
        add(existing[key], value, field)
      } else if (!isDeepStrictEqual(existing[key], value))
        throw new Error('Native configuration conflict in ' + name + ' at ' + field.join('.'))
    }
  }
  add(parseConfig(text), additions, [])
  return { text, changes }
}

export interface MigrationOptions {
  apply?: boolean
  upstream?: OpenCodeClient
}
export async function migrateProject(project: string, { apply = false, upstream }: MigrationOptions = {}) {
  const files = new ProjectFiles(resolve(project))
  const sources = new Map<string, string | undefined>()
  const read = (name: string) => {
    const bytes = readSource(files.root, name)
    sources.set(name, bytes)
    return bytes
  }
  const json = (name: string): unknown => {
    const bytes = read(name)
    if (bytes === undefined) return undefined
    try {
      return JSON.parse(bytes.replace(/^\uFEFF/, ''))
    } catch {
      throw new Error('Invalid JSON in ' + name)
    }
  }
  const store = (name: string) => json('.agent-office/' + name + '.json')
  const objectStore = (name: string) => {
    const value = store(name)
    if (value !== undefined && !object(value)) throw new Error('Invalid legacy store: ' + name)
    return value
  }
  const teamSource = objectStore('team')
  const config = objectStore('office-config'),
    activityMap = objectStore('activity-map')
  const layout = objectStore('office-layout'),
    activities = objectStore('activities'),
    conversations = store('conversations')
  if (activityMap && !Array.isArray(activityMap.rules)) throw new Error('Invalid activity-map.json rules')
  if (activities && !Array.isArray(activities.activities))
    throw new Error('Invalid activities.json definitions')
  if (layout && (!object(layout.items) || layout.version !== 1))
    throw new Error('Invalid office-layout.json version or items')
  const manifest =
    json('.agent-office/manifest.json') ??
    json('manifest.json') ??
    json('poc/web/public/manifest.json') ??
    JSON.parse(readFileSync(join(repo, 'poc/web/public/manifest.json'), 'utf8'))
  if (![teamSource, config, activityMap, layout, activities, conversations].some((v) => v !== undefined))
    throw new Error('No legacy stores under .agent-office')
  const entries: { path: string; etag: string; text: string; fields: string[] }[] = []
  const warnings: string[] = []
  const problems: string[] = []
  const plan = (path: string, text: string, fields: string[] = [], merge = false) => {
    const old = files.read(path)
    if (old.text === text) return
    if (old.text !== null && !merge) throw new Error('Existing native file differs: ' + path)
    entries.push({ path, etag: old.etag, text, fields })
  }
  let team: Team | undefined
  if (teamSource !== undefined) {
    const legacy: LegacyReader = await import(
      new URL('../../../opencode/studio-agents.mjs', import.meta.url).href
    )
    const generator: LegacyCompiler = await import(
      new URL('../../../opencode/build-team-config.mjs', import.meta.url).href
    )
    const expanded = legacy.expandAgents(teamSource, join(files.root, '.agent-office/team.json'), (ref) => {
      const body = read('.agent-office/' + ref)
      if (body === undefined || Buffer.byteLength(body) > 256 * 1024)
        throw new Error('Missing or oversized agent Markdown')
      return body.replace(/^\uFEFF/, '')
    })
    team = expanded.team
    for (const [id, agent] of Object.entries(team.agents)) {
      if (agent.prompt && !Object.hasOwn(expanded.promptBodies, id)) {
        if (!agent.prompt.endsWith('.md')) throw new Error('Expected a Markdown prompt')
        let body = read(agent.prompt)
        if (
          body === undefined &&
          /^opencode\/agents\/(office-analyst|office-researcher)\.prompt\.md$/.test(agent.prompt)
        ) {
          body = readSource(repo, agent.prompt)
        }
        if (body === undefined) throw new Error('Missing prompt for agent ' + id)
        expanded.promptBodies[id] = body
      }
    }
    // Markdown frontmatter in 2.3.2 does not expand variables. The old generator
    // already resolves non-secret model IDs from the process environment.
    const modelVars = new Set(
      Object.values(team.models).flatMap((s) =>
        [...String(s).matchAll(/\{env:(OFFICE_LLM_MODEL(?:_[A-Z0-9_]+)?)\}/g)].map((m) => m[1]),
      ),
    )
    const unresolved = [...modelVars].filter((k) => !process.env[k]?.trim())
    if (unresolved.length) problems.push('Set model IDs in the process environment: ' + unresolved.join(', '))
    let compiled: Compiled
    try {
      compiled = generator.compile(team, {
        promptBodies: expanded.promptBodies,
        preview: unresolved.length > 0,
      })
    } catch {
      throw new Error(
        'Legacy team validation failed. Check agent definitions, prompt files, model IDs and credential references.',
      )
    }
    if (team.fallback_model) warnings.push('Legacy fallback_model retry has no native equivalent.')
    for (const [id, text] of Object.entries(compiled.documents)) {
      const paths = files.agents().filter((name) => name.replace(/^\.opencode\/agents?\//, '') === id + '.md')
      if (paths.length > 1) throw new Error('Duplicate native agent ' + id)
      plan(paths[0] ?? '.opencode/agents/' + id + '.md', text)
    }
    const paths = files.configs()
    if (paths.length > 1) throw new Error('Multiple project configuration sources require an explicit merge')
    const path = paths[0] ?? 'opencode.json'
    const before = files.read(path)
    const existing = parseConfig(before.text ?? '{}')
    if (
      object(existing.agents) &&
      Object.keys(compiled.documents).some((id) => Object.hasOwn(existing.agents as Fields, id))
    ) {
      throw new Error('Existing inline agent conflicts with legacy Markdown destination')
    }
    const merged = mergeConfig(before.text ?? '{}\n', compiled.config, path)
    plan(path, before.text === null ? encode(compiled.config) : merged.text, merged.changes, true)
    const variables = [
      ...new Set(
        [...JSON.stringify(compiled.config).matchAll(/\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1]),
      ),
    ]
    if (variables.length)
      warnings.push(
        'Configure the opencode service environment (existing secrets.env can be its EnvironmentFile): ' +
          variables.join(', '),
      )
  }
  const office = officeFromLegacy({ manifest, team, layout, activities, activityMap, officeConfig: config })
  assertOffice(office)
  const officePath = '.agent-office/office.json'
  const currentOffice = files.read(officePath)
  let previousOffice: unknown
  if (currentOffice.text !== null) {
    try {
      previousOffice = JSON.parse(currentOffice.text.replace(/^\uFEFF/, ''))
    } catch {
      throw new Error('Invalid existing office.json')
    }
  }
  if (!isDeepStrictEqual(previousOffice, office)) plan(officePath, encode(office))
  const sessionMarkers = new Map<string, boolean | null>()
  if (conversations !== undefined) {
    if (!Array.isArray(conversations) || conversations.some((r) => !object(r) || typeof r.id !== 'string'))
      throw new Error('Invalid conversations.json')
    if (conversations.length && !upstream)
      problems.push('Connect the original opencode server to verify and tag existing conversations.')
    if (upstream && conversations.length) {
      const location = await upstream.location()
      if (!location.project?.id || location.directory !== files.root)
        throw new Error('Wrong upstream project scope')
      for (const id of new Set<string>(conversations.map((r) => r.id))) {
        if (!/^ses_[A-Za-z0-9_-]+$/.test(id)) throw new Error('Invalid legacy session ID')
        const session = await upstream.session(id)
        if (
          session.id !== id ||
          session.projectID !== location.project.id ||
          session.location?.directory !== files.root ||
          session.parentID ||
          session.fork
        )
          throw new Error('Legacy conversation is outside the selected root scope')
        const current = session.metadata?.[marker]
        if (current !== undefined && typeof current !== 'boolean')
          throw new Error('Conflicting native session metadata')
        if (current !== true) sessionMarkers.set(id, current ?? null)
      }
    }
  }
  const ids = [...sessionMarkers.keys()]
  const diff = entries.map(
    (e) =>
      (e.etag === '"missing"' ? '+ ' : '~ ') +
      e.path +
      ' ' +
      e.etag +
      ' -> ' +
      hash(e.text) +
      (e.fields.length ? ' [' + e.fields.join(', ') + ']' : ''),
  )
  diff.push(...ids.map((id) => '+ session/' + id + '/metadata/' + marker))
  let backup: string | undefined
  if (apply && problems.length) throw new Error(problems.join('\n'))
  if (apply && (entries.length || ids.length)) {
    for (const e of entries)
      if (files.read(e.path).etag !== e.etag) throw new Error('Destination changed before migration')
    for (const [name, bytes] of sources)
      if (readSource(files.root, name) !== bytes) throw new Error('Source changed before migration')
    // Leave the original stores in place. Back up just the allowlisted sources;
    // service credentials and opencode's own database are never opened here.
    backup = backupSources(files.root, sources, sessionMarkers)
    for (const e of entries) files.write(e.path, e.etag, e.text)
    for (const id of ids) await upstream!.updateMetadata(id, ownedMetadata)
  }
  return { diff, warnings, problems, backup }
}
