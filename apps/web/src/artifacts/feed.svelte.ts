import { untrack } from 'svelte'
import { api } from '../api'
import { artifactPath, type ArtifactList, type Card } from './cards'

// One lookup per conversation. Cancel obsolete results when a conversation,
// replay, login or privacy setting changes while the bridge is reading it.
export function artifactFeed(
  context: () => { roots: string; password: string; shared: boolean; revision: unknown },
) {
  let files = $state.raw<Card[]>([])
  let error = $state('')
  let retry = $state(0)
  let lastPolicy = ''
  let lastRoots = ''
  $effect(() => {
    const { roots, password, shared } = context()
    void retry
    const ids: string[] = JSON.parse(roots)
    const policy = JSON.stringify([password, shared])
    if (lastPolicy !== policy || roots !== lastRoots) {
      files = lastPolicy === policy ? untrack(() => files.filter(file => ids.includes(file.root))) : []
      lastPolicy = policy
      lastRoots = roots
      error = ''
    }
    if (!ids.length) return
    let current = true
    const timer = setTimeout(async () => {
      const pages = await Promise.allSettled(ids.map(async (root) => {
        const data = await api<ArtifactList>(artifactPath(root), 'GET', undefined, password)
        return data.artifacts.map(file => ({
          ...file,
          root,
          local: !!password && data.localActions && file.local,
          reveal: !!password && data.localActions && file.reveal,
        }))
      }))
      if (!current) return
      files = pages.flatMap(page => page.status === 'fulfilled' ? page.value : [])
      error = pages.some(page => page.status === 'rejected') ? '산출물 목록을 불러오지 못했습니다.' : ''
    }, 180)
    return () => {
      current = false
      clearTimeout(timer)
    }
  })
  return {
    get files() { return files },
    get error() { return error },
    retry() { retry++ },
  }
}
