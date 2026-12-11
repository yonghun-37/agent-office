import { posix } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { OpenCodeClient, OpenCodeError, type InventoryTool } from '@agent-office/opencode-adapter'
import { parseConfig, ProjectFiles, locationPaths, isWithin } from '@agent-office/opencode-adapter/files'
import { agentSettings, select, settingsConfig } from './config-view.js'
import { nativeConfig } from './native-catalog.js'
import { configSource } from './project-routes.js'
import { body, HttpError, isObject, json } from './transport.js'

type Fields = Record<string, unknown>
const record = (x: unknown): Fields => (isObject(x) ? x : {})
function modelSelection(value: unknown) {
  const m = record(value)
  return typeof m.providerID === 'string' && typeof m.id === 'string'
    ? { providerID: m.providerID, model: m.id, ...(typeof m.variant === 'string' && { variant: m.variant }) }
    : value
}
export async function toolRegistry(client: OpenCodeClient) {
  try {
    return await client.inventory()
  } catch (e) {
    if (e instanceof OpenCodeError && [400, 401, 403, 404, 405, 415, 501, 503].includes(e.status)) return null
    throw e
  }
}

function mergeTools(live: InventoryTool[], observed: InventoryTool[]) {
  const tools = new Map<string, InventoryTool & { source: 'live' | 'history' }>()
  for (const source of ['live', 'history'] as const) {
    for (const { server, tool, description, annotations } of source === 'live' ? live : observed) {
      const key = JSON.stringify([server, tool])
      if (!tools.has(key)) tools.set(key, {
        server, tool, description, source, ...(annotations && { annotations }),
      })
    }
  }
  return [...tools.values()]
}

export async function runtime(
  client: OpenCodeClient,
  observed: InventoryTool[],
  directory: string,
  localRoot?: string,
) {
  const optional = async <T>(read: Promise<T[]>) => {
    try {
      return await read
    } catch (e) {
      if (e instanceof OpenCodeError && e.status === 501) return []
      throw e
    }
  }
  const [mcp, models, agents, registry, config] = await Promise.all([
    optional(client.mcp()),
    optional(client.models()),
    optional(client.agents()),
    toolRegistry(client),
    nativeConfig(client, directory, localRoot).then(sources => sources.config).catch((error) => {
      // A restricted config endpoint can coexist with an accessible tool registry.
      if (error instanceof OpenCodeError && [401, 403].includes(error.status)) return {} as Fields
      throw error
    }),
  ])
  const servers = new Map(Object.entries(record(record(config.mcp).servers)).map(([id, server]) =>
    [id, record(server).disabled === true ? 'disabled' : 'unknown'],
  ))
  for (const server of mcp) servers.set(server.name, server.status.status)
  const tools = mergeTools(registry?.tools ?? [], observed)
  for (const { server } of tools) {
    if (server && !servers.has(server)) servers.set(server, 'unknown')
  }
  return {
    mcp: [...servers].map(([name, status]) => ({ name, status })),
    models: models.map(({ id, name, providerID }) => ({ id, name, providerID })),
    agents: agents.map((a) => ({
      ...agentSettings(a),
      id: a.id,
      hidden: a.hidden === true,
      model: modelSelection(a.model),
    })),
    registry: !!registry,
    tools,
  }
}

export async function remoteView(url: URL, client: OpenCodeClient, res: ServerResponse, directory: string) {
  // Remote paths use the server's conventions even when the bridge runs on another OS.
  const path = locationPaths(directory)
  const inProject = (file: string) => path.isAbsolute(file) && isWithin(directory, file, path)
  if (url.pathname === '/api/native/configs') return json(res, 200, { files: [] })
  if (url.pathname === '/api/native/config') {
    const entries = await client.config()
    const config: Fields = Object.create(null)
    for (const entry of entries) {
      if (entry.type === 'document' && (!entry.path || inProject(entry.path)))
        Object.assign(config, entry.info)
    }
    return json(res, 200, { path: null, config: settingsConfig(config) })
  }
  const agents = await client.agents()
  const id = decodeURIComponent(url.pathname.slice('/api/native/agents/'.length))
  const agent = agents.find((a) => a.id === id)
  if (!url.pathname.startsWith('/api/native/agents/') || !agent) throw new HttpError(404, 'Unknown agent')
  const metadata = agentSettings({ ...agent, model: modelSelection(agent.model) })
  // A remote system prompt may already contain an expanded native file or environment reference.
  return json(res, 200, { path: null, text: null, metadata, prompt: '' })
}

export async function testProvider(req: IncomingMessage, res: ServerResponse, files: ProjectFiles) {
  const input = await body(req)
  if (typeof input.baseURL !== 'string' || !URL.canParse(input.baseURL))
    throw new HttpError(422, 'baseURL · 올바른 HTTP 주소를 입력하세요.')
  const endpoint = new URL(input.baseURL)
  if (
    !['http:', 'https:'].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  )
    throw new HttpError(422, 'baseURL · 인증값과 쿼리가 없는 HTTP 주소를 입력하세요.')
  const source = configSource(files, input.file)
  const cfg = parseConfig(files.read(source).text ?? '{}')
  const stored = record(record(record(cfg.providers)[String(input.id)]).settings)
  let key = input.apiKey
  if (input.env !== undefined && input.env !== '') {
    if (typeof input.env !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(input.env))
      throw new HttpError(422, 'env · 환경 변수 이름을 확인하세요.')
    key = '{env:' + input.env + '}'
  }
  if (!key && stored.baseURL === input.baseURL) key = stored.apiKey
  if (typeof key === 'string') {
    const env = /^\{env:([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(key)
    if (env) {
      if (key !== stored.apiKey || stored.baseURL !== input.baseURL)
        throw new HttpError(422, 'env · 이 주소와 환경 참조를 먼저 프로젝트에 저장하세요.')
      if (/^(?:AGENT_OFFICE_ADMIN_PASSWORD|AGENT_OFFICE_OPENCODE_PASSWORD|OPENCODE_PASSWORD)$/i.test(env[1]))
        throw new HttpError(422, '이 서비스 환경 변수는 사용할 수 없습니다.')
      key = process.env[env[1]]
      if (!key) throw new HttpError(422, 'env · 브리지 환경에 해당 키가 설정되어 있지 않습니다.')
    } else if (key.startsWith('{file:')) {
      if (key !== stored.apiKey || stored.baseURL !== input.baseURL)
        throw new HttpError(422, 'apiKey · 새 주소에서 사용할 키를 입력하세요.')
      const path = posix.normalize(posix.join(posix.dirname(source), key.slice(6, -1).replaceAll('\\', '/')))
      if (!/^\.agent-office\/secrets\/[a-f0-9-]{36}$/.test(path))
        throw new HttpError(422, 'apiKey · 연결 확인에 사용할 키를 입력하세요.')
      key = files.read(path).text?.trim()
      if (!key) throw new HttpError(422, 'apiKey · 저장한 키 파일을 확인하세요.')
    }
  }
  endpoint.pathname = endpoint.pathname.replace(/\/?$/, '/') + 'models'
  try {
    const response = await fetch(endpoint, {
      headers: typeof key === 'string' && key ? { Authorization: 'Bearer ' + key } : {},
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new HttpError(422, '연결 확인 실패 (HTTP ' + response.status + ')')
    }
    const data = record(await response.json()).data
    if (!Array.isArray(data)) throw new HttpError(422, '모델 목록 형식을 확인하세요.')
    return json(res, 200, {
      models: [
        ...new Set(
          data
            .map((x) => record(x).id)
            .filter(
              (id) => typeof id === 'string' && id && !(typeof key === 'string' && key && id.includes(key)),
            ),
        ),
      ],
    })
  } catch (e) {
    if (e instanceof HttpError) throw e
    throw new HttpError(422, '공급자 주소와 API 키를 확인하세요.')
  }
}

export async function testMcp(
  req: IncomingMessage,
  res: ServerResponse,
  client: OpenCodeClient,
  files: ProjectFiles,
  observed: InventoryTool[],
  onLiveTools: (tools: InventoryTool[]) => void,
) {
  const { id, file } = await body(req)
  if (typeof id !== 'string' || !/^[\w.-]+$/.test(id)) throw new HttpError(422, 'MCP 서버 ID를 확인하세요.')
  const config = parseConfig(files.read(configSource(files, file)).text ?? '{}')
  const server = record(record(record(config.mcp).servers)[id])
  if (!server.type || server.disabled) throw new HttpError(422, '먼저 서버를 저장하고 활성화하세요.')
  // Native config watches are debounced. Wait for registration before requesting a connection.
  for (let n = 0; n < 20; n++) {
    if ((await client.mcp()).some((s) => s.name === id)) break
    await delay(150)
  }
  await client.connectMcp(id)
  const state = await runtime(client, observed, files.root, files.root)
  if (state.mcp.find((s) => s.name === id)?.status !== 'connected')
    throw new HttpError(422, 'MCP 서버에 연결할 수 없습니다. 명령 또는 URL을 확인하세요.')
  // MCP connect settles before opencode's tool registry finishes its next rebuild.
  for (let n = 0; state.registry && !state.tools.some(t => t.server === id && t.source === 'live') && n < 12; n++) {
    await delay(150)
    const registry = await toolRegistry(client)
    state.registry = !!registry
    state.tools = mergeTools(registry?.tools ?? [], observed)
  }
  if (state.registry) onLiveTools(state.tools.filter(tool => tool.source === 'live'))
  return json(res, 200, state)
}
