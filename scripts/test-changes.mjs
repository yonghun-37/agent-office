import { execFileSync } from 'node:child_process'

const adapter = 'packages/opencode-adapter'
const world = 'packages/world'
const scene = 'packages/scene'
const bridge = 'apps/bridge'
const web = 'apps/web'
const demo = 'opencode/demo'
const affected = new Map([
  [adapter, [adapter, world, scene, bridge, web]],
  [world, [world, scene, bridge, web]],
  [scene, [scene, web]],
  [bridge, [bridge, web]],
  [web, [web]],
  [demo, [demo, adapter, bridge, web]],
])

export function selectChangedTests(root, files) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  let changes
  try {
    const base = git('merge-base', 'HEAD', 'main').trim()
    changes = new Set([
      ...git('diff', '--name-only', '--no-renames', '-z', base, '--').split('\0'),
      ...git('ls-files', '--others', '--exclude-standard', '-z').split('\0'),
    ].filter(Boolean))
  } catch {
    return { reason: 'Git could not compare the worktree with main' }
  }
  if (!changes.size) return { reason: 'No changes found' }

  const selected = new Set()
  for (const path of changes) {
    if (files.includes(path)) {
      selected.add(path)
      continue
    }
    const workspace = [...affected.keys()].find(dir => path.startsWith(dir + '/'))
    if (!workspace) return { reason: `No test mapping for ${path}` }
    const scopes = path.startsWith(workspace + '/test/') ? [workspace] : affected.get(workspace)
    for (const file of files) if (scopes.some(dir => file.startsWith(dir + '/'))) selected.add(file)
  }
  return { files: files.filter(file => selected.has(file)) }
}
