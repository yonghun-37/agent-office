import { failureKind, failureText, openCodeFailure } from '@agent-office/opencode-adapter/failure'
import { sameDirectory } from '@agent-office/opencode-adapter/files'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { OpenCodeError, type OpenCodeClient, type Session, type Message, type Location } from '@agent-office/opencode-adapter'
import { ConversationRouting, newConversationMetadata, routingHistory } from './conversation-routing.js'
import { body, HttpError, isObject, json, string } from './transport.js'

const scope = (session: Session, location: Location) =>
  sameDirectory(session.location.directory, location.directory) &&
  session.projectID === location.project.id &&
  !session.parentID &&
  !session.fork &&
  session.metadata?.['agent-office'] === true
function summarize(s: Session, shareTitle = true) {
  const history = routingHistory(s)
  return {
    id: s.id,
    title: shareTitle ? s.title : '대화 1건',
    agent: s.agent,
    routing: history.at(-1),
    routingHistory: history,
    time: { created: s.time.created, updated: s.time.updated },
  }
}
function project(m: Message, shareText: boolean) {
  if (m.type === 'user')
    return { id: m.id, type: m.type, text: shareText ? m.text : undefined, created: m.time?.created }
  if (m.type === 'assistant')
    return {
      id: m.id,
      type: m.type,
      agent: m.agent,
      created: m.time?.created,
      tokens: m.tokens,
      tools: m.content?.flatMap((part) => {
        if (part.type !== 'tool' || typeof part.name !== 'string' || typeof part.id !== 'string') return []
        const state = isObject(part.state) ? part.state : {}
        const status = typeof state.status === 'string' ? state.status : undefined
        const failure = status === 'interrupted' ? 'cancelled'
          : status === 'error' || status === 'failed'
            ? failureKind({ failure: openCodeFailure(state.error).kind }, shareText)
            : undefined
        return [{ id: part.id, name: part.name, status, failure }]
      }),
      text: !shareText
        ? undefined
        : m.content
            ?.filter((p) => p.type === 'text')
            .map((p) => p.text ?? '')
            .join(''),
    }
  if (m.type === 'compaction') return { id: m.id, type: m.type, status: m.status }
  return undefined
}
export async function conversationRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  client: OpenCodeClient,
  location: Location,
  admin: boolean,
  visible: () => boolean,
  routing: ConversationRouting,
  archiveMessages: (session: Session, messages: Message[]) => void,
  canShare: (created: number) => boolean,
) {
  const canRead = () => {
    if (!admin && !visible()) throw new HttpError(403, 'Conversations are private')
  }
  canRead()
  if (req.method !== 'GET' && !admin) throw new HttpError(401, 'Administrator password required')
  const match = /^\/api\/conversations(?:\/([^/]+)(?:\/(prompt|abort|compact))?)?$/.exec(url.pathname)
  if (!match) throw new HttpError(404, 'Unknown conversation operation')
  const id = match[1] && decodeURIComponent(match[1]),
    op = match[2]
  const cursor = url.searchParams.get('cursor') ?? undefined
  if (!id && req.method === 'GET') {
    const page = await client.sessions({ directory: location.directory, parentID: null, cursor })
    canRead()
    return json(res, 200, {
      data: page.data
        .filter((s) => scope(s, location))
        .map((s) => summarize(s, admin || canShare(s.time.created))),
      cursor: page.cursor,
    })
  }
  if (!id && req.method === 'POST') {
    const input = await body(req)
    const created = await client.create({
      title: input.title === undefined ? undefined : string(input.title, 256),
      agent: input.agent === undefined ? undefined : string(input.agent, 128),
      metadata: newConversationMetadata,
    })
    if (!scope(created, location)) throw new HttpError(502, 'Unexpected session scope')
    return json(res, 201, summarize(created))
  }
  if (!id) throw new HttpError(405, 'Unsupported method')
  const session = await client.session(id)
  if (session.id !== id || !scope(session, location)) throw new HttpError(404, 'Conversation not found')
  if (!op && req.method === 'GET') {
    const page = await client.messages(id, { cursor })
    const observed = page.data
      .filter((m) => m.type === 'assistant' && m.model)
      .sort((a, b) => (b.time?.created ?? 0) - (a.time?.created ?? 0))[0]
    const model = (observed?.model ?? session.model) as { id?: string; providerID?: string } | undefined
    const contextLimit =
      model?.id && model.providerID
        ? (await client.models().catch(() => [])).find(
            (m) => m.id === model.id && m.providerID === model.providerID,
          )?.limit?.context
        : undefined
    canRead()
    const shared = visible()
    archiveMessages(session, page.data)
    return json(res, 200, {
      ...summarize(session, admin || canShare(session.time.created)),
      contextLimit,
      messages: page.data.map((m) => project(m, shared && canShare(m.time?.created ?? 0))).filter(Boolean),
      cursor: page.cursor,
    })
  }
  if (!op && req.method === 'PATCH') {
    const input = await body(req)
    if (input.partId !== undefined) {
      const decision = await routing.override(id, string(input.partId, 128))
      return json(res, 200, { routing: decision })
    }
    await client.rename(id, string(input.title, 256))
  } else if (!op && req.method === 'DELETE') await client.delete(id)
  else if (req.method === 'POST' && op === 'prompt') {
    const input = await body(req)
    const result = await routing.prompt(
      id,
      string(input.text, 100000),
      input.partId === undefined ? undefined : string(input.partId, 128),
    ).catch(error => {
      const kind = error instanceof OpenCodeError
        ? openCodeFailure({ statusCode: error.status, message: error.message }).kind
        : error instanceof TypeError || error instanceof DOMException ? openCodeFailure(error).kind : 'unknown'
      if (kind === 'unknown' || kind === 'cancelled') throw error
      throw new HttpError(kind === 'quota' ? 429 : 502, failureText(kind), 'execution')
    })
    return json(res, 202, { id: result.id, routing: 'routing' in result ? result.routing : undefined })
  } else if (req.method === 'POST' && op === 'abort') {
    const result = await client.abort(id)
    return json(res, 200, { interrupted: result.interrupted })
  } else if (req.method === 'POST' && op === 'compact') {
    const result = await client.compact(id)
    return json(res, 202, { id: result.id })
  } else throw new HttpError(405, 'Unsupported method')
  res.writeHead(204, { 'cache-control': 'no-store' })
  res.end()
}
