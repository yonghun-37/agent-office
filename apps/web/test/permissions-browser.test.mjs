import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { editJson, parseConfig } from '@agent-office/opencode-adapter/files'
import { launchBrowser, testDpr } from './browser.mjs'
import { startDemo } from './demo.mjs'

test(
  'agent levels govern real OpenCode write and shell calls and require admin reauthentication',
  { timeout: 120000 },
  async (t) => {
    const demo = await startDemo('r6-test-admin', {
      settings: true,
      selectTool(prompt) {
        if (prompt.includes('R6-WRITE'))
          return { name: 'write', args: { path: 'r6-write.txt', content: 'written' } }
        if (prompt.includes('R6-LOOKUP')) return { name: 'catalog_catalog_search', args: { query: 'yield' } }
        if (prompt.includes('R6-RM')) return { name: 'shell', args: { command: 'rm r6-removable.txt' } }
      },
    })
    t.after(() => demo.close())
    const configPath = join(demo.project, 'opencode.jsonc')
    await writeFile(
      configPath,
      editJson(await readFile(configPath, 'utf8'), ['mcp', 'servers', 'catalog'], {
        type: 'remote',
        oauth: false,
        url: demo.mcpUrl + '/catalog/mcp',
      }),
    )
    assert.equal((await demo.reload()).status, 204)
    const browser = await launchBrowser()
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: testDpr, reducedMotion: 'reduce' })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const native = async (prompt, agent = 'office-analyst') => {
      const session = await demo.client.create({ agent })
      await demo.client.prompt(session.id, prompt)
      for (let i = 0; i < 100; i++) {
        const { data } = await demo.client.messages(session.id)
        const calls = data.flatMap((m) => m.content ?? []).filter((p) => p.type === 'tool')
        if (calls.some((p) => ['error', 'completed', 'failed', 'succeeded'].includes(p.state?.status)))
          return calls
        await delay(100)
      }
      assert.fail('OpenCode did not record the tool call for ' + prompt)
    }
    const save = async () => {
      await Promise.all([
        page.waitForResponse(
          (r) => new URL(r.url()).pathname === '/api/projects/default/native/agents/office-analyst' && r.request().method() === 'PUT' && r.ok(),
        ),
        button('에이전트 저장').click(),
      ])
      await page.getByText('에이전트를 저장했습니다.', { exact: true }).waitFor()
      assert.equal((await demo.reload()).status, 204)
    }
    const snapshot = await (await fetch(demo.url + '/api/snapshot')).json()
    t.diagnostic('OpenCode ' + snapshot.capabilities.version)
    await page.goto(demo.url + '/settings/agents')
    await page.waitForFunction(async () => {
      const registry = await (await fetch('/api/settings/runtime')).json()
      return registry.tools.some((t) => t.server === 'catalog' && t.tool === 'catalog_search')
    })
    const login = page.getByRole('dialog')
    await login.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
    await login.getByRole('button', { name: '로그인', exact: true }).click()
    await page.locator('[data-actor="agent/office-analyst"]').click()
    await button('권한').click()
    await page.getByText('사용자 지정', { exact: true }).waitFor()
    await button('읽기 전용').click()
    await save()
    const [lookup] = await native('R6-LOOKUP')
    assert.equal(lookup.name, 'catalog_catalog_search')
    assert.equal(lookup.state.status, 'completed', JSON.stringify(lookup.state))
    assert.match(JSON.stringify(lookup.state), /yield_summary/)
    const read = await native('R6-WRITE')
    t.diagnostic('OpenCode read-only write: ' + JSON.stringify(read).slice(0, 1200))
    assert.equal(read[0].name, 'write')
    assert.equal(read[0].state.status, 'error')
    assert.match(read[0].state.error.message, /No tool named "write" is currently available|denied/i)
    await assert.rejects(readFile(join(demo.project, 'r6-write.txt')), { code: 'ENOENT' })

    await writeFile(join(demo.project, 'r6-removable.txt'), 'keep')
    await button('작업').click()
    await save()
    const work = await native('R6-RM')
    t.diagnostic('OpenCode work shell: ' + JSON.stringify(work).slice(0, 1200))
    assert.equal(work[0].name, 'shell')
    assert.equal(work[0].state.error.type, 'permission.rejected')
    assert.equal(await readFile(join(demo.project, 'r6-removable.txt'), 'utf8'), 'keep')

    await button('전체(삭제 포함)').click()
    const confirm = page.getByRole('dialog', { name: '전체 권한 확인' })
    await confirm.getByLabel('관리자 비밀번호').fill('incorrect')
    await confirm.getByRole('button', { name: '확인' }).click()
    await confirm.getByRole('alert').filter({ hasText: '비밀번호' }).waitFor()
    await confirm.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
    await confirm.getByRole('button', { name: '확인' }).click()
    await confirm.waitFor({ state: 'hidden' })
    await save()
    await native('R6-WRITE')
    assert.equal(await readFile(join(demo.project, 'r6-write.txt'), 'utf8'), 'written')
    await native('R6-RM')
    await assert.rejects(readFile(join(demo.project, 'r6-removable.txt')), { code: 'ENOENT' })
    const shots = process.env.AGENT_OFFICE_R6_SCREENSHOTS
    if (shots) {
      await mkdir(shots, { recursive: true })
      for (const [theme, switchTheme] of [
        ['light', '밝은 화면'],
        ['dark', '어두운 화면'],
      ]) {
        if (await button(switchTheme).isVisible()) await button(switchTheme).click()
        await page.screenshot({ path: join(shots, 'agent-permissions-' + theme + '.png') })
      }
    }
    await page.getByRole('link', { name: '권한', exact: true }).click()
    await button('작업').click()
    await button('권한 저장').click()
    await page.getByText('권한을 저장했습니다.', { exact: true }).waitFor()
    await button('원본 다시 불러오기').click()
    await page.locator('button[aria-label="작업"][aria-pressed="true"]').waitFor()
    await button('전체(삭제 포함)').click()
    await confirm.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
    await confirm.getByRole('button', { name: '확인' }).click()
    await confirm.waitFor({ state: 'hidden' })
    const saved = page.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/projects/default/native/config' && r.request().method() === 'PUT' && r.ok(),
    )
    await button('권한 저장').click()
    await saved
    const config = parseConfig(await readFile(join(demo.project, 'opencode.jsonc'), 'utf8'))
    assert.deepEqual(config.permissions, [{ action: '*', resource: '*', effect: 'allow' }])
    assert.equal((await demo.reload()).status, 204)
    await native('R6-LOOKUP', 'build')
    await page.waitForFunction(async () => {
      const { scene } = await (await fetch('/api/snapshot')).json()
      return scene.assignments.some(job => job.actor === 'agent/build' && job.status === 'succeeded')
    })
    await page.getByRole('link', { name: '에이전트', exact: true }).click()
    const rows = page.locator('.r-list [data-actor]')
    await rows.first().waitFor()
    assert.deepEqual(await rows.evaluateAll(buttons => buttons.map(b => b.dataset.actor).sort()),
      ['agent/office-analyst', 'agent/office-researcher'])
    const floor = await (await fetch(demo.url + '/api/office')).json()
    assert.ok(!Object.values(floor.world.items).some(item => item.deskOwner === 'agent/build'))

  },
)
