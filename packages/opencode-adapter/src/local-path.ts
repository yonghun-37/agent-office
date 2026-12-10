import path from 'node:path'

// Native locations received over HTTP can belong to a different OS than the bridge.
export function locationPaths(directory: string) {
  return /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i.test(directory) ? path.win32 : path.posix
}

export function directoryKey(directory: string) {
  if (locationPaths(directory) === path.win32)
    return path.win32.normalize(directory).replace(/\\$/, '').toLowerCase()
  return directory
}

export function sameDirectory(a: unknown, b: unknown, api?: path.PlatformPath): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  return api ? api.relative(a, b) === '' : directoryKey(a) === directoryKey(b)
}

export function isWithin(root: string, child: string, api = path) {
  const name = api.relative(root, child)
  return !!name && name !== '..' && !name.startsWith('..' + api.sep) && !api.isAbsolute(name)
}

export function isAbsoluteDirectory(input: string, api = path) {
  if (!api.isAbsolute(input) || input.includes('\0')) return false
  if (api.sep !== '\\') return true
  return /^(?:[a-z]:[\\/]|[\\/]{2}(?![?.][\\/])[^\\/]+[\\/][^\\/]+)/i.test(input)
}
