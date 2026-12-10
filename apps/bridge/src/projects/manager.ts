import { canonicalPath, sameDirectory } from '@agent-office/opencode-adapter/files'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import type { OpenCodeClient } from '@agent-office/opencode-adapter'
import type { BridgeOptions } from '../http.js'
import { HttpError } from '../transport.js'
import { ProjectRegistry, parseProject, privateDirectory, serverUrl, type Project } from './registry.js'
import { openProject } from './runtime.js'
import { Subscriptions } from './subscriptions.js'

type Runtime = Awaited<ReturnType<typeof openProject>>
interface Slot {
  project: Project
  runtime?: Runtime
  opening?: Promise<Runtime>
}

export class Projects {
  private slots = new Map<string, Slot>()
  private subscriptions = new Subscriptions()
  private registry: ProjectRegistry
  private registryRoot: string
  private closed = false
  private maintenance?: NodeJS.Timeout
  // Serialize add/remove across upstream verification, discovery and atomic registry replacement.
  private mutation = Promise.resolve()

  constructor(
    private options: BridgeOptions,
    private upstream?: OpenCodeClient,
  ) {
    const url = serverUrl(options.url)
    const project = options.project && canonicalPath(options.project)
    const key = createHash('sha256')
      .update(JSON.stringify([url, options.directory ?? '']))
      .digest('hex')
    this.registryRoot =
      project ??
      privateDirectory(
        resolve(
          options.stateDir ??
            process.env.AGENT_OFFICE_STATE_DIR ??
            join(process.env.XDG_STATE_HOME || join(homedir(), '.local/state'), 'agent-office', key),
        ),
      )
    this.registry = new ProjectRegistry(this.registryRoot)
    this.slots.set('default', {
      project: {
        id: 'default',
        name: project ? basename(project) : '',
        project,
        url,
        username: options.username,
        password: options.password,
      },
    })
    for (const saved of this.registry.list()) this.slots.set(saved.id, { project: saved })
  }
  async start() {
    // Preserve the single-project startup check. A registered fleet can serve healthy
    // locations while an unavailable upstream reconnects in the background.
    if (this.slots.size === 1) await this.get('default')
    const retry = () => {
      for (const { project, runtime, opening } of this.slots.values())
        if (!runtime && !opening) void this.get(project.id).catch(() => {})
    }
    retry()
    this.maintenance = setInterval(retry, 30_000)
    this.maintenance.unref()
  }
  private open(project: Project) {
    const isDefault = project.id === 'default'
    const stateRoot = project.project ?? join(this.registryRoot, '.agent-office', 'observed', project.id)
    return openProject(
      project,
      {
        ...project,
        directory: isDefault ? this.options.directory : undefined,
        plugin: this.options.plugin,
        fetch: this.options.fetch,
      },
      stateRoot,
      this.subscriptions,
      this.options.adminPassword ?? '',
      isDefault ? this.upstream : undefined,
    )
  }
  async get(id: string): Promise<Runtime> {
    const slot = this.slots.get(id)
    if (!slot) throw new HttpError(404, '프로젝트를 찾을 수 없습니다.')
    if (this.closed) throw new HttpError(503, '브리지를 종료하는 중입니다.')
    if (slot.runtime) return slot.runtime
    slot.opening ??= this.open(slot.project)
      .then(async (runtime) => {
        if (this.closed || this.slots.get(id) !== slot) {
          await runtime.close()
          throw new HttpError(404, '프로젝트 연결이 해제되었습니다.')
        }
        slot.runtime = runtime
        return runtime
      })
      .finally(() => {
        slot.opening = undefined
      })
    return slot.opening
  }
  private view({ project, runtime }: Slot, admin: boolean) {
    const { id, name, url, username } = project
    return {
      id,
      name: runtime?.name || name,
      editable: runtime?.editable ?? false,
      ...(admin && { url, project: project.project, username, hasPassword: !!project.password }),
    }
  }
  list(admin: boolean) {
    return [...this.slots.values()].map((slot) => this.view(slot, admin))
  }
  private change<T>(fn: () => Promise<T>) {
    const task = this.mutation.then(fn)
    this.mutation = task.then(
      () => {},
      () => {},
    )
    return task
  }
  add(input: unknown) {
    return this.change(async () => {
      const project = parseProject(input)
      for (const { project: other, runtime } of this.slots.values()) {
        if (project.project && sameDirectory(other.project, project.project))
          throw new HttpError(409, '이미 등록한 프로젝트 경로입니다.')
        if (project.url !== other.url) continue
        if (
          (project.username ?? 'opencode') !== (other.username ?? 'opencode') ||
          project.password !== other.password
        )
          throw new HttpError(409, '같은 서버에는 같은 연결 인증 정보를 사용하세요.')
        if (
          (project.project && sameDirectory(runtime?.directory, project.project)) ||
          (!project.project && !other.project)
        )
          throw new HttpError(409, '이미 등록한 서버 프로젝트입니다.')
      }
      const runtime = await this.open(project)
      try {
        if (this.closed) throw new HttpError(503, '브리지를 종료하는 중입니다.')
        this.registry.add(project)
      } catch (e) {
        await runtime.close()
        throw e
      }
      const slot = { project, runtime }
      this.slots.set(project.id, slot)
      return this.view(slot, true)
    })
  }
  remove(id: string) {
    return this.change(async () => {
      if (id === 'default') throw new HttpError(409, '기본 프로젝트는 시작 설정에서 관리합니다.')
      const slot = this.slots.get(id)
      if (!slot) throw new HttpError(404, '프로젝트를 찾을 수 없습니다.')
      this.registry.remove(id)
      this.slots.delete(id)
      if (slot.runtime) await slot.runtime.close()
      else await slot.opening?.catch(() => {})
    })
  }
  async close() {
    this.closed = true
    clearInterval(this.maintenance)
    await this.mutation
    await Promise.all(
      [...this.slots.values()].map((slot) => slot.runtime?.close() ?? slot.opening?.catch(() => {})),
    )
    this.slots.clear()
  }
}
