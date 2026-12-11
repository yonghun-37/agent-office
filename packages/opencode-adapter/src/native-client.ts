import { sameDirectory } from './local-path.js'
import { setTimeout as sleep } from 'node:timers/promises'
import { frames } from './sse.js'
import { StepNormalizer, type Step, type Usage } from './steps.js'
import { object as record } from './protocol.js'
import type { PermissionTool } from './permissions.js'

type Fields = Record<string, unknown>
export interface Agent extends Fields {
  id: string
  description?: string
  mode?: string
}
export interface NativeSkill {
  id: string
  name: string
  description?: string
  path: string
}
export interface Provider extends Fields {
  id: string
  name?: string
}
export interface Model extends Fields {
  id: string
  providerID: string
  name?: string
  limit?: { context: number }
}
export interface InventoryTool extends PermissionTool {
  description: string
}
export interface McpServer {
  name: string
  status: { status: string }
}
export interface Location {
  directory: string
  project: { id: string; directory: string; canonical: string }
}
export interface Session extends Fields {
  id: string
  title?: string
  agent?: string
  parentID?: string
  fork?: { sessionID: string }
  location: { directory: string }
  projectID: string
  metadata?: Fields
  time: { created: number; updated: number }
  tokens?: Usage
}
export interface Message extends Fields {
  id: string
  type: string
  text?: string
  agent?: string
  content?: ({ type: string; text?: string; name?: string } & Fields)[]
  tokens?: Usage
  time: { created: number }
}
export type ConfigEntry =
  { type: 'directory'; path: string } | { type: 'document'; path?: string; info: Fields }
export interface Page<T> {
  data: T[]
  cursor: { next?: string; previous?: string }
}
export interface ConnectionOptions {
  url: string
  directory?: string
  username?: string
  password?: string
  plugin?: boolean
  fetch?: typeof fetch
}
const endpoints = {
  location: ['GET', '/api/location'],
  rpc: ['POST', '/api/rpc/{rpcID}/{method}'],
  agents: ['GET', '/api/agent'],
  skills: ['GET', '/api/skill'],
  config: ['GET', '/api/config'],
  providers: ['GET', '/api/provider'],
  models: ['GET', '/api/model'],
  mcp: ['GET', '/api/mcp'],
  sessions: ['GET', '/api/session'],
  active: ['GET', '/api/session/active'],
  session: ['GET', '/api/session/{sessionID}'],
  messages: ['GET', '/api/session/{sessionID}/message'],
  create: ['POST', '/api/session'],
  prompt: ['POST', '/api/session/{sessionID}/prompt'],
  switchAgent: ['POST', '/api/session/{sessionID}/agent'],
  generate: ['POST', '/api/session/{sessionID}/generate'],
  abort: ['POST', '/api/session/{sessionID}/interrupt'],
  compact: ['POST', '/api/session/{sessionID}/compact'],
  rename: ['PATCH', '/api/session/{sessionID}'],
  delete: ['DELETE', '/api/session/{sessionID}'],
  sessionLog: ['GET', '/api/experimental/session/{sessionID}/log'],
} as const
type Feature = keyof typeof endpoints
export type Capabilities = Record<Feature, boolean> & {
  version?: string
  eventPath?: string
  source: 'openapi' | 'probe'
  plugin: boolean
}
export class OpenCodeError extends Error {
  constructor(
    public readonly status: number,
    operation: string,
  ) {
    super('OpenCode ' + operation + ' (' + status + ')')
  }
}

export class OpenCodeClient {
  private readonly base: URL
  private readonly headers: Headers
  private capabilities?: Promise<Capabilities>
  private descriptions = new Map<string, string>()
  constructor(private readonly options: ConnectionOptions) {
    const base = new URL(options.url)
    if (
      !['http:', 'https:'].includes(base.protocol) ||
      base.username ||
      base.password ||
      base.search ||
      base.hash
    )
      throw new Error('Expected an HTTP(S) server URL')
    this.base = new URL(base.href.replace(/\/?$/, '/'))
    this.headers = new Headers({ Accept: 'application/json' })
    if (options.password !== undefined)
      this.headers.set(
        'Authorization',
        'Basic ' + Buffer.from((options.username ?? 'opencode') + ':' + options.password).toString('base64'),
      )
  }
  private async request(
    path: string,
    method = 'GET',
    query: Record<string, string | undefined> = {},
    body?: unknown,
    signal?: AbortSignal,
    stream = false,
  ) {
    const url = new URL(path.slice(1), this.base)
    for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, v)
    const headers = new Headers(this.headers)
    if (body !== undefined) headers.set('Content-Type', 'application/json')
    if (stream) headers.set('Accept', 'text/event-stream')
    const response = await (this.options.fetch ?? fetch)(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ?? AbortSignal.timeout(15000),
      redirect: 'error',
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new OpenCodeError(response.status, method)
    }
    return response
  }
  private async json<T>(
    path: string,
    method = 'GET',
    query: Record<string, string | undefined> = {},
    body?: unknown,
  ): Promise<T> {
    const response = await this.request(path, method, query, body)
    if (response.status === 204) return undefined as T
    if (!response.headers.get('content-type')?.includes('json')) {
      await response.body?.cancel()
      throw new OpenCodeError(415, method)
    }
    return response.json() as Promise<T>
  }
  private loc() {
    return { 'location[directory]': this.options.directory }
  }
  private async discover(): Promise<Capabilities> {
    let paths: Fields | undefined
    for (const path of ['/openapi.json', '/doc']) {
      try {
        const doc = await this.json<Fields>(path)
        if (typeof doc.openapi === 'string' && doc.paths) {
          paths = record(doc.paths)
          break
        }
      } catch (e) {
        if (!(e instanceof OpenCodeError && [404, 405, 415, 401, 403].includes(e.status))) throw e
      }
    }
    const results = {} as Record<Feature, boolean>
    let eventPath: string | undefined
    if (paths) {
      for (const [feature, [method, path]] of Object.entries(endpoints))
        results[feature as Feature] = !!record(paths[path])[method.toLowerCase()]
      if (record(paths['/api/event']).get) eventPath = '/api/event'
      // Some mounts expose v2 records under /event. A v1 properties/part stream
      // has a different wire format, so verify the handshake before advertising it.
      else if (record(paths['/event']).get) eventPath = await this.probeEvent(['/event'])
    } else {
      // Without a published schema only advertise operations verified by a safe read.
      await Promise.all(
        Object.entries(endpoints).map(async ([feature, [method, path]]) => {
          let available = false
          if (method === 'GET' && !path.includes('{')) {
            try {
              const result = await this.json<unknown>(
                path,
                method,
                feature === 'sessions' ? { limit: '1' } : this.loc(),
              )
              available =
                feature === 'config'
                  ? Array.isArray(result)
                  : feature === 'location'
                    ? typeof record(result).directory === 'string'
                    : feature === 'active'
                      ? typeof record(result).data === 'object' && record(result).data !== null
                      : Array.isArray(record(result).data)
            } catch (e) {
              if (!(e instanceof OpenCodeError && [404, 405, 415].includes(e.status))) throw e
            }
          }
          results[feature as Feature] = available
        }),
      )
      eventPath = await this.probeEvent(['/api/event', '/event'])
    }
    let version: string | undefined
    try {
      version = (await this.json<{ version?: string }>('/api/info')).version
    } catch (e) {
      if (!(e instanceof OpenCodeError && [404, 405, 415].includes(e.status))) throw e
    }
    let plugin = false
    if (this.options.plugin) {
      try {
        plugin = Array.isArray((await this.readInventory('agent-office-observer')).tools)
      } catch (e) {
        if (!(e instanceof OpenCodeError && [400, 404, 405, 415, 503].includes(e.status))) throw e
      }
    }
    return { ...results, eventPath, version, source: paths ? 'openapi' : 'probe', plugin }
  }
  private async probeEvent(paths: string[]) {
    for (const path of paths) {
      try {
        const response = await this.request(path, 'GET', {}, undefined, AbortSignal.timeout(4000), true)
        for await (const frame of frames(response)) {
          const value = record(frame)
          if (value.type === 'server.connected' && typeof value.id === 'string' && 'data' in value)
            return path
          break
        }
      } catch (e) {
        if (e instanceof OpenCodeError && ![404, 405, 415].includes(e.status)) throw e
      }
    }
    return undefined
  }
  detect(refresh = false) {
    if (refresh) this.capabilities = undefined
    this.capabilities ??= this.discover().catch((error) => {
      this.capabilities = undefined
      throw error
    })
    return this.capabilities
  }
  private async operation<T>(
    feature: Feature,
    id?: string,
    query: Record<string, string | undefined> = {},
    body?: unknown,
  ) {
    if (!(await this.detect())[feature]) throw new OpenCodeError(501, feature)
    const [method, path] = endpoints[feature]
    if (id !== undefined && (!id || /[\/\\?#\x00-\x1f]/.test(id) || id === '.' || id === '..'))
      throw new OpenCodeError(400, feature)
    return this.json<T>(path.replace('{sessionID}', encodeURIComponent(id ?? '')), method, query, body)
  }
  private async list<T>(feature: Feature): Promise<T[]> {
    const envelope = await this.operation<{ data: T[] }>(feature, undefined, this.loc())
    if (!Array.isArray(envelope.data)) throw new OpenCodeError(502, feature)
    return envelope.data
  }
  location() {
    return this.operation<Location>('location', undefined, this.loc())
  }
  agents() {
    return this.list<Agent>('agents')
  }
  skills() {
    return this.list<NativeSkill>('skills')
  }
  providers() {
    return this.list<Provider>('providers')
  }
  models() {
    return this.list<Model>('models')
  }
  mcp() {
    return this.list<McpServer>('mcp')
  }
  connectMcp(id: string) {
    return this.json<void>('/api/experimental/mcp/' + encodeURIComponent(id) + '/connect', 'POST', this.loc())
  }
  config() {
    return this.operation<ConfigEntry[]>('config', undefined, this.loc())
  }
  sessions(query: { cursor?: string; parentID?: string | null; directory?: string; limit?: string } = {}) {
    return this.operation<Page<Session>>('sessions', undefined, {
      directory: this.options.directory,
      ...query,
      parentID: query.parentID === null ? 'null' : query.parentID,
    })
  }
  async activeSessionIDs() {
    if (!(await this.detect()).active) return undefined
    const { data } = await this.operation<{ data: Record<string, unknown> }>('active')
    return new Set(Object.keys(data))
  }
  async session(id: string) {
    return (await this.operation<{ data: Session }>('session', id)).data
  }
  messages(id: string, query: { cursor?: string } = {}) {
    return this.operation<Page<Message>>('messages', id, query)
  }
  async create(input: { title?: string; agent?: string; metadata?: Fields } = {}) {
    const location = this.options.directory ? { directory: this.options.directory } : undefined
    return (await this.operation<{ data: Session }>('create', undefined, {}, { ...input, location })).data
  }
  async prompt(id: string, text: string, partId?: string, leaderRouting?: boolean) {
    const metadata = partId ? { 'agent-office-part': partId }
      : leaderRouting ? { 'agent-office-leader-routing': true } : undefined
    return (await this.operation<{ data: { id: string; sessionID: string } }>('prompt', id, {}, { text, metadata })).data
  }
  switchAgent(id: string, agent: string) {
    return this.operation<void>('switchAgent', id, {}, { agent })
  }
  async generateText(id: string, prompt: string) {
    const result = await this.operation<{ data: { text: string } }>('generate', id, {}, { prompt })
    return result.data.text
  }
  abort(id: string) {
    return this.operation<{ interrupted: boolean }>('abort', id, {}, {})
  }
  async compact(id: string) {
    return (await this.operation<{ data: { id: string; sessionID: string } }>('compact', id, {}, {})).data
  }
  rename(id: string, title: string) {
    return this.operation<void>('rename', id, {}, { title })
  }
  async updateMetadata(id: string, fields: Fields) {
    const current = await this.session(id)
    await this.operation<void>('rename', id, {}, { metadata: { ...current.metadata, ...fields } })
  }
  delete(id: string) {
    return this.operation<void>('delete', id)
  }
  async inventory() {
    // Inventory is a read-only, location-scoped RPC. Event hook processing stays opt-in.
    if (!this.options.plugin) {
      const caps = await this.detect()
      if (caps.source === 'openapi' && !caps.rpc) throw new OpenCodeError(501, 'plugin')
    }
    try {
      return await this.readInventory('agent-office-observer')
    } catch (error) {
      if (!(error instanceof OpenCodeError && [400, 404].includes(error.status))) throw error
      return this.readInventory('agent-office-inventory')
    }
  }
  private async readInventory(id: 'agent-office-observer' | 'agent-office-inventory') {
    const result = await this.json<{
      output: { tools: InventoryTool[] }
    }>('/api/rpc/' + id + '/list', 'POST', this.loc(), { input: {} })
    const tools = result.output.tools.map(({ server, tool, description, annotations }) => {
      const hints: NonNullable<PermissionTool['annotations']> = {}
      if (typeof annotations?.readOnlyHint === 'boolean') hints.readOnlyHint = annotations.readOnlyHint
      if (typeof annotations?.destructiveHint === 'boolean')
        hints.destructiveHint = annotations.destructiveHint
      return {
        server,
        tool,
        description,
        ...(server && Object.keys(hints).length ? { annotations: hints } : {}),
      }
    })
    this.descriptions = new Map(tools.map((t) => [JSON.stringify([t.server, t.tool]), t.description]))
    return { tools }
  }
  /** Finite durable log used to restore completed sessions without a second live subscription. */
  async *sessionEvents(id: string, signal: AbortSignal) {
    if (!id || /[/\\?#\x00-\x1f]/.test(id) || id === '.' || id === '..') throw new OpenCodeError(400, 'sessionLog')
    const log = await this.request('/api/experimental/session/' + encodeURIComponent(id) + '/log', 'GET',
      { follow: 'false' }, undefined, signal, true)
    yield* frames(log, signal)
  }
  async *steps(
    signal: AbortSignal,
    onReady?: () => void,
    projectClient?: (directory: string) => OpenCodeClient | undefined,
    onRuntimeChanged?: (directory: string | undefined, event: string) => void,
  ): AsyncGenerator<Step> {
    const caps = await this.detect()
    if (!caps.eventPath) throw new OpenCodeError(501, 'events')
    const contexts = new WeakMap<OpenCodeClient, { normalizer: StepNormalizer; connection: number }>()
    const directories = new Map<string, string>()
    const positions = new Map<string, number>()
    const updated = new Map<string, number>()
    let connection = 0
    let reconnect = false
    let delay = 200
    const scope = (directory: string) => projectClient ? projectClient(directory) : this
    const context = async (client: OpenCodeClient, refresh = false) => {
      let value = contexts.get(client)
      if (!value || value.connection !== connection || refresh) {
        const servers = caps.mcp ? (await client.mcp()).map((s) => s.name) : []
        if (!value) {
          value = { normalizer: new StepNormalizer(servers, !!client.options.plugin), connection }
          contexts.set(client, value)
        } else {
          value.normalizer.setServers(servers)
          value.connection = connection
        }
        if (client.options.plugin && (reconnect || refresh))
          await client.inventory().catch(() => client.descriptions.clear())
      }
      return value.normalizer
    }
    const accept = async (input: unknown, logSession?: Session): Promise<Step[]> => {
      const event = record(input)
      const data = record(event.data)
      if (typeof data.sessionID !== 'string') return []
      const id = data.sessionID
      const directory =
        record(event.location).directory ??
        record(data.location).directory ??
        logSession?.location.directory ??
        directories.get(id)
      if (typeof directory !== 'string' || (this.options.directory && !sameDirectory(directory, this.options.directory)))
        return []
      const client = scope(directory)
      if (!client) return []
      const normalizer = await context(client)
      directories.set(id, directory)
      const seq = record(event.durable).seq
      if (typeof seq === 'number') {
        if (seq <= (positions.get(id) ?? -1)) return []
        positions.set(id, seq)
      }
      const normalized = normalizer.normalize({ ...event, location: { directory } })
      for (const step of normalized) {
        if (!step.tool) continue
        const description = client.descriptions.get(JSON.stringify([step.server ?? null, step.tool]))
        if (description) step.description = description
      }
      return normalized
    }
    while (!signal.aborted) {
      try {
        // Open live first. fetch/HTTP backpressure holds concurrent frames during finite log replay.
        const live = await this.request(caps.eventPath, 'GET', {}, undefined, signal, true)
        try {
          connection++
          if (caps.sessions) {
            const active = await this.activeSessionIDs()
            const recover: Session[] = []
            let cursor: string | undefined
            do {
              const page: Page<Session> = await this.sessions({ cursor })
              for (const session of page.data) {
                if (this.options.directory && !sameDirectory(session.location.directory, this.options.directory)) continue
                const client = scope(session.location.directory)
                if (!client) continue
                const normalizer = await context(client)
                const changed = updated.get(session.id) !== session.time.updated
                const needsHistory =
                  active?.has(session.id) || (reconnect && (changed || positions.has(session.id)))
                directories.set(session.id, session.location.directory)
                normalizer.seedSession(session.id, session.agent, session.parentID, session.metadata)
                updated.set(session.id, session.time.updated)
                if (needsHistory) recover.push(session)
              }
              cursor = page.cursor.next
            } while (cursor && !signal.aborted)
            for (const session of recover.sort((a, b) => a.time.created - b.time.created)) {
              if (!caps.sessionLog) {
                if (reconnect)
                  yield {
                    kind: 'session.status',
                    id: 'gap/' + connection + '/' + session.id,
                    sessionID: session.id,
                    directory: session.location.directory,
                    created: session.time.updated,
                    agent: session.agent,
                    status: 'gap',
                    timelineKind: 'gap',
                  }
                continue
              }
              const seq = positions.get(session.id)
              let log: Response
              try {
                log = await this.request(
                  '/api/experimental/session/' + encodeURIComponent(session.id) + '/log',
                  'GET',
                  { after: seq?.toString(), follow: 'false' },
                  undefined,
                  signal,
                  true,
                )
              } catch (error) {
                if (error instanceof OpenCodeError && error.status === 404) continue
                throw error
              }
              for await (const frame of frames(log, signal)) yield* await accept(frame, session)
            }
          }
          onReady?.()
          for await (const frame of frames(live, signal)) {
            delay = 200
            const event = record(frame)
            const directory = record(event.location).directory
            if (event.type === 'server.connected' || event.type === 'global.disposed')
              onRuntimeChanged?.(this.options.directory, event.type)
            if (event.type === 'location.shutdown' || event.type === 'server.instance.disposed') {
              const disposed = directory ?? record(event.data).directory
              if (typeof disposed !== 'string' || !this.options.directory || sameDirectory(disposed, this.options.directory))
                onRuntimeChanged?.(typeof disposed === 'string' ? disposed : this.options.directory, event.type)
            }
            if (event.type === 'config.updated' && typeof directory !== 'string')
              onRuntimeChanged?.(this.options.directory, event.type)
            if (
              ['config.updated', 'mcp.tools.changed'].includes(String(event.type)) &&
              (!this.options.directory || sameDirectory(directory, this.options.directory))
            ) {
              const client = typeof directory === 'string' ? scope(directory) : projectClient ? undefined : this
              if (client && typeof directory === 'string') onRuntimeChanged?.(directory, String(event.type))
              if (client && caps.mcp) await context(client, true)
            }
            yield* await accept(frame)
          }
        } finally {
          await live.body?.cancel().catch(() => {})
        }
      } catch (e) {
        if (signal.aborted) return
        if (e instanceof OpenCodeError && [401, 403, 404].includes(e.status)) throw e
      }
      reconnect = true
      await sleep(delay, undefined, { signal }).catch(() => {})
      delay = Math.min(delay * 2, 5000)
    }
  }
}
