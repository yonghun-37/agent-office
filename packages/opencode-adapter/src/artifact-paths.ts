import { object, string } from './protocol.js'

/** Only successful native mutations are evidence. Keep their destinations, never the supplied contents. */
export function mutationPaths(tool: string, input: unknown, metadata?: unknown): string[] {
  const args = object(input)
  if (tool === 'write' || tool === 'edit') {
    const path = string(args.path ?? args.filePath)
    return path && path.length <= 4096 ? [path] : []
  }
  if (tool !== 'patch' && tool !== 'apply_patch') return []
  const files = object(metadata).files
  if (Array.isArray(files) && files.length) {
    return files.map(object).flatMap((f) => {
      const path = string(f.movePath ?? f.file ?? f.filePath)
      return path && path.length <= 4096 && !['delete', 'deleted'].includes(String(f.type ?? f.status))
        ? [path]
        : []
    })
  }
  const patch = string(args.patchText ?? args.patch)
  if (!patch) return []
  const paths = new Set<string>()
  let previous = ''
  for (const line of patch.split(/\r?\n/)) {
    const header = /^\*\*\* (Add File|Update File|Move to|Delete File): (.{1,4096})$/.exec(line)
    if (!header) continue
    const [, kind, path] = header
    if (kind === 'Move to') paths.delete(previous)
    if (kind === 'Delete File') paths.delete(path)
    else paths.add(path)
    previous = path
  }
  return [...paths]
}
