import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { startDemo } from '../../../scripts/viewer-demo.mjs'

test('real OpenCode accepts lead write and edit in reports/*.html and rejects other writes', { timeout: 60000 }, async t => {
  const html = '<!doctype html><h1>수율</h1>'
  const inputs = new Map([
    ['write-report', { name: 'write', args: { path: 'reports/x.html', content: html } }],
    ['edit-report', { name: 'edit', args: { path: 'reports/x.html', oldString: '수율', newString: '품질' } }],
    ['write-outside', { name: 'write', args: { path: 'other.html', content: html } }],
    ['write-script', { name: 'write', args: { path: 'reports/x.sh', content: 'echo fixture' } }],
  ])
  const demo = await startDemo('report-permission-test', {
    ephemeral: true,
    upstreamOnly: true,
    selectTool(prompt, names) {
      return [...inputs].find(([id, tool]) => prompt.includes('R41 ' + id) && names.includes(tool.name))?.[1]
    },
  })
  t.after(() => demo.close())
  const { client, project } = demo
  async function attempt(id, expected) {
    const session = await client.create({ title: 'Report permission fixture', agent: 'cpkg-lead' })
    assert.equal(session.agent, 'cpkg-lead')
    await client.prompt(session.id, 'R41 ' + id)
    const tool = inputs.get(id)
    for (let i = 0; i < 100; i++) {
      const { data } = await client.messages(session.id)
      const result = data.flatMap(message => message.content ?? []).find(part =>
        part.type === 'tool' && part.name === tool.name &&
        ['completed', 'error'].includes(part.state?.status))
      if (result) {
        assert.equal(result.state.status, expected, JSON.stringify(result.state))
        return
      }
      await delay(100)
    }
    assert.fail('OpenCode did not complete ' + id)
  }
  await attempt('write-report', 'completed')
  assert.equal(await readFile(join(project, 'reports/x.html'), 'utf8'), html)
  await attempt('edit-report', 'completed')
  assert.equal(await readFile(join(project, 'reports/x.html'), 'utf8'), html.replace('수율', '품질'))
  await attempt('write-outside', 'error')
  await attempt('write-script', 'error')
  await assert.rejects(readFile(join(project, 'other.html')), { code: 'ENOENT' })
  await assert.rejects(readFile(join(project, 'reports/x.sh')), { code: 'ENOENT' })
})
