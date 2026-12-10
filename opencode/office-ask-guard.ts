// Install only on the dedicated, read-only Ask server.
import type { Plugin } from '@opencode/plugin'
import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

const pathError = '승인된 작업 디렉터리에 있는 자료만 조회할 수 있습니다.'

// The native grep checks its search pattern permission. Its content previews need the same
// path boundary as direct reads before any match is exposed to the agent or timeline.
function privatePath(path: string) {
  return path.split(/[\\/]/).some(part => /(?:[.]env|[.](?:key|pem|p12|pfx)$|id_(?:rsa|ed25519)|opencode[.]json)/i.test(part)
    || ['.agent-office', '.git', '.opencode'].includes(part))
}

const askGuard: Plugin.Plugin = {
  id: 'office-ask-guard',
  async setup(ctx) {
    const root = await realpath(ctx.location.directory)
    async function allowedPath(path: unknown) {
      if (typeof path !== 'string' || /^(~|[a-z][a-z\d+.-]*:\/\/)/i.test(path)) return false
      const requested = resolve(root, path)
      const target = await realpath(requested).catch(() => undefined)
      if (!target || privatePath(requested) || privatePath(target)) return false
      const local = relative(root, target)
      return !isAbsolute(local) && local !== '..' && !local.startsWith('..' + sep)
    }
    let servers = new Set<string>()
    await ctx.mcp.transform(editor => {
      servers = new Set(editor.list().map(([name]) => name.replace(/[^a-zA-Z0-9_-]/g, '_')))
    })
    await ctx.tool.transform(editor => {
      editor.update('grep', spec => {
        const execute = spec.execute
        spec.execute = async (input, context) => {
          const result = await execute(input, context)
          const rows: unknown = result.output
          const paths = Array.isArray(rows) ? new Set(rows.map(row => row?.entry?.path)) : undefined
          if (!paths || (await Promise.all(Array.from(paths, allowedPath))).includes(false)) {
            throw new Error('보호된 파일이 포함되어 있습니다. 검색 디렉터리를 좁혀 주세요.')
          }
          return result
        }
      })
    })
    await ctx.tool.hook('execute.before', async ({ tool, input, agent }) => {
      const args = input && typeof input === 'object' ? input as Record<string, unknown> : {}
      if (tool === 'subagent') {
        const caller = await ctx.agent.get({ agentID: agent })
        const allowed = caller.data.permissions.some(rule =>
          rule.action === 'subagent' && rule.resource === args.agent && rule.effect === 'allow')
        if (!allowed || args.sessionID || args.model) {
          throw new Error('이 서버에서는 지정된 조사원과 모델을 사용해 새 작업만 위임할 수 있습니다.')
        }
        if (typeof args.prompt === 'string' && /(?<![\w`])@/.test(args.prompt)) {
          throw new Error('위임 지시에는 일반 텍스트를 사용하고 자료는 조회 도구로 확인하세요.')
        }
        return
      }
      if (tool === 'todowrite') return
      if (!['read', 'glob', 'grep'].includes(tool)) {
        const registered = (await ctx.tool.list()).find(entry => entry.id === tool)
        const namespace = registered?.options?.namespace
        if (namespace && servers.has(namespace)) return
        throw new Error('이 서버에서는 읽기 전용 도구만 사용할 수 있습니다.')
      }
      const requested = args.path ?? (tool === 'read' ? undefined : '.')
      if (await allowedPath(requested)) return
      throw new Error(pathError)
    })
  },
}

export default askGuard
