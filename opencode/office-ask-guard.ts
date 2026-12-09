// Install only on the dedicated, read-only Ask server.
import type { Plugin } from '@opencode/plugin'
import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

const pathError = '승인된 작업 디렉터리에 있는 자료만 조회할 수 있습니다.'

const askGuard: Plugin.Plugin = {
  id: 'office-ask-guard',
  async setup(ctx) {
    const root = await realpath(ctx.location.directory)
    let servers = new Set<string>()
    await ctx.mcp.transform(editor => {
      servers = new Set(editor.list().map(([name]) => name.replace(/[^a-zA-Z0-9_-]/g, '_')))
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
      if (typeof requested !== 'string' || /^(~|[a-z][a-z\d+.-]*:\/\/)/i.test(requested)) {
        throw new Error(pathError)
      }
      const target = await realpath(resolve(root, requested)).catch(() => undefined)
      if (target) {
        const path = relative(root, target)
        if (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)) return
      }
      throw new Error(pathError)
    })
  },
}

export default askGuard
