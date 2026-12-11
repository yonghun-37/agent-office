import { evidenceFiles } from '../history/evidence.js'
import { createHmac, randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Step } from '@agent-office/opencode-adapter'
import { HttpError, json } from '../transport.js'
import { detectArtifacts, type ArtifactCandidate } from './detect.js'
import { artifactType, describeArtifact, readArtifact } from './files.js'
import { localViewer, openArtifact } from './opener.js'

interface Context {
  mask: (value: string) => string
  ready?: (session: string) => Promise<void>
  steps: (session: string) => Step[]
  directory: string
  localRoot?: string
  visible: () => boolean
  canShare?: (created: number) => boolean
  admin: boolean
}

function source(item: ArtifactCandidate) {
  return {
    name: item.name,
    path: item.path,
    content:
      item.encoding === 'base64' && item.content !== undefined
        ? Buffer.from(item.content, 'base64')
        : item.content,
  }
}

// The names-only inventory still needs stable keys to group versions. A private
// key per open project prevents a viewer from testing guesses about directory names.
export function privateArtifactTokens() {
  const key = randomBytes(32)
  return (value: string) => createHmac('sha256', key).update(value).digest('hex')
}

function metadata(item: ArtifactCandidate, mask: Context['mask'], shared: boolean) {
  return {
    id: shared ? item.id : mask(item.id),
    name: item.name,
    pathKey: item.pathKey && mask(item.pathKey),
    type: artifactType(item.name),
    sessionID: item.sessionID,
    messageID: item.messageID,
    created: item.created,
    available: false,
  }
}

export async function artifactRoute(req: IncomingMessage, res: ServerResponse, url: URL, ctx: Context) {
  const match = /^\/api\/artifacts\/([^/]+)(?:\/([^/]+)\/(open|download|view|pc|reveal))?$/.exec(url.pathname)
  if (!match) throw new HttpError(404, '산출물을 찾을 수 없습니다.')
  const session = decodeURIComponent(match[1])
  const [, , id, action] = match
  const native = action === 'pc' || action === 'reveal'
  if (req.method !== (native ? 'POST' : 'GET')) throw new HttpError(405, '지원하지 않는 요청입니다.')
  const localActions = ctx.admin && !!ctx.localRoot && localViewer(req)
  if (native && !ctx.admin) throw new HttpError(401, '관리자 로그인이 필요합니다.')
  if (native && !localActions) throw new HttpError(403, '프로젝트가 있는 PC에서만 열 수 있습니다.')
  await ctx.ready?.(session)
  const canShare = (item: ArtifactCandidate) =>
    (ctx.canShare?.(item.created) ?? true) && (!!item.path || item.content !== undefined)
  const visible = (item: ArtifactCandidate) => ctx.visible() && canShare(item)
  if (id && !ctx.visible()) throw new HttpError(403, '이 산출물의 내용은 비공개입니다.')
  const steps = ctx.steps(session)
  const items = id?.startsWith('read-') ? evidenceFiles(steps) : detectArtifacts(steps, [], session, ctx.directory)
  if (!id) {
    const shared = ctx.visible()
    const artifacts = []
    for (const item of items) {
      const readable = shared && canShare(item)
      const base = metadata(item, ctx.mask, readable)
      if (!readable) {
        artifacts.push(base)
        continue
      }
      const file = {
        ...base,
        member: item.member,
      }
      try {
        const info = await describeArtifact(ctx.localRoot, source(item))
        artifacts.push({
          ...file,
          available: true,
          size: info.size,
          preview: info.preview,
          local: localActions && !!item.path && info.nativeOpen,
          reveal: localActions && !!item.path,
        })
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        artifacts.push(file)
      }
    }
    // Recheck privacy after asynchronous filesystem reads, also for already-issued card URLs.
    const stillShared = ctx.visible()
    return json(res, 200, {
      artifacts: artifacts.map((file, i) =>
        stillShared && canShare(items[i]) ? file : metadata(items[i], ctx.mask, false),
      ),
      localActions: localActions && stillShared,
    })
  }
  const item = items.find((candidate) => canShare(candidate) && candidate.id === id)
  if (!item) throw new HttpError(404, '산출물을 찾을 수 없습니다.')
  const assertVisible = () => {
    if (!visible(item)) throw new HttpError(403, '이 산출물의 내용은 비공개입니다.')
  }
  assertVisible()
  if (native) {
    await openArtifact(ctx.localRoot!, source(item), action === 'pc' ? 'open' : 'reveal', () => visible(item))
    return json(res, 204, null)
  }
  const file = await readArtifact(ctx.localRoot, source(item), action === 'download', action === 'view')
  assertVisible()
  res.writeHead(200, file.headers)
  res.end(file.bytes)
}
