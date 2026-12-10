import { spawnSync } from 'node:child_process'
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  type Stats,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { isAbsoluteDirectory, sameDirectory } from './local-path.js'

const noFollow = constants.O_NOFOLLOW | constants.O_NONBLOCK
const errno = (error: unknown, code: string) => (error as NodeJS.ErrnoException).code === code
const sameFile = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino
const invalid = () => new Error('Symlink or invalid local file path')

export function localLocation(
  input: string,
  platform = process.platform,
  temp?: string,
  inspect = realpathSync,
) {
  if (platform === 'darwin') return input.replace(/^\/(var|tmp)(?=\/|$)/, '/private/$1')
  const api = path.win32
  if (platform !== 'win32' || !input.includes('~') || !isAbsoluteDirectory(input, api)) return input
  temp ??= tmpdir()
  const volume = api.parse(temp).root
  if (!sameDirectory(volume, api.parse(input).root, api)) return input
  const segments = (name: string) => api.relative(volume, name).split(api.sep)
  const tempParts = segments(temp)
  const parts = segments(input)
  const prefix = parts.slice(0, tempParts.length)
  const short = /^[^ .~]{1,6}~\d+(?:\.[^ .]{1,3})?$/i
  if (prefix.length !== tempParts.length || !prefix.some((part) => short.test(part))) return input

  // Windows runners may advertise TEMP using an 8.3 profile name. Node's
  // link-walking realpath preserves short names but resolves junctions and symlinks.
  // Expand only TEMP, leaving every descendant subject to its normal realpath check.
  try {
    const expanded = inspect.native(temp)
    const names = segments(expanded)
    if (
      !sameDirectory(volume, api.parse(expanded).root, api) ||
      names.length !== prefix.length ||
      !prefix.every((part, i) => short.test(part) || part.toLowerCase() === names[i].toLowerCase())
    )
      return input
    const candidate = api.join(volume, ...prefix)
    if (
      !sameDirectory(inspect(candidate), candidate, api) ||
      !sameDirectory(inspect.native(candidate), expanded, api)
    )
      return input
    return api.join(expanded, ...parts.slice(prefix.length))
  } catch (error) {
    if (errno(error, 'ENOENT') || errno(error, 'ENOTDIR') || errno(error, 'EACCES')) return input
    throw error
  }
}

export function canonicalPath(input: string) {
  return localLocation(path.resolve(input))
}

export function openRegular(name: string, flags: number) {
  const prior = lstatSync(name, { throwIfNoEntry: false })
  if (prior && (!prior.isFile() || prior.nlink !== 1)) throw invalid()
  const fd = openSync(name, flags | noFollow, 0o600)
  try {
    const stat = fstatSync(fd)
    if (process.platform !== 'linux' && !sameDirectory(realpathSync.native(name), canonicalPath(name), path))
      throw invalid()
    const current = lstatSync(name)
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      !current.isFile() ||
      !sameFile(current, stat) ||
      (prior && !sameFile(prior, stat))
    )
      throw invalid()
    return fd
  } catch (error) {
    closeSync(fd)
    throw error
  }
}

// Linux operations stay relative to a pinned descriptor. On other platforms Node exposes
// pathname-based operations; revalidate the canonical directory and its identity on use.
export class LocalDirectory {
  private constructor(
    readonly path: string,
    readonly identity: Stats,
    readonly fd?: number,
  ) {}

  static open(input: string, identity?: Stats, pinned = process.platform === 'linux') {
    const name = canonicalPath(input)
    if (!sameDirectory(realpathSync.native(name), name, path)) throw invalid()
    return this.from(name, name, identity, pinned)
  }

  private static from(name: string, at: string, identity: Stats | undefined, pinned: boolean) {
    const stat = lstatSync(at)
    if (!stat.isDirectory() || (identity && !sameFile(identity, stat))) throw invalid()
    if (!pinned) return new LocalDirectory(name, stat)
    const fd = openSync(at, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY)
    if (!sameFile(stat, fstatSync(fd))) {
      closeSync(fd)
      throw invalid()
    }
    return new LocalDirectory(name, stat, fd)
  }

  at(name = '') {
    if (name && (name === '..' || /[\\/:\0]/.test(name))) throw invalid()
    if (this.fd !== undefined) return path.join('/proc/self/fd', String(this.fd), name)
    if (
      !sameDirectory(realpathSync.native(this.path), this.path, path) ||
      !sameFile(lstatSync(this.path), this.identity)
    )
      throw invalid()
    return path.join(this.path, name)
  }

  child(name: string, create: boolean) {
    const at = this.at(name)
    if (create) {
      try {
        mkdirSync(at, { mode: 0o700 })
      } catch (error) {
        if (!errno(error, 'EEXIST')) throw error
      }
    }
    const canonical = path.join(this.path, name)
    if (this.fd === undefined && !sameDirectory(realpathSync.native(at), canonical, path)) throw invalid()
    return LocalDirectory.from(canonical, at, undefined, this.fd !== undefined)
  }

  sync() {
    if (this.fd !== undefined) fsyncSync(this.fd)
  }
  close() {
    if (this.fd !== undefined) closeSync(this.fd)
  }
}

export function openSubdirectory(root: string, relative: string, create: boolean, identity?: Stats) {
  let dir = LocalDirectory.open(root, identity)
  try {
    for (const name of relative.split('/').filter((s) => s && s !== '.')) {
      const child = dir.child(name, create)
      dir.close()
      dir = child
    }
    return dir
  } catch (error) {
    dir.close()
    throw error
  }
}

// A separate, empty database gives native Windows/macOS advisory locks with crash cleanup
// using Node's built-in SQLite. No state or credentials are stored in the lock file.
export function tryLock(
  directory: LocalDirectory,
  root: string,
  purpose: 'migration' | 'write',
): (() => void) | null {
  if (directory.fd !== undefined) {
    const lock =
      purpose === 'migration'
        ? openRegular(directory.at('migration.lock'), constants.O_CREAT | constants.O_RDONLY)
        : directory.fd
    const release = () => {
      if (lock !== directory.fd) closeSync(lock)
    }
    const result = spawnSync('flock', ['-n', '3'], { stdio: ['ignore', 'ignore', 'ignore', lock] })
    if (result.status === 0) return release
    release()
    if (result.status === 1) return null
    throw new Error('Project lock unavailable')
  }
  const state = openSubdirectory(root, '.agent-office', true)
  try {
    const name = state.at(purpose + '.lock')
    try {
      closeSync(openSync(name, 'wx', 0o600))
    } catch (error) {
      if (!errno(error, 'EEXIST')) throw error
    }
    const lockFile = lstatSync(name)
    if (!lockFile.isFile() || lockFile.nlink !== 1) throw invalid()
    const { DatabaseSync }: typeof import('node:sqlite') = createRequire(import.meta.url)('node:sqlite')
    const db = new DatabaseSync(name)
    try {
      if (!sameFile(lstatSync(name), lockFile)) throw invalid()
      db.exec('BEGIN EXCLUSIVE')
      return () => db.close()
    } catch (error) {
      db.close()
      if ((error as { errcode?: number }).errcode === 5) return null
      throw error
    }
  } finally {
    state.close()
  }
}
