import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import askGuard from './office-ask-guard.ts'

test('delegation starts a fresh investigation for this question', async () => {
  const hooks = await askGuard({ directory: tmpdir() })
  const before = args => hooks['tool.execute.before']({ tool: 'task' }, { args })
  const task = { subagent_type: 'office-researcher', prompt: '표본 수를 확인해 주세요.' }
  await before(task)
  for (const extra of [{ task_id: 'existing-session' }, { background: true }, { prompt: '자료 @records.csv 확인' },
    { prompt: '@office-analyst' }]) {
    await assert.rejects(before({ ...task, ...extra }))
  }
})

test('file tools stay inside the approved directory, including symlink targets', async t => {
  const base = await mkdtemp(join(tmpdir(), 'office-ask-test-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const directory = join(base, 'workspace')
  await mkdir(directory)
  await writeFile(join(directory, 'measurements.csv'), 'count\n3\n')
  await symlink(base, join(directory, 'external'))
  const hooks = await askGuard({ directory })
  const before = (tool, args) => hooks['tool.execute.before']({ tool }, { args })
  await before('read', { filePath: 'measurements.csv' })
  for (const tool of ['read', 'grep', 'glob', 'list']) {
    const path = tool === 'read' ? 'filePath' : 'path'
    for (const requested of ['external', base, '..']) {
      await assert.rejects(before(tool, { [path]: requested }))
    }
    await before(tool, { [path]: directory })
  }
})
