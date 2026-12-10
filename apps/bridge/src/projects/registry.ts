import { randomUUID } from 'node:crypto'
import { mkdirSync, realpathSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import {
  ProjectFiles,
  canonicalPath,
  sameDirectory,
  isAbsoluteDirectory,
} from '@agent-office/opencode-adapter/files'
import { HttpError, object, string } from '../transport.js'

export function privateDirectory(path: string): string {
  try {
    if (!sameDirectory(realpathSync.native(path), canonicalPath(path)))
      throw new Error('Invalid bridge state directory')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    const parent = dirname(path)
    if (parent === path) throw e
    privateDirectory(parent)
    try {
      mkdirSync(path, { mode: 0o700 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    if (!sameDirectory(realpathSync.native(path), canonicalPath(path)))
      throw new Error('Invalid bridge state directory')
  }
  return path
}

export interface Project {
  id: string
  name: string
  url: string
  project?: string
  username?: string
  password?: string
  managed?: true
}
interface Entry extends Omit<Project, 'password'> {
  secret?: string
}
const filename = '.agent-office/projects.json'
const secretDir = '.agent-office/secrets/'
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/

export function serverUrl(input: string) {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new HttpError(422, 'opencode 서버 주소를 확인하세요.')
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new HttpError(422, '인증 정보나 쿼리 없는 HTTP(S) 서버 주소를 입력하세요.')
  return url.href.replace(/\/+$/, '')
}

export function projectName(input: unknown, fallback: string) {
  // Native directory names can exceed the limit for a manually entered display name.
  return !input || input === fallback ? fallback : string(input, 120).trim()
}

export function parseProject(input: unknown, id: string = randomUUID()): Project {
  const data = object(input)
  const url = serverUrl(string(data.url, 2048))
  const project = data.project ? string(data.project, 4096) : undefined
  if (project && !isAbsoluteDirectory(project))
    throw new HttpError(422, '로컬 프로젝트의 절대 경로를 입력하세요.')
  return {
    id,
    name: projectName(data.name, (project && basename(project)) || new URL(url).host),
    url,
    ...(project && { project: canonicalPath(project) }),
    ...(!!data.username && { username: string(data.username, 256) }),
    ...(!!data.password && { password: string(data.password, 4096) }),
  }
}

export class ProjectRegistry {
  private files: ProjectFiles
  private entries: Entry[]
  private etag: string
  constructor(root: string) {
    this.files = new ProjectFiles(root)
    const document = this.files.read(filename)
    this.etag = document.etag
    const saved: unknown = document.text === null ? [] : JSON.parse(document.text)
    if (!Array.isArray(saved)) throw new Error('Invalid project registry')
    this.entries = saved.map((value) => {
      const { id, secret, ...rest } = object(value)
      if (
        typeof id !== 'string' ||
        !uuid.test(id) ||
        (secret !== undefined && (typeof secret !== 'string' || !uuid.test(secret)))
      )
        throw new Error('Invalid project registry entry')
      const { password: _, ...entry } = parseProject(rest, id)
      if (rest.managed === true && (!entry.project || !secret)) throw new Error('Invalid managed project')
      return { ...entry, ...(rest.managed === true && { managed: true as const }), secret }
    })
  }
  has(id: string) {
    return this.entries.some((entry) => entry.id === id)
  }
  list(): Project[] {
    return this.entries.map(({ secret, ...entry }) => {
      if (!secret) return { ...entry }
      const password = this.files.read(secretDir + secret).text
      if (password === null) throw new Error('Missing upstream credential')
      return { ...entry, password }
    })
  }
  private save(entries: Entry[]) {
    this.etag = this.files.write(filename, this.etag, JSON.stringify(entries, null, 2) + '\n').etag
    this.entries = entries
  }
  add({ password, ...project }: Project) {
    const secret = password ? randomUUID() : undefined
    const doc = secret && password ? this.files.write(secretDir + secret, '"missing"', password) : undefined
    try {
      this.save([...this.entries, { ...project, secret }])
    } catch (e) {
      if (secret && doc) this.files.remove(secretDir + secret, doc.etag)
      throw e
    }
  }
  remove(id: string) {
    const entry = this.entries.find((item) => item.id === id)
    if (!entry) throw new HttpError(404, '프로젝트를 찾을 수 없습니다.')
    this.save(this.entries.filter((item) => item !== entry))
    if (entry.secret) {
      const path = secretDir + entry.secret
      this.files.remove(path, this.files.read(path).etag)
    }
  }
}
