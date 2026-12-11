import { OpenCodeError, type InventoryTool, type OpenCodeClient } from '@agent-office/opencode-adapter'
import { lstatSync, watch, type FSWatcher } from 'node:fs'
import { join } from 'node:path'
import { FileConflict, isWithin, locationPaths, parseConfig, type ProjectFiles } from '@agent-office/opencode-adapter/files'
import { syncToolRules } from '@agent-office/opencode-adapter/permissions'
import { agentMarkdown } from '../agent-markdown.js'
import { HttpError, isObject } from '../transport.js'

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

export function localAgentSources(files: ProjectFiles, requireComplete = false) {
  const configs = files.configs().reverse().flatMap(path => {
    const text = files.read(path).text
    try { return [parseConfig(text ?? '{}')] } catch {
      if (requireComplete) throw new HttpError(422, path + '의 에이전트 설정을 확인하세요.')
      return []
    }
  })
  const markdown = new Map<string, boolean>()
  for (const path of files.agents()) {
    const text = files.read(path).text
    if (text === null) continue
    try {
      const metadata = agentMarkdown(text).metadata
      markdown.set(path, metadata.disabled !== true && metadata.disable !== true)
    } catch (error) {
      if (requireComplete) throw error
    }
  }
  return sources(configs, markdown)
}

async function optional<T>(read: Promise<T[]> | undefined) {
  try {
    return await read
  } catch (error) {
    if (error instanceof OpenCodeError && error.status === 501) return
    throw error
  }
}

export class ProjectAgents {
  private runtime: string[] = []
  private loaded?: Set<string>
  private registryCheck = 0
  private declared = sources([])

  constructor(
    private client: OpenCodeClient,
    private directory: string,
    private files?: ProjectFiles,
  ) {}

  async refresh() {
    // Agent.Info has no source path. A cached native registry entry cannot prove that
    // a deleted project file still exists, particularly on the first load after a restart.
    if (this.files) return this.refreshFiles()
    const [agents, config] = await Promise.all([
      optional(this.client.agents?.()),
      optional(this.client.config?.()),
    ])
    if (agents) this.runtime = agents.filter(a => a.builtin !== true && a.disabled !== true).map(a => a.id)
    if (config) {
      const path = locationPaths(this.directory)
      const remote = config.flatMap(c =>
        c.type === 'document' && c.path && path.isAbsolute(c.path) && isWithin(this.directory, c.path, path)
          ? [c.info] : [],
      )
      this.declared = sources(remote)
    }
  }

  async refreshRegistry() {
    if (!this.files) return
    const check = ++this.registryCheck
    try {
      const agents = await this.client.agents?.()
      if (agents && check === this.registryCheck)
        this.loaded = new Set(agents.filter(agent => agent.disabled !== true).map(agent => agent.id))
    } catch {
      // A transport failure does not establish that OpenCode unloaded any agents.
    }
  }

  missing() {
    const loaded = this.loaded
    return loaded ? this.declared.ids.filter(id => !loaded.has(id)) : []
  }

  refreshFiles() {
    // A partially edited declaration cannot establish that someone left the project.
    if (this.files) this.declared = localAgentSources(this.files, true)
  }

  syncToolPermissions(tools: readonly InventoryTool[]) {
    if (!this.files) return
    let changed = false
    try {
      for (const path of this.files.agents()) {
        if (!/^\.opencode\/agents\/[^/]+\.md$/.test(path)) continue
        const { text, etag } = this.files.read(path)
        if (text === null) continue
        let updated: string | null
        try {
          const agent = agentMarkdown(text)
          const rules = syncToolRules(agent.metadata.permissions, tools)
          updated = rules && agent.updatePermissions(rules)
        } catch (error) {
          if (error instanceof HttpError || error instanceof ReferenceError) continue
          throw error
        }
        if (updated === null) continue
        try {
          this.files.write(path, etag, updated)
          changed = true
        } catch (error) {
          if (!(error instanceof FileConflict)) throw error
        }
      }
    } finally {
      if (changed) this.refreshFiles()
    }
  }

  watchFiles(changed: () => void) {
    const root = this.files?.root
    if (!root) return () => {}
    const watches: FSWatcher[] = []
    let timer: ReturnType<typeof setTimeout>
    const clear = () => {
      clearTimeout(timer)
      for (const watcher of watches.splice(0)) watcher.close()
    }
    // Watch only declaration locations, including their creation, replacement and removal.
    // Watching the whole project recursively would also traverse dependencies and outputs.
    const attach = () => {
      const observe = (folder: string, recursive: boolean, relevant: (name: string) => boolean) => {
        const watcher = watch(folder, { recursive, persistent: false }, (_, name) => {
          if (!name || relevant(name)) queue()
        })
        watches.push(watcher)
        watcher.on('error', queue)
      }
      const config = (name: string) => name === 'opencode.json' || name === 'opencode.jsonc'
      observe(root, false, name => name === '.opencode' || config(name))
      const native = join(root, '.opencode')
      if (!lstatSync(native, { throwIfNoEntry: false })?.isDirectory()) return
      observe(native, false, name => name === 'agent' || name === 'agents' || config(name))
      for (const name of ['agent', 'agents']) {
        const folder = join(native, name)
        if (lstatSync(folder, { throwIfNoEntry: false })?.isDirectory())
          observe(folder, true, () => true)
      }
    }
    let closed = false
    function queue() {
      if (closed) return
      clearTimeout(timer)
      timer = setTimeout(() => {
        clear()
        try {
          attach()
        } catch {
          // Retry a replaced directory or a temporarily exhausted watcher limit.
          timer = setTimeout(queue, 2000)
          timer.unref()
        }
        try {
          changed()
        } catch (error) {
          // Incomplete declarations are retried on the next change. Re-read a
          // racing layout revision even if no further Markdown event follows.
          if (error instanceof FileConflict) queue()
        }
      }, 150)
      timer.unref()
    }
    try { attach() } catch { queue() }
    return () => {
      closed = true
      clear()
    }
  }

  view() {
    const { files, configured, ids, enabled } = this.declared
    const runtime = this.runtime.filter(id => projectAgent(id) && enabled.get(id) !== false)
    return { files, configured, ids: [...new Set([...ids, ...runtime])].sort() }
  }
}
