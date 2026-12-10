import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { OpenCodeClient, type ConnectionOptions } from '@agent-office/opencode-adapter'
import { FileConflict, ProjectFiles, parseConfig, sameDirectory, locationPaths, localLocation } from '@agent-office/opencode-adapter/files'
import { createDefaultOffice, assertOffice, migrateOffice, type Office } from '@agent-office/world'
import { projectMemberIds } from '../config-view.js'
import { artifactRoute, privateArtifactTokens } from '../artifacts/routes.js'
import { archiveArtifactMessages } from '../artifacts/archive.js'
import { turnCaptures } from '../artifacts/capture.js'
import { ConversationRouting } from '../conversation-routing.js'
import { Feed } from '../feed.js'
import { confirmPermissions, ifMatch, projectRoute } from '../project-routes.js'
import { PermissionConfirmations } from '../permission-confirmation.js'
import { nativeCatalog } from '../native-catalog.js'
import { runtime, remoteView, testProvider, testMcp } from '../settings-routes.js'
import { updateJsonText } from '../native-edits.js'
import { conversationRoute } from '../conversation-routes.js'
import { HttpError, body, json } from '../transport.js'
import { backfillHistory, HistoryStore, historyRoute } from '../history/index.js'
import { ProjectNotifications } from '../notify/index.js'
import { privateDirectory, type Project } from './registry.js'
import type { Subscriptions } from './subscriptions.js'
const officePath = '.agent-office/office.json'
function officeDocument(files: ProjectFiles, nativeFiles?: ProjectFiles): { office: Office; etag: string } {
  const stored = files.read(officePath)
  if (stored.text == null)
    return {
      office: createDefaultOffice(nativeFiles ? projectMemberIds(nativeFiles) : []),
      etag: '"missing"',
    }
  const value: unknown = parseConfig(stored.text)
  const legacy = value && typeof value === 'object' && 'schemaVersion' in value && value.schemaVersion !== 3
  return {
    office: migrateOffice(value, legacy && nativeFiles ? projectMemberIds(nativeFiles) : undefined),
    etag: stored.etag,
  }
}
export async function openProject(
  project: Project,
  options: ConnectionOptions & { project?: string },
  stateRoot: string,
  subscriptions: Subscriptions,
  adminPassword: string,
  upstream?: OpenCodeClient,
) {
  const localHost = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(options.url).hostname)
  const requested = options.directory ?? (options.project && resolve(options.project))
  const local = localHost && !!options.project
  const directory = local && requested ? localLocation(requested) : requested
  const initial = upstream ?? new OpenCodeClient({ ...options, directory })
  const location = await initial.location()
  const reported = local && location?.directory ? localLocation(location.directory) : location?.directory
  if (!reported || !location.project?.id || (directory && !sameDirectory(directory, reported))) {
    throw new HttpError(422, 'opencode 프로젝트 경로가 일치하지 않습니다.')
  }
  const files = options.project ? new ProjectFiles(resolve(options.project)) : undefined
  // An explicit local workspace can own the Office layout/privacy for a
  // remote location. Only the upstream's verified local project owns native files.
  const nativeFiles = localHost && sameDirectory(files?.root, reported) ? files : undefined
  const confirmations = new PermissionConfirmations()
  const client =
    directory !== location.directory && !upstream ? new OpenCodeClient({ ...options, directory: location.directory }) : initial
  const capabilities = await client.detect()
  if (project.managed) {
    // Load this location's native registry before publishing it as an open office.
    await Promise.all([client.agents(), client.config()])
  }
  if (project.id !== 'default' && options.project && !nativeFiles)
    throw new HttpError(422, '로컬 경로는 같은 PC의 opencode 프로젝트와 일치해야 합니다.')
  if (subscriptions.has(project.url, location.directory))
    throw new HttpError(409, '이미 등록한 서버 프로젝트입니다.')
  // A URL-only server may reopen at a different native location between bridge runs.
  if (!files) {
    const identity = createHash('sha256')
      .update(JSON.stringify([project.url, location.project.id, location.directory]))
      .digest('hex')
    stateRoot = join(stateRoot, identity)
  }
  const officeFiles = files ?? new ProjectFiles(privateDirectory(stateRoot))
  let state = officeDocument(officeFiles, nativeFiles)
  // An observed server has no writable upstream filesystem. Persist its floor in bridge-owned storage.
  if (!files && state.etag === '"missing"')
    state.etag = officeFiles.write(officePath, state.etag, JSON.stringify(state.office) + '\n').etag
  const routing = new ConversationRouting(client, () => state.office)
  const name = project.name || locationPaths(location.directory).basename(location.directory)
  const feed = new Feed(state.office)
  const history = new HistoryStore(join(stateRoot, '.agent-office'), () => state.office)
  let notify: ProjectNotifications
  try {
    notify = new ProjectNotifications(stateRoot, {
      steps: () => history.steps(),
      projectId: project.id,
      report: async (date) => {
        await artifactsReady()
        return history.report(date)
      },
      shareText: () => state.office.display.shareText,
      retentionDays: () => history.retentionDays,
    })
  } catch (error) {
    history.close()
    throw error
  }
  const abort = new AbortController()
  const refresh = () => {
    const doc = officeFiles.read(officePath)
    if (doc.etag !== state.etag) {
      state = officeDocument(officeFiles, nativeFiles)
      history.refreshPrivacy()
      notify.refreshPrivacy()
      feed.update(state.office)
    }
  }
  const visible = () => {
    refresh()
    return state.office.display.shareText
  }
  const mask = privateArtifactTokens()
  const captures = turnCaptures(history, client, location, abort.signal, refresh)
  const unsubscribe = capabilities.eventPath
    ? subscriptions.add(
        project.url,
        location.directory,
        upstream ?? new OpenCodeClient({ ...options, directory: undefined, plugin: false }),
        {
          client,
          apply(step) {
            refresh()
            const equipment = feed.apply(step)
            if (history.append(step, equipment)) {
              void notify.observe(step).catch(() => {})
              if (capabilities.messages) captures.completed(step)
            }
          },
        },
      )
    : async () => {}
  const recovered = capabilities.sessions
    ? backfillHistory(history, client, location, abort.signal, refresh).catch(() => {})
    : Promise.resolve()
  const artifactsReady = async (root?: string) => {
    await recovered
    await captures.ready(root)
    refresh()
  }
  return {
    name,
    editable: !!nativeFiles,
    directory: location.directory,
    async route(
      req: IncomingMessage,
      res: ServerResponse,
      url: URL,
      admin: boolean,
      requireAdmin: () => void,
    ) {
      const method = req.method
      refresh()
      if (url.pathname.startsWith('/api/artifacts/')) {
        return await artifactRoute(req, res, url, {
          mask,
          ready: artifactsReady,
          steps: (id) => history.session(id),
          directory: location.directory,
          localRoot: nativeFiles?.root,
          visible,
          canShare: (created) => history.canShareArtifacts(created),
          admin,
        })
      }
      if (await notify.route(req, res, url, admin)) return
      if (url.pathname === '/api/reports' && method === 'GET') await artifactsReady()
      if (await historyRoute(req, res, url, history, requireAdmin, project.id, notify.threshold())) return
      if (url.pathname === '/api/settings/access' && method === 'GET')
        return json(res, 200, {
          local: !!nativeFiles,
          passwordConfigured: !!adminPassword.trim(),
          authenticated: admin,
          writable: !!nativeFiles && admin,
        })
      if (url.pathname === '/api/settings/catalog' && method === 'GET')
        return json(res, 200, await nativeCatalog(client, location.directory, nativeFiles?.root))
      if (url.pathname === '/api/settings/runtime' && method === 'GET')
        return json(res, 200, await runtime(client, feed.tools()))
      if (url.pathname === '/api/office/defaults' && method === 'GET')
        return json(res, 200, createDefaultOffice(nativeFiles ? projectMemberIds(nativeFiles) : []))
      if (url.pathname === '/api/snapshot' && method === 'GET')
        return json(res, 200, {
          ...feed.snapshot(),
          capabilities,
          project: name,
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
        history.refreshPrivacy()
        notify.refreshPrivacy()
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
          return await confirmPermissions(req, res, nativeFiles, adminPassword, confirmations)
        return await projectRoute(req, res, url, nativeFiles, admin, confirmations, async () =>
          capabilities.plugin ? (await client.inventory()).tools : [],
        )
      }
      if (url.pathname === '/api/conversations' || url.pathname.startsWith('/api/conversations/')) {
        if (method !== 'GET' && !nativeFiles) throw new HttpError(403, '읽기 전용 프로젝트입니다.')
        return await conversationRoute(
          req,
          res,
          url,
          client,
          location,
          admin,
          visible,
          routing,
          (session, messages) => archiveArtifactMessages(history, session, session.id, messages),
          (created) => history.canShareArtifacts(created),
        )
      }
      throw new HttpError(404, 'Not found')
    },
    async close() {
      abort.abort()
      notify.close()
      feed.close()
      await Promise.all([unsubscribe(), recovered])
      history.close()
    },
  }
}
