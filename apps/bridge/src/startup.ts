import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { OpenCodeClient } from '@agent-office/opencode-adapter'
import { ProjectFiles } from '@agent-office/opencode-adapter/files'
import { openBridge, type BridgeOptions } from './http.js'
import { migrateProject } from './migration.js'

const dirFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
const sourceNames = [
  'team.json',
  'team.demo.json',
  'office-config.json',
  'activity-map.json',
  'office-layout.json',
  'activities.json',
  'conversations.json',
]

// Pin the directory and the regular file before reading service credentials.
function readCredential(dir: string, name: string) {
  if (realpathSync(dir) !== resolve(dir)) throw new Error('Invalid demo state directory')
  const folder = openSync(dir, dirFlags)
  try {
    const fd = openSync(
      join('/proc/self/fd', String(folder), name),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    )
    try {
      const stat = fstatSync(fd)
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        stat.size > 4096 ||
        (stat.mode & 0o077) !== 0 ||
        stat.uid !== process.getuid?.()
      )
        throw new Error('Invalid demo state file: ' + name)
      return readFileSync(fd, 'utf8').trim()
    } finally {
      closeSync(fd)
    }
  } finally {
    closeSync(folder)
  }
}

export function demoCredentials(dir: string) {
  const url = readCredential(dir, 'opencode.url')
  const password = readCredential(dir, 'opencode.password')
  if (
    !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(url) ||
    Number(url.split(':').at(-1)) > 65535 ||
    !password ||
    /[\x00-\x1f\x7f]/.test(password)
  )
    throw new Error('Invalid demo connection files')
  return { url, password, username: 'opencode' }
}

export async function migrateOnFirstRun(
  project: string,
  upstream: OpenCodeClient | undefined,
  legacyDir: string,
) {
  const root = new ProjectFiles(resolve(project)).root
  const state = join(root, '.agent-office')
  const hasLegacyStores = [legacyDir, state].some((dir) =>
    sourceNames.some((name) => existsSync(join(dir, name))),
  )
  if (!hasLegacyStores && !existsSync(join(legacyDir, 'opencode/roster.json'))) return
  mkdirSync(state, { recursive: true, mode: 0o700 })
  const folder = openSync(state, dirFlags)
  const at = (name: string) => join('/proc/self/fd', String(folder), name)
  try {
    const lock = openSync(
      at('migration.lock'),
      constants.O_CREAT | constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      0o600,
    )
    try {
      if (!fstatSync(lock).isFile()) throw new Error('Invalid migration lock')
      const locked = spawnSync('flock', ['-n', '3'], { stdio: ['ignore', 'ignore', 'ignore', lock] })
      if (locked.status !== 0) throw new Error('Unable to acquire the project migration lock')
      if (existsSync(at('migration-complete.log'))) return
      const name = 'migration-' + randomUUID() + '.log'
      const log = openSync(at(name), 'wx', 0o600)
      try {
        const preview = await migrateProject(root, { upstream, legacyDir, demo: true })
        writeSync(log, ['Dry run', ...preview.diff, ...preview.warnings, ...preview.problems, ''].join('\n'))
        fsyncSync(log)
        if (preview.problems.length) throw new Error(preview.problems.join('\n'))
        const result = await migrateProject(root, {
          upstream,
          legacyDir,
          demo: true,
          apply: true,
          expectedDiff: preview.diff,
        })
        writeSync(log, (result.backup ? 'Backup ' + result.backup + '\n' : '') + 'Complete\n')
        fsyncSync(log)
        renameSync(at(name), at('migration-complete.log'))
        fsyncSync(folder)
        console.log('Migration report ' + join(state, 'migration-complete.log'))
      } finally {
        closeSync(log)
      }
    } finally {
      closeSync(lock)
    }
  } finally {
    closeSync(folder)
  }
}

export async function startBridge(options: BridgeOptions, host: string, port: number, legacyDir?: string) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid bridge port')
  const bridge = await openBridge(options)
  try {
    if (legacyDir && options.project) {
      const directory = options.directory ?? resolve(options.project)
      await migrateOnFirstRun(options.project, new OpenCodeClient({ ...options, directory }), legacyDir)
    }
    await new Promise<void>((done, fail) => {
      bridge.server.once('error', fail).listen(port, host, () => {
        bridge.server.off('error', fail)
        done()
      })
    })
    return bridge
  } catch (error) {
    await bridge.close()
    throw error
  }
}
