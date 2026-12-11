import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { toolSwitchEffect, nativePermissionAction } from '@agent-office/opencode-adapter/permissions'
import { agentMarkdown } from '../../bridge/dist/agent-markdown.js'
import { launchBrowser, testDpr } from './browser.mjs'
import { startDemo } from './demo.mjs'

test('registry skill attaches to an agent and global MCP disable removes the server from its picker', { timeout: 120000 }, async t => {
  const demo = await startDemo('r54-capabilities', {
    settings: true, partTeams: true, ephemeral: false,
    testPorts: { upstream: 9420, model: 9421, mcp: 9422, bridge: 9423 },
  })
  t.after(() => demo.close())
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 }, deviceScaleFactor: testDpr,
    reducedMotion: 'reduce', colorScheme: 'light',
  })
  await page.addInitScript(() => {
    for (const kind of ['viewer', 'admin']) localStorage.setItem('agent-office:tour:' + kind, 'done')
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
  const shots = process.env.AGENT_OFFICE_R54_SCREENSHOTS
  const shot = async name => {
    if (!shots) return
    await mkdir(shots, { recursive: true })
    await page.screenshot({ path: join(shots, name + '.png') })
  }
  await page.goto(demo.url + '/settings/capabilities?tab=skills')
  await auth()
  await page.locator('summary.cap-add').click()
  await button('새 스킬').click()
  await page.getByLabel('스킬 ID', { exact: true }).fill(skillId)
  await page.getByLabel('설명', { exact: true }).fill('수율 자료를 사용하기 전에 로트와 집계 기준을 확인합니다.')
  await page.getByLabel('Markdown 본문', { exact: true }).fill('# 수율 점검\n검증된 데이터만 사용하세요.')
  await button('미리보기').click()
  await page.getByRole('heading', { name: '수율 점검', exact: true }).waitFor()
  await button('스킬 저장').click()
  await page.getByText('스킬을 저장했습니다.', { exact: true }).waitFor()
  await page.getByRole('switch', { name: skillId + ' 사용' }).waitFor()
  await button('닫기').click()
  await shot('result-skills-1440')

  await page.waitForFunction(async server => {
    const runtime = await (await fetch('/api/settings/runtime')).json()
    return runtime.tools.some(tool => tool.server === server && tool.source === 'live')
  }, server)
  const runtime = await (await fetch(demo.url + '/api/settings/runtime')).json()
  const tools = runtime.tools.filter(tool => tool.server === server && tool.source === 'live')
  assert.ok(tools.length > 0)
  const summary = page.getByLabel('에이전트 권한 요약')
  const skill = page.getByRole('switch', { name: skillId, exact: true })
  const mcp = page.getByRole('switch', { name: server, exact: true })

  await link('에이전트').click()
  await button('새 에이전트').click()
  await button('빈 에이전트').click()
  await page.getByLabel('에이전트 ID', { exact: true }).fill(agentId)
  await button('MCP 추가').click()
  await page.getByLabel('MCP 검색').fill('clickhouse')
  await button('스킬 추가').click()
  await page.getByLabel('스킬 검색').fill('yield')
  await skill.click()
  await mcp.click()
  await shot('result-agent-picker-1440')
  await button('에이전트 저장').click()
  await page.getByText('에이전트를 저장했습니다.', { exact: true }).waitFor()
  const markdown = await readFile(join(demo.project, '.opencode/agents', agentId + '.md'), 'utf8')
  const { permissions } = agentMarkdown(markdown).metadata
  assert.deepEqual(permissions.find(rule => rule.action === 'skill'), { action: 'skill', resource: skillId, effect: 'allow' })
  for (const tool of tools)
    assert.equal(permissions.find(rule => rule.action === nativePermissionAction(tool))?.effect, toolSwitchEffect(tool))

  await page.reload()
  await auth()
  await page.getByLabel('스킬 할당').getByText(skillId, { exact: true }).waitFor()
  await page.getByLabel('MCP 할당').getByText(server, { exact: true }).waitFor()
  for (const [width, height, columns] of [[1440, 900, 2], [1920, 1080, 2], [390, 844, 1]]) {
    await page.setViewportSize({ width, height })
    await page.waitForFunction(count =>
      getComputedStyle(document.querySelector('.builder-columns')).gridTemplateColumns.split(' ').length === count, columns)
    assert.ok(await page.locator('.settings-content').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    assert.ok(await summary.evaluate(el => {
      const bounds = el.getBoundingClientRect()
      return bounds.top >= 0 && bounds.bottom <= window.innerHeight
    }))
    if (width !== 390) await shot('result-agents-' + width)
  }
  await page.setViewportSize({ width: 1920, height: 1080 })
  await link('통합 도구').click()
  await button(server).click()
  await page.getByRole('switch', { name: tools[0].tool + ' 사용', exact: true }).waitFor()
  await shot('result-mcp-1920')
  await link('도구').click()
  await page.getByRole('switch', { name: 'read 사용' }).waitFor()
  await shot('result-tools-1920')
  await link('MCP 서버').click()
  const global = page.getByRole('switch', { name: server + ' 사용', exact: true })
  await global.click()
  await page.getByRole('switch', { name: server + ' 사용', checked: false }).waitFor()
  await t.waitFor(async () => {
    assert.ok(!(await demo.client.mcp()).some(row => row.name === server && row.status.status === 'connected'))
  }, { timeout: 15000 })
  await link('에이전트').click()
  await page.locator('[data-actor="agent/' + agentId + '"]').click()
  await button('MCP 추가').click()
  await page.getByLabel('MCP 검색').fill('clickhouse')
  await page.getByText('검색 결과가 없습니다.', { exact: true }).waitFor()
  assert.equal(await mcp.count(), 0)
  assert.equal(await readFile(join(demo.project, '.opencode/agents', agentId + '.md'), 'utf8'), markdown)

  await link('라우팅').click()
  await page.getByRole('radio', { name: '팀 리더 배분', exact: true }).waitFor()
  assert.equal(await button('팀 리더 만들기').count(), 0)
  assert.equal(await button('에이전트 저장').count(), 0)
  assert.ok(await link('에이전트 편집 →').isVisible())
  await page.getByLabel('예시 질문').fill('HBM 수율을 알려줘')
  await shot('result-routing-1920')
  await page.setViewportSize({ width: 1440, height: 900 })
  await shot('result-routing-1440')
})
