// Dedicated Ask server only. V1 adds a shared tool-output path to external_directory permissions.
import type { Plugin } from '@opencode-ai/plugin'
import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

const askGuard: Plugin = async ({ directory }) => {
  const root = await realpath(directory)
  return {
    'tool.execute.before': async ({ tool }, { args }) => {
      if (tool === 'task') {
        if (args?.task_id || args?.background) {
          throw new Error('이 서버에서는 새 조사 작업을 위임하고 결과를 기다려야 합니다.')
        }
        // V1 expands @ references in delegated prompts into attachments before calling the file tools.
        if (typeof args?.prompt === 'string' && /(?<![\w`])@/.test(args.prompt)) {
          throw new Error('위임 지시에는 일반 텍스트를 사용하고 자료는 조회 도구로 확인하세요.')
        }
        return
      }
      if (!['read', 'glob', 'grep', 'list'].includes(tool)) return

      const requested = tool === 'read' ? args.filePath : args.path
      const target = await realpath(resolve(root, requested ?? '.')).catch(() => undefined)
      if (target) {
        const path = relative(root, target)
        if (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)) return
      }
      throw new Error('승인된 작업 디렉터리에 있는 자료만 조회할 수 있습니다.')
    },
  }
}

export default askGuard
