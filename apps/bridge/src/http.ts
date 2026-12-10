import { createServer } from 'node:http'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { OpenCodeClient, OpenCodeError, type ConnectionOptions } from '@agent-office/opencode-adapter'
import { FileConflict, ProjectFiles, parseConfig } from '@agent-office/opencode-adapter/files'
import { createDefaultOffice, assertOffice, migrateOffice, type Office } from '@agent-office/world'
import { Feed } from './feed.js'
import { confirmPermissions, ifMatch, projectRoute } from './project-routes.js'
import { PermissionConfirmations } from './permission-confirmation.js'
import { runtime, remoteView, testProvider, testMcp } from './settings-routes.js'
import { updateJsonText } from './native-edits.js'
import { conversationRoute } from './conversation-routes.js'
import { HttpError, authenticated, body, json, serveStatic } from './transport.js'

export interface BridgeOptions extends ConnectionOptions {
  project?: string
  staticDir?: string
  adminPassword?: string
}
const officePath = '.agent-office/office.json'
function officeDocument(files?: ProjectFiles): { office: Office; etag: string } {
  const stored = files?.read(officePath)
  if (stored?.text == null) return { office: createDefaultOffice(), etag: '"missing"' }
  const value: unknown = parseConfig(stored.text)
  return { office: migrateOffice(value), etag: stored.etag }
}
export async function openBridge(options: BridgeOptions, upstream?: OpenCodeClient) {
  const password = options.adminPassword ?? ''
  const passwordConfigured = !!password.trim()
  const directory = options.directory ?? (options.project && resolve(options.project))
  const initial = upstream ?? new OpenCodeClient({ ...options, directory })
  const location = await initial.location()
  if (!location?.directory || !location.project?.id || (directory && directory !== location.directory)) {
    throw new Error('Upstream project location mismatch')
  }
  const localHost = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(options.url).hostname)
  const files = options.project ? new ProjectFiles(resolve(options.project)) : undefined
  // An explicit local workspace can own the Office layout/privacy for a
  // remote location. Only the upstream's verified local project owns native files.
  const nativeFiles = localHost && files?.root === location.directory ? files : undefined
  const confirmations = new PermissionConfirmations()
  const client =
    !directory && !upstream ? new OpenCodeClient({ ...options, directory: location.directory }) : initial
  const capabilities = await client.detect()
  let state = officeDocument(files)
  const feed = new Feed(state.office)
  const abort = new AbortController()
  const refresh = () => {
    if (!files) return
    const doc = files.read(officePath)
    if (doc.etag !== state.etag) {
      state = officeDocument(files)
      feed.update(state.office)
    }
  }
  const observe = (async () => {
    while (!abort.signal.aborted && capabilities.eventPath) {
      try {
        for await (const step of client.steps(abort.signal)) {
          if (step.directory !== location.directory) continue
          refresh()
          feed.apply(step)
        }
      } catch {
        /* Reopen after transient upstream or project read failures. */
      }
      if (!abort.signal.aborted) await sleep(1000, undefined, { signal: abort.signal }).catch(() => {})
    }
  })()
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const method = req.method
      if (!url.pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'Unsupported method')
        const path = decodeURIComponent(url.pathname)
        if (path.startsWith('/assets/'))
          return serveStatic(
            res,
            fileURLToPath(new URL('../../../assets/runtime/', import.meta.url)),
            path.slice(7),
            method === 'HEAD',
          )
        const shell = /^\/settings(?:\/[a-z-]+)?\/?$/.test(path)
        return serveStatic(
          res,
          options.staticDir ?? fileURLToPath(new URL('../../web/dist/', import.meta.url)),
          shell ? '/' : path,
          method === 'HEAD',
        )
      }
      const admin = passwordConfigured && authenticated(req, password)
      const requireAdmin = () => {
        if (!admin) throw new HttpError(401, 'Administrator password required')
      }
      if (method !== 'GET' && req.headers.origin) {
        if (new URL(req.headers.origin).host !== req.headers.host)
          throw new HttpError(403, 'Cross-origin request denied')
      }
      refresh()
      if (url.pathname === '/api/settings/access' && method === 'GET')
        return json(res, 200, {
          local: !!nativeFiles,
          passwordConfigured,
          authenticated: admin,
          writable: !!nativeFiles && admin,
        })
      if (url.pathname === '/api/settings/runtime' && method === 'GET')
        return json(res, 200, await runtime(client, feed.tools()))
      if (url.pathname === '/api/office/defaults' && method === 'GET')
        return json(res, 200, createDefaultOffice())
      if (url.pathname === '/api/snapshot' && method === 'GET')
        return json(res, 200, {
          ...feed.snapshot(),
          capabilities,
          project: basename(location.directory),
          local: !!nativeFiles,
        })
      if (url.pathname === '/api/stream' && method === 'GET') {
        const cursor = req.headers['last-event-id'] ?? url.searchParams.get('since') ?? undefined
        return feed.attach(res, Array.isArray(cursor) ? undefined : cursor)
      }
      if (url.pathname === '/api/login' && method === 'POST') {
        requireAdmin()
        return json(res, 200, { authenticated: true })
      }
      if (url.pathname === '/api/office') {
        if (method === 'GET') return json(res, 200, state.office, state.etag)
        requireAdmin()
        if (method !== 'PUT') throw new HttpError(405, 'Unsupported method')
        if (!nativeFiles) throw new HttpError(403, 'A matching local project is required')
        const expected = ifMatch(req),
          value: unknown = await body(req)
        try {
          assertOffice(value)
        } catch (error) {
          throw new HttpError(422, error instanceof Error ? error.message : 'Invalid office document')
        }
        const old = nativeFiles.read(officePath)
        if (old.etag !== expected) throw new FileConflict(old.etag)
        const text =
          old.text === null
            ? JSON.stringify(value, null, 2) + '\n'
            : updateJsonText(old.text, parseConfig(old.text), value)
        const saved = nativeFiles.write(officePath, expected, text)
        state = { office: value, etag: saved.etag }
        feed.update(value)
        return json(res, 200, value, saved.etag)
      }
      if (url.pathname.startsWith('/api/native/')) {
        if (method !== 'GET') requireAdmin()
        if (!nativeFiles) {
          if (method !== 'GET') throw new HttpError(403, 'Native writes require the local upstream project')
          return await remoteView(url, client, res, location.directory)
        }
        if (method === 'POST' && url.pathname === '/api/native/provider-test')
          return await testProvider(req, res, nativeFiles)
        if (method === 'POST' && url.pathname === '/api/native/mcp-test')
          return await testMcp(req, res, client, nativeFiles, feed.tools())
        if (method === 'POST' && url.pathname === '/api/native/permission-confirm')
          return await confirmPermissions(req, res, nativeFiles, password, confirmations)
        return await projectRoute(req, res, url, nativeFiles, admin, confirmations, async () =>
          capabilities.plugin ? (await client.inventory()).tools : [],
        )
      }
      if (url.pathname === '/api/conversations' || url.pathname.startsWith('/api/conversations/')) {
        return await conversationRoute(req, res, url, client, location, admin, () => {
          refresh()
          return state.office.display.shareText
        })
      }
      throw new HttpError(404, 'Not found')
    } catch (e) {
      if (res.headersSent) {
        res.destroy()
        return
      }
      if (e instanceof FileConflict) return json(res, 412, { error: 'File revision conflict' }, e.etag)
      if (e instanceof OpenCodeError)
        return json(res, [400, 404, 409, 429, 501].includes(e.status) ? e.status : 502, {
          error: 'Upstream operation failed',
        })
      if (e instanceof HttpError) return json(res, e.status, { error: e.message })
      json(res, 500, { error: 'Unable to process request' })
    }
  })
  const stop = () => {
    abort.abort()
    feed.close()
  }
  server.once('close', stop)
  return {
    server,
    async close() {
      stop()
      if (server.listening)
        await new Promise<void>((done, fail) => server.close((err) => (err ? fail(err) : done())))
      await observe
    },
  }
}
