import { OpenCodeError, type OpenCodeClient } from '@agent-office/opencode-adapter'
import {
  classifyConfigPath,
  discoverConfig,
  mergeConfigDocuments,
  serverConfigDocuments,
  type ConfigOrigin,
} from '@agent-office/opencode-adapter/discovery'
import { isObject } from './transport.js'

const record = (value: unknown): Record<string, unknown> => (isObject(value) ? value : {})
const label = (value: unknown) => (typeof value === 'string' ? value : undefined)

async function available<T>(read: Promise<T>) {
  try {
    return await read
  } catch (error) {
    if (error instanceof OpenCodeError && (error.status === 401 || error.status === 403)) throw error
    if (
      error instanceof OpenCodeError ||
      error instanceof TypeError ||
      (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name))
    )
      return undefined
    throw error
  }
}

type NativeConfig = ReturnType<typeof mergeConfigDocuments> & { readFrom: 'server' | 'files' | 'registry' }

export async function nativeConfig(client: OpenCodeClient, directory: string, localRoot?: string): Promise<NativeConfig> {
  const entries = await available(client.config())
  const documents =
    entries !== undefined
      ? serverConfigDocuments(entries, directory, { remote: !localRoot })
      : localRoot
        ? discoverConfig(localRoot).documents
        : []
  const readFrom = entries !== undefined ? 'server' : localRoot ? 'files' : 'registry'
  return { ...mergeConfigDocuments(documents), readFrom }
}

export async function nativeCatalog(client: OpenCodeClient, directory: string, localRoot?: string) {
  const [{ config, origins, readFrom }, providers, models, mcp] = await Promise.all([
    nativeConfig(client, directory, localRoot),
    available(client.providers()),
    available(client.models()),
    available(client.mcp()),
  ])
  if (readFrom === 'registry' && !providers && !models && !mcp) throw new OpenCodeError(503, 'settings')
  const runtime = classifyConfigPath(undefined, directory, { remote: !localRoot })
  const configured = record(config.providers)
  const servers = record(record(config.mcp).servers)
  const liveProviders = new Map(providers?.map((p) => [p.id, p]))
  const liveMcp = new Map(mcp?.map((m) => [m.name, m.status.status]))
  const providerIds = new Set([
    ...Object.keys(configured),
    ...liveProviders.keys(),
    ...(models ?? []).map((m) => m.providerID),
  ])
  function selection(value: unknown, from?: ConfigOrigin) {
    const item = record(value)
    const id =
      typeof value === 'string'
        ? value
        : typeof item.providerID === 'string' && typeof item.model === 'string'
          ? item.providerID + '/' + item.model + (item.variant ? '#' + item.variant : '')
          : undefined
    if (id) return { id, origin: from ?? runtime }
  }
  return {
    readFrom,
    defaultModel: selection(config.model, origins.model),
    smallModel: selection(record(record(config.agents).title).model, origins.smallModel),
    providers: [...providerIds].map((id) => {
      const provider = record(configured[id])
      const declared = record(provider.models)
      const live = new Map((models ?? []).filter((m) => m.providerID === id).map((m) => [m.id, m]))
      return {
        id,
        name: liveProviders.get(id)?.name ?? label(provider.name) ?? id,
        origin: origins.providers[id] ?? runtime,
        models: [...new Set([...Object.keys(declared), ...live.keys()])].map((key) => ({
          id: key,
          name: live.get(key)?.name ?? label(record(declared[key]).name) ?? key,
          disabled: record(declared[key]).disabled === true,
          origin: origins.models[id]?.[key] ?? runtime,
        })),
      }
    }),
    mcp: [...new Set([...Object.keys(servers), ...liveMcp.keys()])].map((id) => ({
      id,
      type: label(record(servers[id]).type),
      status: liveMcp.get(id) ?? (record(servers[id]).disabled ? 'disabled' : undefined),
      origin: origins.mcp[id] ?? runtime,
    })),
  }
}
