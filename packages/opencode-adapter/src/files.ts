import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { parseConfig } from './config-text.js'
export { parseConfig, editJson } from './config-text.js'

const missing = '"missing"'
const configNames = ['opencode.jsonc', 'opencode.json', '.opencode/opencode.jsonc', '.opencode/opencode.json']
const segment = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/
const limit = 4 * 1024 * 1024
const flags = constants.O_NOFOLLOW | constants.O_RDONLY
const directoryFlags = flags | constants.O_DIRECTORY
const at = (fd: number, name: string) => join('/proc/self/fd', String(fd), name)
const errno = (e: unknown, code: string) => (e as NodeJS.ErrnoException).code === code

export class FileConflict extends Error {
  readonly status = 412
  constructor(readonly etag: string) {
    super('File revision conflict')
  }
}
export interface Document {
  text: string | null
  etag: string
  backup?: string
}

function permitted(path: string) {
  if (
    configNames.includes(path) ||
    path === '.agent-office/office.json' ||
    path === '.agent-office/projects.json' ||
    path === '.agent-office/secrets/notifications.json' ||
    /^\.agent-office\/reports\/\d{4}-\d{2}-\d{2}\.json$/.test(path) ||
    /^\.agent-office\/secrets\/[a-f0-9-]{36}$/.test(path)
  )
    return
  const [parent, dir, ...parts] = path.split('/')
  if (
    parent === '.opencode' &&
    ['agent', 'agents'].includes(dir) &&
    parts.length &&
    parts.every((s) => segment.test(s)) &&
    parts.at(-1)?.endsWith('.md')
  )
    return
  throw new Error('Unsupported project file')
}

function openDir(root: string, identity: Stats, path: string, create: boolean) {
  let fd = openSync(root, directoryFlags)
  try {
    const current = fstatSync(fd)
    if (current.dev !== identity.dev || current.ino !== identity.ino) throw new Error('Project root changed')
    for (const name of path.split('/').filter((s) => s && s !== '.')) {
      if (create) {
        try {
          mkdirSync(at(fd, name), { mode: 0o700 })
        } catch (e) {
          if (!errno(e, 'EEXIST')) throw e
        }
      }
      const next = openSync(at(fd, name), directoryFlags)
      closeSync(fd)
      fd = next
    }
    return fd
  } catch (e) {
    closeSync(fd)
    throw e
  }
}

function readAt(fd: number, name: string): Document {
  let file
  try {
    file = openSync(at(fd, name), flags | constants.O_NONBLOCK)
    const stat = fstatSync(file)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) throw new Error('Invalid project file')
    const bytes = readFileSync(file)
    return {
      text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes),
      etag: '"' + createHash('sha256').update(bytes).digest('hex') + '"',
    }
  } catch (e) {
    if (errno(e, 'ENOENT')) return { text: null, etag: missing }
    throw e
  } finally {
    if (file !== undefined) closeSync(file)
  }
}

function createFile(path: string, text: string) {
  const fd = openSync(path, 'wx', 0o600)
  try {
    writeFileSync(fd, text)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

function ignorePrivateDirectory(fd: number) {
  try {
    createFile(at(fd, '.gitignore'), '*\n')
  } catch (e) {
    if (!errno(e, 'EEXIST')) throw e
  }
}

export class ProjectFiles {
  readonly root: string
  private readonly identity: Stats
  constructor(root: string) {
    this.root = realpathSync(root)
    this.identity = statSync(this.root)
    if (!this.identity.isDirectory()) throw new Error('Expected a project directory')
    const configHome = resolve(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'opencode')
    if (
      this.root !== resolve(root) ||
      this.root === '/' ||
      this.root === homedir() ||
      this.root === configHome ||
      this.root.startsWith(configHome + '/')
    ) {
      throw new Error('Expected a local project directory')
    }
  }
  read(path: string): Document {
    permitted(path)
    let fd
    try {
      fd = openDir(this.root, this.identity, dirname(path), false)
      return readAt(fd, basename(path))
    } catch (e) {
      if (errno(e, 'ENOENT')) return { text: null, etag: missing }
      throw e
    } finally {
      if (fd !== undefined) closeSync(fd)
    }
  }
  reportDates(): string[] {
    let fd
    try {
      fd = openDir(this.root, this.identity, '.agent-office/reports', false)
      return readdirSync(at(fd, '.'), { withFileTypes: true })
        .filter((entry) => entry.isFile() && /^\d{4}-\d{2}-\d{2}\.json$/.test(entry.name))
        .map((entry) => entry.name.slice(0, 10))
        .sort()
    } catch (e) {
      if (errno(e, 'ENOENT')) return []
      throw e
    } finally {
      if (fd !== undefined) closeSync(fd)
    }
  }
  configs(): string[] {
    return configNames.filter((name) => this.read(name).text !== null)
  }
  agents(): string[] {
    const names: string[] = []
    const visit = (dir: string) => {
      let fd
      try {
        fd = openDir(this.root, this.identity, dir, false)
        for (const entry of readdirSync(at(fd, '.'), { withFileTypes: true })) {
          if (!segment.test(entry.name)) continue
          const path = dir + '/' + entry.name
          if (entry.isDirectory()) visit(path)
          else if (entry.isFile() && entry.name.endsWith('.md')) names.push(path)
        }
      } catch (e) {
        if (!errno(e, 'ENOENT')) throw e
      } finally {
        if (fd !== undefined) closeSync(fd)
      }
    }
    visit('.opencode/agents')
    visit('.opencode/agent')
    return names.sort()
  }
  write(path: string, expected: string, text: string): Document {
    return this.replace(path, expected, text)
  }
  remove(path: string, expected: string): Document {
    return this.replace(path, expected, null)
  }
  private replace(path: string, expected: string, text: string | null): Document {
    permitted(path)
    if (text !== null && configNames.includes(path)) parseConfig(text)
    if (text !== null && Buffer.byteLength(text) > limit) throw new Error('Document too large')
    const name = basename(path)
    const privateFile = /^\.agent-office\/(secrets|reports)\//.test(path)
    const fd = openDir(this.root, this.identity, dirname(path), true)
    const staged = at(fd, '.office-' + randomUUID())
    try {
      // flock's inherited descriptor shares this open file description. The
      // kernel releases it on close, including when a writer is killed.
      const lock = spawnSync('flock', ['-n', '3'], { stdio: ['ignore', 'ignore', 'ignore', fd] })
      if (lock.status === 1) throw new FileConflict(readAt(fd, name).etag)
      if (lock.status !== 0) throw new Error('Project lock unavailable')
      const before = readAt(fd, name)
      if (before.etag !== expected) throw new FileConflict(before.etag)
      if (before.text === text) return before
      if (text !== null) {
        if (privateFile) ignorePrivateDirectory(fd)
        createFile(staged, text)
      }
      let backup
      if (before.text !== null && !privateFile) {
        const dir = '.agent-office/backups'
        const backupFd = openDir(this.root, this.identity, dir, true)
        try {
          ignorePrivateDirectory(backupFd)
          const filename = randomUUID() + '-' + name + '.bak'
          createFile(at(backupFd, filename), before.text)
          fsyncSync(backupFd)
          backup = join(dir, filename)
        } finally {
          closeSync(backupFd)
        }
      }
      const latest = readAt(fd, name)
      if (latest.etag !== expected) throw new FileConflict(latest.etag)
      if (text === null) unlinkSync(at(fd, name))
      else if (before.text === null) {
        try {
          linkSync(staged, at(fd, name))
        } catch (e) {
          if (errno(e, 'EEXIST')) throw new FileConflict(readAt(fd, name).etag)
          throw e
        }
        unlinkSync(staged)
      } else renameSync(staged, at(fd, name))
      fsyncSync(fd)
      return { ...readAt(fd, name), backup }
    } finally {
      try {
        if (existsSync(staged)) unlinkSync(staged)
      } finally {
        closeSync(fd)
      }
    }
  }
}
