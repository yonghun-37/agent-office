import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { OpenCodeError, type OpenCodeClient, type ConnectionOptions } from '@agent-office/opencode-adapter'
import { FileConflict } from '@agent-office/opencode-adapter/files'
import { HttpError, authenticated, body, json, serveStatic } from './transport.js'
import { Projects } from './projects/manager.js'

export interface BridgeOptions extends ConnectionOptions {
  installDefaultTeam?: boolean
  project?: string
  staticDir?: string
  adminPassword?: string
  stateDir?: string
}

export async function openBridge(options: BridgeOptions, upstream?: OpenCodeClient) {
  const password = options.adminPassword ?? ''
  const projects = new Projects(options, upstream)
  try {
    await projects.start()
  } catch (error) {
    await projects.close()
    throw error
  }
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const method = req.method
      if (!url.pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'Unsupported method')
        let path: string
        try {
          path = decodeURIComponent(url.pathname)
        } catch {
          throw new HttpError(400, 'Invalid URL encoding')
        }
        if (path.startsWith('/assets/'))
          return serveStatic(
            res,
            fileURLToPath(new URL('../../../assets/runtime/', import.meta.url)),
            path.slice(7),
            method === 'HEAD',
          )
        const route = path.replace(/^\/p\/[a-zA-Z0-9_-]+(?=\/|$)/, '') || '/'
        const shell =
          route === '/' || /^\/(?:settings(?:\/[a-z-]+)?|reports?|stats|theme|replay\/[^/]+|c\/[\w-]+)\/?$/.test(route)
        return serveStatic(
          res,
          options.staticDir ?? fileURLToPath(new URL('../../web/dist/', import.meta.url)),
          shell ? '/' : path,
          method === 'HEAD',
        )
      }
      const admin = !!password.trim() && authenticated(req, password)
      const requireAdmin = () => {
        if (!admin) throw new HttpError(401, 'Administrator password required')
      }
      if (method !== 'GET' && req.headers.origin) {
        if (new URL(req.headers.origin).host !== req.headers.host)
          throw new HttpError(403, 'Cross-origin request denied')
      }
      if (url.pathname === '/api/projects') {
        if (method === 'GET') return json(res, 200, { projects: projects.list(admin) })
        requireAdmin()
        if (method === 'POST') return json(res, 201, await projects.add(await body(req)))
        throw new HttpError(405, 'Unsupported method')
      }
      const scoped = /^\/api\/projects\/([A-Za-z0-9_-]+)(?:\/(.+))?$/.exec(url.pathname)
      if (url.pathname.startsWith('/api/projects/') && !scoped)
        throw new HttpError(404, 'Unknown project route')
      if (scoped && !scoped[2]) {
        if (method !== 'DELETE') throw new HttpError(405, 'Unsupported method')
        requireAdmin()
        await projects.remove(scoped[1])
        return json(res, 204, null)
      }
      const project = await projects.get(scoped?.[1] ?? 'default')
      if (scoped) url.pathname = '/api/' + scoped[2]
      return await project.route(req, res, url, admin, requireAdmin)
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
      if (e instanceof HttpError) return json(res, e.status, { error: e.message, field: e.field })
      json(res, 500, { error: 'Unable to process request' })
    }
  })
  let stopping: Promise<void> | undefined
  const stop = () => (stopping ??= projects.close())
  server.once('close', () => {
    void stop()
  })
  return {
    server,
    async close() {
      await stop()
      if (server.listening)
        await new Promise<void>((done, fail) => server.close((err) => (err ? fail(err) : done())))
    },
  }
}
