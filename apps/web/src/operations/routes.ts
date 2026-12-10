export function projectId() {
  return location.pathname.match(/^\/p\/([\w-]+)(?:\/|$)/)?.[1] ?? 'default'
}
export function currentPath() {
  const pathname = location.pathname.replace(/^\/p\/[\w-]+(?:\/|$)/, '/')
  const oldAppearance = /^\/settings\/avatars\/?$/.test(pathname)
  const path = (oldAppearance ? '/settings/agents' : pathname) + location.search
  const url = projectLink(path) + (oldAppearance ? '#appearance' : location.hash)
  if (url !== location.pathname + location.search + location.hash)
    history.replaceState(history.state, '', url)
  return path
}
export function projectLink(path: string, id = projectId()) {
  return '/p/' + encodeURIComponent(id) + path
}
export function apiUrl(path: string) {
  if (path === 'projects' || /^projects\/[\w-]+$/.test(path)) return '/api/' + path
  return '/api/projects/' + projectId() + '/' + path
}
export function replayPath(session: string, lot?: string, at?: number) {
  const params = new URLSearchParams()
  if (lot) params.set('lot', lot)
  if (at !== undefined) params.set('time', String(at))
  return '/replay/' + encodeURIComponent(session) + (params.size ? '?' + params : '')
}
export function day(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}
export type Project = {
  id: string
  name: string
  editable: boolean
  url?: string
  project?: string
  username?: string
  hasPassword?: boolean
}
export type Marker = { equipment: string; server: string; tool: string; failureRate: number }
