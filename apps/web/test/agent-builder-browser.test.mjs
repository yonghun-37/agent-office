import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { agentMarkdown } from '../../bridge/dist/agent-markdown.js'
import { launchBrowser, testDpr } from './browser.mjs'
import { startDemo } from './demo.mjs'

test('agent builder creates a skill and saves one-click skill and MCP assignments', { timeout: 120000 }, async t => {
  const demo = await startDemo('r48-builder', {
    settings: true, ephemeral: false,
    testPorts: { upstream: 9355, model: 9356, mcp: 9357, bridge: 9358 },
  })
  t.after(() => demo.close())
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 }, deviceScaleFactor: testDpr,
    reducedMotion: 'reduce', colorScheme: 'light',
  })
  const skillId = 'builder-yield-guide'
  const agentId = 'builder-worker'
  const server = 'plant_clickhouse'
  const button = name => page.getByRole('button', { name, exact: true })
  const link = name => page.getByRole('link', { name, exact: true })
  const auth = async () => {
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
    await dialog.getByRole('button', { name: '로그인', exact: true }).click()
    await button('로그아웃').waitFor()
  }
  await page.goto(demo.url + '/settings/skills')
  await auth()
  await button('새 스킬').click()
  await page.getByLabel('스킬 ID', { exact: true }).fill(skillId)
  await page.getByLabel('설명', { exact: true }).fill('Review yield notes')
  await page.getByLabel('Markdown 본문', { exact: true }).fill('# Verify the dataset before using it.')
  await button('스킬 저장').click()
  await page.getByText('스킬을 저장했습니다.', { exact: true }).waitFor()
  await page.waitForFunction(async id =>
    (await (await fetch('/api/settings/skills')).json()).some(skill => skill.id === id), skillId,
  )

  const runtime = await (await fetch(demo.url + '/api/settings/runtime')).json()
  const tools = runtime.tools.filter(tool => tool.server === server)
  assert.ok(tools.length > 0)
  const expected = 'MCP 1 · 도구 ' + (5 + tools.length) + ' · 스킬 1 · 위임 0'
  const summary = page.getByLabel('에이전트 권한 요약')
  const skill = page.getByRole('checkbox', { name: skillId, exact: true })
  const mcp = page.getByRole('checkbox', { name: server + ' 서버 허용', exact: true })

  await link('에이전트').click()
  await button('새 에이전트').click()
  await page.getByLabel('에이전트 ID', { exact: true }).fill(agentId)
  assert.equal(await skill.isChecked(), false)
  assert.equal(await mcp.isChecked(), false)
  await page.getByLabel('MCP 서버 검색').fill('clickhouse')
  await page.getByLabel('스킬 검색').fill('yield')
  await skill.check()
  await mcp.check()
  assert.equal((await summary.innerText()).trim(), expected)
  await button('에이전트 저장').click()
  await page.getByText('에이전트를 저장했습니다.', { exact: true }).waitFor()

  const markdown = await readFile(join(demo.project, '.opencode/agents', agentId + '.md'), 'utf8')
  const permissions = agentMarkdown(markdown).metadata.permissions
  assert.deepEqual(permissions.find(rule => rule.action === 'skill'), { action: 'skill', resource: skillId, effect: 'allow' })
  for (const tool of tools) {
    const action = (server + '_' + tool.tool).replace(/[^a-zA-Z0-9_-]/g, '_')
    assert.equal(permissions.find(rule => rule.action === action)?.effect, 'allow')
  }
  await page.reload()
  await auth()
  await skill.and(page.locator(':checked')).waitFor()
  assert.equal(await mcp.isChecked(), true)
  assert.equal((await summary.innerText()).trim(), expected)

  for (const [width, height, columns] of [[1440, 900, 2], [1920, 1080, 2], [390, 844, 1]]) {
    await page.setViewportSize({ width, height })
    await page.waitForFunction(count => {
      const columns = getComputedStyle(document.querySelector('.builder-columns')).gridTemplateColumns
      return columns.split(' ').length === count
    }, columns)
    assert.ok(await page.locator('.settings-content').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    assert.ok(await summary.evaluate(el => {
      const bounds = el.getBoundingClientRect()
      return bounds.top >= 0 && bounds.bottom <= window.innerHeight
    }))
  }
})
