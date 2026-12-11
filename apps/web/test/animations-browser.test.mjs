import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { launchBrowser, testDpr } from './browser.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { startDemo } from './demo.mjs'
import { motionMapping } from '@agent-office/world/scene'

test('animation settings list uncalled MCP tools, suggest cards, inherit, override and preview in the office', { timeout: 150000 }, async (t) => {
  const demo = await startDemo('animation-test', { settings: true })
  t.after(() => demo.close())
  // A new server with two tools and no matching legacy rule.
  const config = join(demo.project, 'opencode.jsonc')
  const current = JSON.parse((await readFile(config, 'utf8')).replace(/^\/\/[^\n]*\n/, ''))
  current.mcp.servers.workflow = { type: 'remote', oauth: false, url: demo.mcpUrl + '/catalog/mcp' }
  await writeFile(config, JSON.stringify(current))
  assert.equal((await demo.reload()).status, 204)
  // Reload acknowledges the config before the MCP handshake and observer registration finish.
  let tools = []
  for (let i = 0; i < 40; i++) {
    const res = await fetch(demo.url + '/api/settings/runtime')
    if (res.ok) tools = (await res.json()).tools.filter(tool => tool.server === 'workflow')
    if (tools.length === 2) break
    await delay(250)
  }
  assert.deepEqual(tools.map(tool => tool.tool).sort(), ['catalog_search', 'catalog_table'])
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: testDpr, colorScheme: 'light' })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const shots = process.env.AGENT_OFFICE_ANIMATION_SCREENSHOTS
  async function shot(name) {
    if (!shots) return
    await mkdir(shots, { recursive: true })
    await page.screenshot({ path: join(shots, 'r18-' + name + '.png') })
  }
  await page.goto(demo.url + '/settings/activities')
  await page.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
  await page.getByRole('button', { name: '로그인', exact: true }).click()
  await page.getByRole('heading', { name: '애니메이션', exact: true }).waitFor()
  assert.equal(new URL(page.url()).pathname, '/p/default/settings/animations')
  await page.getByRole('region', { name: '관리자 투어' }).getByRole('button', { name: '건너뛰기' }).click()
  const server = page.getByLabel('workflow 서버 기본 모션', { exact: true })
  const tool = name => page.getByLabel('workflow:' + name + ' 모션', { exact: true })
  const open = async () => {
    const toggle = page.getByRole('button', { name: 'workflow 도구 목록' })
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
  }
  await page.getByLabel('plant_clickhouse 서버 기본 모션', { exact: true }).waitFor()
  await open()
  await tool('catalog_search').waitFor()
  await tool('catalog_table').waitFor()
  assert.equal(await page.getByRole('textbox', { name: '규칙 1', exact: true }).isVisible(), false)
  await shot('tools')

  const save = async () => {
    await page.getByRole('button', { name: '변경 저장', exact: true }).click()
    await page.getByText('저장했습니다.', { exact: true }).waitFor()
  }
  const saved = async () => (await fetch(demo.url + '/api/office')).json()
  const mapping = (office, name) => motionMapping(office, { server: 'workflow', tool: name, description: '' })
  const before = await saved()
  await page.getByRole('button', { name: '추천 모두 적용' }).click()
  await save()
  const suggested = await saved()
  for (const name of ['catalog_search', 'catalog_table']) {
    assert.equal(mapping(before, name).source, 'unassigned')
    assert.equal(mapping(suggested, name).card, 'catalog')
  }
  assert.equal(suggested.rules.length, before.rules.length + 2)
  // Clear the saved suggestions through the form before setting a common server default.
  await open()
  await server.selectOption('equipment')
  for (const name of ['catalog_search', 'catalog_table']) await tool(name).selectOption({ index: 0 })
  await tool('catalog_table').selectOption('meeting')
  await save()
  const office = await saved()
  assert.equal(mapping(office, 'catalog_search').card, 'equipment')
  assert.equal(mapping(office, 'catalog_table').card, 'meeting')

  await page.getByRole('heading', { name: '모션 카드' }).evaluate(el => el.scrollIntoView({block:'start'}))
  const metrology = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '계측·분석' }) })
  await metrology.getByText('장소 없음 → 자기 자리에서 작업').waitFor()
  assert.equal(await metrology.getByRole('link', { name: '공간 꾸미기' }).getAttribute('href'), '/p/default/settings/space')
  await shot('cards')
  await page.getByRole('button', { name: '자리에서 작업 미리보기', exact: true }).click()
  const preview = page.getByRole('dialog', { name: '자리에서 작업 미리보기' })
  await preview.locator('canvas').waitFor()
  await preview.getByText('작업', { exact: true }).waitFor()
  await shot('preview')
  await preview.getByRole('button', { name: '닫기' }).click()
  await page.getByRole('button', { name: '데이터 조회 미리보기' }).click()
  const queryPreview = page.getByRole('dialog', { name: '데이터 조회 미리보기' })
  await queryPreview.getByText('작업', { exact: true }).waitFor()
  const destination = queryPreview.locator('header p')
  const deskLabel = await destination.innerText()
  await queryPreview.getByLabel('조회 단계').selectOption('terminal')
  await destination.filter({ hasText: office.world.items['instrument-terminal'].label }).waitFor()
  await queryPreview.getByLabel('조회 단계').selectOption('machine')
  await page.waitForFunction(([desk, terminal]) => {
    const text = document.querySelector('dialog[open] header p')?.textContent
    return text && text !== desk && !text.includes(terminal)
  }, [deskLabel, office.world.items['instrument-terminal'].label])
  if (process.env.AGENT_OFFICE_R30_SCREENSHOTS)
    await page.screenshot({ path: join(process.env.AGENT_OFFICE_R30_SCREENSHOTS, 'r30-preview.png') })
  await queryPreview.getByRole('button', { name: '닫기' }).click()
  assert.deepEqual((await saved()).rules, office.rules)

  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await tool('catalog_table').selectOption('document')
  await save()
  assert.equal(mapping(await saved(), 'catalog_table').card, 'document')
  await server.evaluate(el => el.closest('.server-row').scrollIntoView({ block: 'start' }))
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot('mobile')
  await page.setViewportSize({ width: 1440, height: 900 })

  await page.getByText('고급', { exact: true }).click()
  await page.getByLabel('팹으로 이동할 조회 횟수').fill('4')
  await page.getByLabel('복귀까지 대기(초)').fill('45')
  const pattern = page.getByRole('textbox', { name: '규칙 1', exact: true })
  await pattern.fill('workflow:catalog_*')
  await page.getByText('결과 모션', { exact: true }).first().click()
  await page.getByLabel('규칙 1 오류 모션', { exact: true }).fill('shake_no')
  await save()
  const advanced = (await saved()).rules[0]
  assert.deepEqual((await saved()).display.shortQueries, { calls: 4, idleSeconds: 45 })
  assert.equal(advanced.match, 'workflow:catalog_*')
  assert.equal(advanced.motions.error, 'shake_no')

  assert.deepEqual(errors, [])
})
