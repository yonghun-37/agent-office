import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import askGuard from './office-ask-guard.ts'

async function beforeTool(directory, grep) {
  let before
  await askGuard.setup({
    location: { directory },
    mcp: { transform: async fn => fn({ list: () => [['plant_catalog', {}]] }) },
    agent: { get: async () => ({ data: {
      permissions: ['office-researcher', 'quality-checker'].map(resource =>
        ({ action: 'subagent', resource, effect: 'allow' })) } }) },
    tool: { transform: async fn => fn({ update: (id, apply) => { if (grep && id === 'grep') apply(grep) } }),
      list: async () => [{ id: 'plant_catalog_catalog_search', options: { namespace: 'plant_catalog' } }],
      hook: async (name, fn) => { assert.equal(name, 'execute.before'); before = fn } },
  })
  return (tool, input) => before({ tool, input, sessionID: 'ses_test', agent: 'office-analyst',
    messageID: 'msg_test', id: 'call_test' })
}

test('the dedicated Ask server denies shell and file mutation before execution', async () => {
  const before = await beforeTool(tmpdir())
  for (const tool of ['shell', 'bash', 'write', 'edit', 'patch', 'custom_runner']) {
    await assert.rejects(before(tool, {}), /읽기 전용/)
  }
  await before('plant_catalog_catalog_search', { query: 'yield' })
})

test('a v2 delegation starts a fresh background session with the approved investigator and model', async () => {
  const before = await beforeTool(tmpdir())
  const task = { agent: 'office-researcher', description: '표본 확인', prompt: '기간별 표본을 확인해 주세요.' }
  await before('subagent', task)
  await before('subagent', { ...task, agent: 'quality-checker' })
  await before('subagent', { ...task, model: '', sessionID: '' })
  for (const extra of [{ sessionID: 'ses_existing' }, { model: 'external/model' },
    { agent: 'build' }, { prompt: '자료 @records.csv 확인' }]) {
    await assert.rejects(before('subagent', { ...task, ...extra }))
  }
})

test('v2 read, glob and grep stay inside the approved directory, including symlink targets', async t => {
  const base = await mkdtemp(join(tmpdir(), 'office-ask-test-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const directory = join(base, 'workspace')
  await mkdir(directory)
  await writeFile(join(directory, 'measurements.csv'), 'count\n3\n')
  await symlink(base, join(directory, 'external'))
  const before = await beforeTool(directory)
  await before('read', { path: 'measurements.csv' })
  for (const tool of ['read', 'glob', 'grep']) {
    for (const path of ['external', base, '..', '~/elsewhere', 'skill://private/data']) {
      await assert.rejects(before(tool, { path }))
    }
    await before(tool, { path: directory })
  }
  await before('grep', { pattern: 'count' })
  await assert.rejects(before('read', { filePath: 'measurements.csv' }))
})


test('protected paths and grep previews remain private in each selected workspace', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'office-guard-workspace-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await mkdir(join(directory, '.agent-office'))
  await mkdir(join(directory, 'public'))
  await symlink(join(directory, '.agent-office'), join(directory, 'alias'))
  const grep = { execute: async () => ({ output: [{ entry: { path: '.agent-office/private.txt' } }] }) }
  const before = await beforeTool(directory, grep)
  await assert.rejects(before('read', { path: 'alias' }))
  await assert.rejects(grep.execute({}, {}), /보호된 파일/)
  await before('grep', { path: 'public' })
})
