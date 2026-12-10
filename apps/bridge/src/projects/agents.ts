import { OpenCodeError, type OpenCodeClient } from '@agent-office/opencode-adapter'
import { isWithin, locationPaths, parseConfig, type ProjectFiles } from '@agent-office/opencode-adapter/files'
import { agentMarkdown } from '../agent-markdown.js'
import { isObject } from '../transport.js'

// OpenCode 2.3.2 does not mark its built-in agents in the registry.
const builtIns = new Set(['build', 'plan', 'general', 'explore', 'compaction', 'title', 'summary'])
export const projectAgent = (id: string) => typeof id === 'string' && !!id && !builtIns.has(id)
export const agentFileId = (path: string) => path.replace(/^\.opencode\/agents?\//, '').slice(0, -3)
export const memberIds = (ids: string[]) =>
  [...new Set(ids.filter(projectAgent))].sort().map(id => 'agent/' + id)

function sources(configs: Record<string, unknown>[], markdown = new Map<string, boolean>()) {
  const enabled = new Map<string, boolean>()
  for (const config of configs) {
    if (!isObject(config.agents)) continue
    for (const [id, settings] of Object.entries(config.agents)) {
      if (isObject(settings)) enabled.set(id, settings.disabled !== true)
    }
  }
  const configured = [...enabled.keys()]
  // OpenCode applies the project .opencode directory's Markdown after its JSON documents.
  for (const [path, active] of markdown) enabled.set(agentFileId(path), active)
  const ids = [...enabled.keys()].filter(id => enabled.get(id) && projectAgent(id)).sort()
  return { files: [...markdown.keys()], configured, ids, enabled }
}

export function localAgentSources(files: ProjectFiles) {
  const configs = files.configs().reverse().flatMap(path => {
    const text = files.read(path).text
    // Ignore a partially saved document, as the native loader does.
    try { return [parseConfig(text ?? '{}')] } catch { return [] }
  })
  const markdown = new Map<string, boolean>()
  for (const path of files.agents()) {
    const text = files.read(path).text
    if (text === null) continue
    try {
      const metadata = agentMarkdown(text).metadata
      markdown.set(path, metadata.disabled !== true && metadata.disable !== true)
    } catch {
      // Malformed frontmatter is not a usable native declaration.
    }
  }
  return sources(configs, markdown)
}

async function optional<T>(read: Promise<T[]> | undefined): Promise<T[]> {
  try {
    return await read ?? []
  } catch (error) {
    if (error instanceof OpenCodeError && error.status === 501) return []
    throw error
  }
}

export class ProjectAgents {
  private runtime: string[] = []
  private declared = sources([])
  private removed = new Set<string>()

  constructor(
    private client: OpenCodeClient,
    private directory: string,
    private files?: ProjectFiles,
  ) {}

  async refresh() {
    const [agents, config] = await Promise.all([
      optional(this.client.agents?.()),
      this.files ? [] : optional(this.client.config?.()),
    ])
    this.runtime = agents.filter(a => a.builtin !== true && a.disabled !== true).map(a => a.id)
    const path = locationPaths(this.directory)
    const remote = config.flatMap(c =>
      c.type === 'document' && c.path && path.isAbsolute(c.path) && isWithin(this.directory, c.path, path)
        ? [c.info] : [],
    )
    this.setDeclared(this.files ? localAgentSources(this.files) : sources(remote))
    for (const id of this.removed) if (!this.runtime.includes(id)) this.removed.delete(id)
  }

  refreshFiles() {
    if (this.files) this.setDeclared(localAgentSources(this.files))
  }

  private setDeclared(next: ReturnType<typeof sources>) {
    // The native file watcher can still report an agent whose file was just removed.
    for (const id of this.declared.ids) if (!next.ids.includes(id)) this.removed.add(id)
    for (const id of next.ids) this.removed.delete(id)
    this.declared = next
  }

  view() {
    const { files, configured, ids, enabled } = this.declared
    const runtime = this.runtime.filter(id => projectAgent(id) && !this.removed.has(id) && enabled.get(id) !== false)
    return { files, configured, ids: [...new Set([...ids, ...runtime])].sort() }
  }
}
