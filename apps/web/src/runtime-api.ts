import { request, ApiError } from './api'
import { FieldError } from './runtime-forms'
import type { Edit, Runtime, Config, CapabilityChange } from './runtime-forms'

export interface Source {
  config: Config
  path: string
  etag: string
}
export interface RuntimeApi {
  request<T>(
    path: string,
    method?: string,
    data?: unknown,
    etag?: string,
  ): Promise<{ data: T; etag: string }>
  save(
    edits: Edit[],
    secret?: { provider: string; value: string },
    confirmationToken?: string,
  ): Promise<void>
  setCapabilities(changes: CapabilityChange[]): Promise<void>
  refresh(): Promise<Runtime>
}
export function runtimeRequest(password: () => string): RuntimeApi['request'] {
  return async <T>(path: string, method = 'GET', data?: unknown, etag?: string) => {
    try {
      const res = await request(path, method, data, password(), etag)
      return {
        data: res.status === 204 ? (undefined as T) : ((await res.json()) as T),
        etag: res.headers.get('ETag') ?? '',
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 422) throw new FieldError(e.field ?? '', e.message)
      throw e
    }
  }
}
