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
import { basename, join, resolve, isAbsolute } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  editJson,
  parseConfig,
  ProjectFiles,
  openRegular,
  openSubdirectory,
  sameDirectory,
} from '@agent-office/opencode-adapter/files'
import { localAgentSources, memberIds, ProjectAgents } from './projects/agents.js'
import { agentMarkdown } from './agent-markdown.js'
import type { OpenCodeClient } from '@agent-office/opencode-adapter'
import { updateJsonText } from './native-edits.js'
import {
  assertOffice,
  migrateOffice,
  officeFromLegacy,
  reconcileOfficeAgents,
  repairOfficeWindows,
  repairShowerGates,
} from '@agent-office/world'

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
interface TeamConverter {
  convertTeam(team: Team, options: { promptBodies: Record<string, string>; preview: boolean }): Compiled
}
const encode = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12)
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT'
const marker = 'agent-office'
export const ownedMetadata = { [marker]: true }

// Walk validated parent components for both legacy input and backup destinations.
function withParent<T>(root: string, name: string, create: boolean, fn: (path: string) => T): T {
  const parts = name.replaceAll('\\', '/').split('/')
  if (
    isAbsolute(name) ||
    parts.some(
      (p) => !p || p === '..' || p === '.' || p.includes(':') || /^\.git$/i.test(p) || /\.env/i.test(p),
    )
  ) {
    throw new Error('Invalid migration input path')
  }
  const parent = openSubdirectory(root, parts.slice(0, -1).join('/'), create)
  try {
    return fn(parent.at(parts.at(-1)!))
  } catch (e) {
    if (['ENOTDIR', 'ELOOP'].includes((e as NodeJS.ErrnoException).code ?? '')) {
      throw new Error('Symlink or invalid migration path')
    }
    throw e
  } finally {
    parent.close()
  }
}

function readSource(root: string, name: string): string | undefined {
  try {
    return withParent(root, name, false, (path) => {
      const fd = openRegular(path, constants.O_RDONLY)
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

// A generated v1 roster contains the resolved model IDs. This allows an existing
// demo to migrate without access to the original provider environment.
function recoverDemoModels(team: Team, dir: string) {
  const source = readSource(resolve(dir), 'opencode/roster.json')
  if (!source) return
  let roster: unknown
  try {
    roster = JSON.parse(source)
  } catch {
    throw new Error('Invalid demo model roster')
  }
  if (!object(roster) || !Array.isArray(roster.agents)) throw new Error('Invalid demo model roster')
  for (const entry of roster.agents) {
    if (!object(entry) || typeof entry.model_alias !== 'string' || typeof entry.model_id !== 'string')
      continue
    const alias = entry.model_alias,
      model = team.models[alias]
    const match =
      typeof model === 'string' && /^([^/]+)\/\{env:(OFFICE_LLM_MODEL(?:_[A-Z0-9_]+)?)\}$/.exec(model)
    if (!match || process.env[match[2]] || !entry.model_id.startsWith(match[1] + '/')) continue
    if (/^[\w./:-]+$/.test(entry.model_id.slice(match[1].length + 1))) team.models[alias] = entry.model_id
  }
}

export interface MigrationOptions {
  apply?: boolean
  legacyDir?: string
  demo?: boolean
  expectedDiff?: readonly string[]
  upstream?: OpenCodeClient
}
export async function migrateProject(
  project: string,
  { apply = false, upstream, legacyDir, demo = false, expectedDiff }: MigrationOptions = {},
) {
  const files = new ProjectFiles(resolve(project))
  const officePath = '.agent-office/office.json'
  const currentOffice = files.read(officePath)
  const previousOffice = currentOffice.text === null ? undefined : parseConfig(currentOffice.text)
  const nativeUpgrade = [1, 2, 3].some(version => previousOffice?.schemaVersion === version)
  // Native projects may retain v1 team/config stores after their original import.
  // Reimport those only when explicitly given a legacy directory.
  const nativeProject = !legacyDir && (previousOffice?.schemaVersion === 3 || previousOffice?.schemaVersion === 4)
  const sources = new Map<string, string | undefined>()
  const sourceBytes = (name: string) => {
    if (!legacyDir || !name.startsWith('.agent-office/')) return readSource(files.root, name)
    const bytes = readSource(resolve(legacyDir), name.slice('.agent-office/'.length))
    if (bytes !== undefined || !demo) return bytes
    const local = readSource(files.root, name)
    if (local !== undefined || name !== '.agent-office/team.demo.json') return local
    // The old demo launcher used the bundled team when the operator had no override.
    return readSource(repo, 'opencode/demo/team.demo.json')
  }
  const read = (name: string) => {
    const bytes = sourceBytes(name)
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
    if (nativeProject) return undefined
    const value = store(name)
    if (value !== undefined && !object(value)) throw new Error('Invalid legacy store: ' + name)
    return value
  }
  const teamSource = objectStore('team') ?? (legacyDir ? objectStore('team.demo') : undefined)
  const config = objectStore('office-config'),
    activityMap = objectStore('activity-map')
  const layout = objectStore('office-layout'),
    activities = objectStore('activities'),
    // A native v4 re-run can still finish interrupted, explicitly connected session tagging.
    conversations = (!nativeProject || (previousOffice?.schemaVersion === 4 && upstream))
      ? store('conversations') : undefined
  if (activityMap && !Array.isArray(activityMap.rules)) throw new Error('Invalid activity-map.json rules')
  if (activities && !Array.isArray(activities.activities))
    throw new Error('Invalid activities.json definitions')
  if (layout && (!object(layout.items) || layout.version !== 1))
    throw new Error('Invalid office-layout.json version or items')
  // A project being imported may still keep its custom manifest in the v1 web tree.
  const manifest = nativeProject ? undefined :
    json('.agent-office/manifest.json') ?? json('manifest.json') ?? json('poc/web/public/manifest.json')
  const hasLegacy = [teamSource, config, activityMap, layout, activities, conversations].some(
    (v) => v !== undefined,
  )
  if (!hasLegacy && !previousOffice) throw new Error('No legacy stores under .agent-office')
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
    const generator: TeamConverter = await import(new URL('../migration-data/team.mjs', import.meta.url).href)
    if (!object(teamSource.agents)) throw new Error('Invalid legacy team agents')
    const agents: Fields = Object.create(null)
    const promptBodies: Record<string, string> = Object.create(null)
    for (const [id, entry] of Object.entries(teamSource.agents)) {
      if (typeof entry !== 'string') {
        agents[id] = entry
        continue
      }
      if (!/^[a-z0-9][a-z0-9_-]{0,127}$/.test(id) || entry.replaceAll('\\', '/') !== 'agents/' + id + '.md')
        throw new Error('Invalid legacy agent reference')
      const text = read('.agent-office/' + entry)?.replace(/^\uFEFF/, '')
      if (!text || !text.startsWith('---') || Buffer.byteLength(text) > 256 * 1024)
        throw new Error('Missing or invalid agent Markdown')
      const { metadata, prompt } = agentMarkdown(text)
      if (Object.hasOwn(metadata, 'prompt')) throw new Error('Conflicting legacy Markdown prompt')
      agents[id] = metadata
      promptBodies[id] = prompt
    }
    team = { ...teamSource, agents } as Team
    for (const [id, agent] of Object.entries(team.agents)) {
      if (agent.prompt && !Object.hasOwn(promptBodies, id)) {
        if (!agent.prompt.endsWith('.md')) throw new Error('Expected a Markdown prompt')
        const promptPath = agent.prompt.replaceAll('\\', '/')
        let body = read(promptPath)
        if (
          body === undefined &&
          /^opencode\/agents\/(office-analyst|office-researcher)\.prompt\.md$/.test(promptPath)
        ) {
          body = readSource(repo, 'apps/bridge/migration-data/' + basename(promptPath))
        }
        if (body === undefined) throw new Error('Missing prompt for agent ' + id)
        promptBodies[id] = body
      }
    }
    // OpenCode 2.3.2 needs concrete model IDs in Markdown frontmatter.
    if (
      legacyDir &&
      object(team.models) &&
      Object.values(team.models).some(
        (template) => typeof template === 'string' && /\{env:OFFICE_LLM_MODEL/.test(template),
      )
    )
      recoverDemoModels(team, legacyDir)
    const modelVars = new Set(
      Object.values(team.models).flatMap((s) =>
        [...String(s).matchAll(/\{env:(OFFICE_LLM_MODEL(?:_[A-Z0-9_]+)?)\}/g)].map((m) => m[1]),
      ),
    )
    const unresolved = [...modelVars].filter((k) => !process.env[k]?.trim())
    if (unresolved.length) problems.push('Set model IDs in the process environment: ' + unresolved.join(', '))
    let compiled: Compiled
    try {
      compiled = generator.convertTeam(team, {
        promptBodies,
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
  async function projectMembers() {
    let ids: string[]
    if (upstream) {
      const location = await upstream.location()
      if (!location.project?.id || !sameDirectory(location.directory, files.root))
        throw new Error('Wrong upstream project scope')
      const agents = new ProjectAgents(upstream, location.directory, files)
      await agents.refresh()
      ids = agents.view().ids
    } else {
      ids = localAgentSources(files).ids
    }
    return memberIds([...ids, ...Object.keys(team?.agents ?? {})])
  }
  if (nativeUpgrade && currentOffice.text !== null) {
    const next = migrateOffice(previousOffice, await projectMembers())
    warnings.push(...repairShowerGates(next).warnings)
    entries.push({
      path: officePath,
      etag: currentOffice.etag,
      text: updateJsonText(currentOffice.text, previousOffice, next),
      fields: ['schemaVersion'],
    })
  } else if (previousOffice && currentOffice.text !== null) {
    assertOffice(previousOffice)
    const gates = repairShowerGates(previousOffice)
    const repaired = repairOfficeWindows(gates.office).office
    warnings.push(...gates.warnings)
    if (repaired !== previousOffice) {
      assertOffice(repaired)
      const fields = []
      if (gates.added.length) fields.push('world.items')
      if (repaired !== gates.office) fields.push('world.walls')
      entries.push({
        path: officePath,
        etag: currentOffice.etag,
        text: updateJsonText(currentOffice.text, previousOffice, repaired),
        fields,
      })
    }
  } else {
    const office = officeFromLegacy({ manifest, team, layout, activities, activityMap, officeConfig: config })
    const next = reconcileOfficeAgents(office, await projectMembers())
    warnings.push(...repairShowerGates(next).warnings)
    plan(officePath, encode(next))
  }
  const sessionMarkers = new Map<string, boolean | null>()
  if (conversations !== undefined) {
    if (!Array.isArray(conversations) || conversations.some((r) => !object(r) || typeof r.id !== 'string'))
      throw new Error('Invalid conversations.json')
    if (conversations.length && !upstream)
      problems.push('Connect the original opencode server to verify and tag existing conversations.')
    if (upstream && conversations.length) {
      const location = await upstream.location()
      if (!location.project?.id || !sameDirectory(location.directory, files.root))
        throw new Error('Wrong upstream project scope')
      for (const id of new Set<string>(conversations.map((r) => r.id))) {
        if (!/^ses_[A-Za-z0-9_-]+$/.test(id)) throw new Error('Invalid legacy session ID')
        const session = await upstream.session(id)
        if (
          session.id !== id ||
          session.projectID !== location.project.id ||
          !sameDirectory(session.location?.directory, files.root) ||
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
  if (expectedDiff && !isDeepStrictEqual(expectedDiff, diff))
    throw new Error('Migration plan changed since dry run')
  let backup: string | undefined
  if (apply && problems.length) throw new Error(problems.join('\n'))
  if (apply && (entries.length || ids.length)) {
    for (const e of entries)
      if (files.read(e.path).etag !== e.etag) throw new Error('Destination changed before migration')
    for (const [name, bytes] of sources)
      if (sourceBytes(name) !== bytes) throw new Error('Source changed before migration')
    // Leave the original stores in place. Back up just the allowlisted sources;
    // service credentials and opencode's own database are never opened here.
    const originals = new Map(sources)
    if (currentOffice.text !== null && entries.some(entry => entry.path === officePath)) originals.set(officePath, currentOffice.text)
    backup = backupSources(files.root, originals, sessionMarkers)
    for (const e of entries) files.write(e.path, e.etag, e.text)
    for (const id of ids) await upstream!.updateMetadata(id, ownedMetadata)
  }
  return { diff, warnings, problems, backup }
}
