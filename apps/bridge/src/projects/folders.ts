import { lstatSync, mkdirSync, readdirSync, realpathSync, rmdirSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { homedir } from 'node:os'
import path from 'node:path'
import {
  LocalDirectory,
  ProjectFiles,
  canonicalPath,
  isAbsoluteDirectory,
  sameDirectory,
} from '@agent-office/opencode-adapter/files'
import { localViewer } from '../artifacts/opener.js'
import { HttpError } from '../transport.js'

export function requireLocalAdmin(req: IncomingMessage, requireAdmin: () => void) {
  requireAdmin()
  if (!req.socket || !localViewer(req))
    throw new HttpError(403, '브리지가 실행 중인 PC에서만 폴더를 열 수 있습니다.')
}

function directory(input: unknown) {
  if (typeof input !== 'string' || input.length > 4096 || !isAbsoluteDirectory(input))
    throw new HttpError(422, '폴더의 절대 경로를 입력하세요.')
  const expected = canonicalPath(input)
  try {
    const actual = realpathSync.native(expected)
    if (!sameDirectory(actual, expected, path))
      throw new HttpError(422, '링크가 가리키는 실제 폴더 경로를 입력하세요.')
    if (!lstatSync(actual).isDirectory()) throw new HttpError(422, '파일 대신 폴더를 선택하세요.')
    return actual
  } catch (e) {
    if (e instanceof HttpError) throw e
    if (['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? ''))
      throw new HttpError(422, '폴더가 없습니다.')
    throw new HttpError(422, '폴더에 접근할 수 없습니다. 경로와 접근 권한을 확인하세요.')
  }
}

export function validateFolder(input: unknown) {
  const folder = directory(input)
  // Apply the same home, root and private opencode-directory exclusions used by the editor.
  try {
    return new ProjectFiles(folder).root
  } catch {
    throw new HttpError(422, '이 위치는 프로젝트로 열 수 없습니다. 작업 폴더를 선택하세요.')
  }
}

function configured(folder: string) {
  // A marker (including a dangling link) reserves the name. Never open its contents while browsing.
  return ['opencode.json', 'opencode.jsonc', '.opencode'].some(
    (name) => !!lstatSync(path.join(folder, name), { throwIfNoEntry: false }),
  )
}

export function browseFolders(input: unknown, recent: string[]) {
  const folder = directory(input ?? homedir())
  try {
    const directories = readdirSync(folder, { withFileTypes: true })
      .flatMap((entry) => {
        if (!entry.isDirectory() || entry.name.startsWith('.')) return []
        const child = path.join(folder, entry.name)
        try {
          return [
            {
              name: entry.name,
              path: child,
              configured: configured(child),
              git: !!lstatSync(path.join(child, '.git'), { throwIfNoEntry: false }),
            },
          ]
        } catch {
          // Skip directories that disappeared or cannot be inspected.
          return []
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
    const parent = path.dirname(folder)
    return {
      path: folder,
      parent: parent === folder ? null : parent,
      recent: [...new Set(recent)],
      directories,
      configured: configured(folder),
    }
  } catch {
    throw new HttpError(422, '폴더 목록을 읽을 수 없습니다. 접근 권한을 확인하세요.')
  }
}

const starterAgent = '.opencode/agents/starter.md'
const starterText =
  '---\nmode: primary\ndescription: 프로젝트 작업을 돕는 기본 에이전트\n---\n프로젝트의 파일과 지침을 확인하고 요청한 작업을 도와주세요.\n'

export function createStarter(input: string) {
  const folder = validateFolder(input)
  const files = new ProjectFiles(folder)
  const root = LocalDirectory.open(folder)
  let createdDir = false
  let agentEtag: string | undefined
  try {
    if (configured(folder)) throw new HttpError(409, '이미 opencode 구성이 있습니다. 폴더를 바로 여세요.')
    mkdirSync(root.at('.opencode'), { mode: 0o700 })
    createdDir = true
    agentEtag = files.write(starterAgent, '"missing"', starterText).etag
    files.write('opencode.json', '"missing"', '{}\n')
  } catch (e) {
    if (createdDir) {
      // Only undo our agent if it still matches. Preserve concurrent changes and nonempty directories.
      if (agentEtag) files.remove(starterAgent, agentEtag)
      const dir = root.child('.opencode', false)
      try {
        for (const name of [dir.at('agents'), root.at('.opencode')]) {
          try {
            rmdirSync(name)
          } catch (error) {
            if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? ''))
              throw error
          }
        }
      } finally {
        dir.close()
      }
    }
    if (e instanceof HttpError) throw e
    throw new HttpError(409, '기본 구성을 만들 수 없습니다. 폴더의 기존 파일과 쓰기 권한을 확인하세요.')
  } finally {
    root.close()
  }
}
