// OpenCode v2 location plugin. Install in .opencode/plugins/ to opt in.
// RPC events use the native bus and contain no prompts, arguments, or results.
const text = { type: 'string' }
const toolRow = {
  type: 'object',
  required: ['server', 'tool', 'description'],
  properties: {
    server: { type: ['string', 'null'] },
    tool: text,
    description: text,
    annotations: {
      type: 'object',
      additionalProperties: false,
      properties: { readOnlyHint: { type: 'boolean' }, destructiveHint: { type: 'boolean' } },
    },
  },
}
const hook = {
  type: 'object',
  required: ['sessionID', 'messageID', 'callID', 'tool', 'status'],
  properties: {
    sessionID: text,
    messageID: text,
    callID: text,
    tool: text,
    status: text,
    parentCallID: text,
    resultChars: { type: 'integer', minimum: 0 },
  },
}
export async function registerToolInventory(ctx, id, events = {}) {
  let servers = []
  await ctx.mcp.transform((editor) => {
    servers = editor
      .list()
      .map(([id]) => ({ id, prefix: id.replace(/[^a-zA-Z0-9_-]/g, '_') + '_' }))
      .sort((a, b) => b.prefix.length - a.prefix.length)
  })
  return ctx.rpc.register(
    {
      id,
      events,
      methods: {
        list: {
          input: { type: 'object', additionalProperties: false },
          output: {
            type: 'object',
            required: ['tools'],
            properties: { tools: { type: 'array', items: toolRow } },
          },
        },
      },
    },
    {
      list: async () => ({
        tools: (await ctx.tool.list()).map((entry) => {
          const server = servers.find((s) => entry.id.startsWith(s.prefix))
          const annotations = {}
          for (const key of ['readOnlyHint', 'destructiveHint']) {
            if (server && typeof entry.annotations?.[key] === 'boolean')
              annotations[key] = entry.annotations[key]
          }
          return {
            ...(Object.keys(annotations).length && { annotations }),
            server: server?.id ?? null,
            tool: server ? entry.id.slice(server.prefix.length) : entry.id,
            description: entry.description.slice(0, 480),
          }
        }),
      }),
    },
  )
}

export default {
  id: 'agent-office-observer',
  async setup(ctx) {
    const registration = await registerToolInventory(ctx, 'agent-office-observer', { hook: { schema: hook } })
    const executing = new Map()
    const nested = new Map()
    await ctx.tool.hook('execute.before', async (event) => {
      const key = JSON.stringify([event.sessionID, event.messageID])
      if (event.tool === 'execute') {
        const parents = executing.get(key) ?? new Set()
        parents.add(event.id)
        executing.set(key, parents)
        return
      }
      const parents = executing.get(key)
      // 2.3.0 reuses context.id for nested calls. It cannot identify an individual hook pair.
      if (!parents?.size || parents.has(event.id)) return
      // The v2 host exposes only codemode:false tools directly when execute is enabled.
      const tool = (await ctx.tool.list()).find((t) => t.id === event.tool)
      if (!tool || tool.options?.codemode === false) return
      const detail = {
        sessionID: event.sessionID,
        messageID: event.messageID,
        callID: event.id,
        tool: event.tool,
      }
      if (parents.size === 1) detail.parentCallID = parents.values().next().value
      nested.set(JSON.stringify([key, event.id]), detail)
      await registration.events.emit('hook', { ...detail, status: 'started' })
    })
    await ctx.tool.hook('execute.after', async (event) => {
      const key = JSON.stringify([event.sessionID, event.messageID])
      if (event.tool === 'execute') {
        const parents = executing.get(key)
        parents?.delete(event.id)
        if (parents?.size === 0) executing.delete(key)
      }
      const id = JSON.stringify([key, event.id])
      const detail = nested.get(id)
      if (!detail) return
      nested.delete(id)
      const meta = event.result?.metadata
      const shellFailed =
        event.tool === 'shell' &&
        ((typeof meta?.exit === 'number' && meta.exit !== 0) || meta?.timeout || meta?.signal)
      const status =
        event.status === 'completed'
          ? shellFailed
            ? 'failed'
            : 'succeeded'
          : event.error?.type === 'aborted'
            ? 'cancelled'
            : 'failed'
      const parts = event.result?.content
      const resultChars = Array.isArray(parts)
        ? parts.reduce((n, p) => n + (p.type === 'text' ? p.text.length : 0), 0)
        : typeof event.error?.message === 'string'
          ? event.error.message.length
          : undefined
      await registration.events.emit('hook', {
        ...detail,
        status,
        ...(resultChars === undefined ? {} : { resultChars }),
      })
    })
    return () => registration.dispose()
  },
}
