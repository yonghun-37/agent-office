import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { launchBrowser, testDpr } from './browser.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { startDemo } from './demo.mjs'
import { motionMapping } from '@agent-office/world/scene'

test('animation mapping shows routes, live and historical tools, diagnostics, previews and saved overrides', { timeout: 150000 }, async (t) => {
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
    await page.screenshot({ path: join(shots, 'r46-' + name + '.png') })
  }
  await page.goto(demo.url + '/settings/activities')
  async function login() {
    await page.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
    await page.getByRole('button', { name: '로그인', exact: true }).click()
    await page.getByRole('heading', { name: '애니메이션', exact: true }).waitFor()
  }
  await login()
  assert.equal(new URL(page.url()).pathname, '/p/default/settings/animations')
  await page.getByRole('region', { name: '관리자 투어' }).getByRole('button', { name: '건너뛰기' }).click()
  const server = page.getByLabel('workflow 서버 기본 동작', { exact: true })
  const tool = name => page.getByLabel('workflow:' + name + ' 동작', { exact: true })
  const open = async () => {
    const toggle = page.getByRole('button', { name: 'workflow 도구 목록' })
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
  }
  await page.getByLabel('plant_clickhouse 서버 기본 동작', { exact: true }).waitFor()
  await open()
  await tool('catalog_search').waitFor()
  await tool('catalog_table').waitFor()
  assert.equal(await page.getByRole('textbox', { name: '규칙 1', exact: true }).isVisible(), false)
  const table = page.getByRole('table', { name: '매핑 표' })
  const row = name => table.getByRole('row').filter({ has: tool(name) })
  await row('catalog_table').getByText('추천 있음', { exact: true }).waitFor()
  await row('catalog_table').getByText('자기 자리', { exact: true }).waitFor()
  const builtIns = page.getByRole('button', { name: '기본 도구 목록' })
  await builtIns.focus()
  await page.keyboard.press('Enter')
  await table.getByRole('rowheader', { name: /파일 읽기.*read/ }).waitFor()
  await page.keyboard.press('Enter')
  await shot('tools-1440')
  await page.setViewportSize({ width: 1920, height: 1080 })
  assert.ok(await table.evaluate(el => el.scrollWidth <= el.parentElement.clientWidth + 1))
  await shot('tools-1920')
  await page.setViewportSize({ width: 1440, height: 900 })
  assert.ok(await table.evaluate(el => el.scrollWidth <= el.parentElement.clientWidth + 1))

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
  const catalogRoute = '자기 자리 → ' + suggested.world.items['resource-catalog'].label
  await row('catalog_table').getByText(catalogRoute, { exact: true }).waitFor()
  await row('catalog_table').getByText('정상', { exact: true }).waitFor()
  await page.getByRole('button', { name: '장소 기준', exact: true }).click()
  const catalogGroup = table.locator('tbody').filter({
    has: page.getByRole('rowheader', { name: new RegExp(suggested.world.items['resource-catalog'].label) }),
  })
  await catalogGroup.getByRole('row').filter({ has: tool('catalog_table') }).waitFor()
  await page.getByRole('button', { name: '장소 기준', exact: true }).click()
  for (const name of ['catalog_search', 'catalog_table']) {
    assert.equal(mapping(before, name).source, 'unassigned')
    assert.equal(mapping(suggested, name).card, 'catalog')
  }
  assert.equal(suggested.rules.length, before.rules.length + 2)
  // Clear the saved suggestions through the form before setting a common server default.
  await open()
  await server.selectOption('equipment')
  for (const name of ['catalog_search', 'catalog_table']) await tool(name).selectOption({ index: 0 })
  assert.match(await tool('catalog_search').locator('option:checked').innerText(), /서버 기본 따름/)
  await tool('catalog_table').selectOption('metrology')
  await page.getByRole('group', { name: '매핑 상태 필터' }).getByRole('button', { name: /장소 없음/ }).click()
  await row('catalog_table').getByText('장소 없음', { exact: true }).waitFor()
  await row('catalog_table').getByRole('button', { name: '장소 지정' }).click()
  await page.waitForFunction(() => document.activeElement?.id === 'motion-card-metrology')
  await page.getByRole('article', { name: '계측·분석', exact: true })
    .getByRole('link', { name: '변경 저장 후 공간 꾸미기' }).click()
  await page.getByText('계측·분석에 필요한 장소 · 계측 장비', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('카탈로그 분류').inputValue(), '동작 카드용')
  assert.equal(mapping(await saved(), 'catalog_table').card, 'metrology')
  await page.getByRole('navigation', { name: '설정 메뉴' }).getByRole('link', { name: '애니메이션' }).click()
  await open()
  await tool('catalog_table').selectOption('meeting')
  await save()
  const office = await saved()
  assert.equal(mapping(office, 'catalog_search').card, 'equipment')
  assert.equal(mapping(office, 'catalog_table').card, 'meeting')

  await page.reload()
  await login()
  await open()
  assert.equal(await tool('catalog_table').inputValue(), 'meeting')
  assert.equal(await tool('catalog_search').inputValue(), '')
  await row('catalog_table').getByText('정상', { exact: true }).waitFor()
  await row('catalog_table').getByRole('button', { name: 'workflow:catalog_table 미리보기' }).click()
  const rowPreview = page.getByRole('dialog', { name: 'workflow:catalog_table 미리보기' })
  await rowPreview.getByText('작업', { exact: true }).waitFor()
  await rowPreview.getByRole('button', { name: '닫기' }).click()

  await page.getByRole('heading', { name: '동작 카드 설정' }).evaluate(el => el.scrollIntoView({block:'start'}))
  const metrology = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '계측·분석' }) })
  await metrology.getByText(/장소 없음/).waitFor()
  assert.equal(await metrology.getByRole('link', { name: '공간 꾸미기' }).getAttribute('href'), '/p/default/settings/space?motionCard=metrology')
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

  // Simulate an OpenCode version with no registry while preserving the grouped tool statistics.
  await page.route('**/settings/runtime', async route => {
    const response = await route.fetch()
    const data = await response.json()
    await route.fulfill({ response, json: { ...data, registry: false, tools: [] } })
  })
  await page.route(/\/stats\?group=tool$/, route => route.fulfill({
    json: { rows: [{ server: 'workflow', tool: 'catalog_table' }] },
  }))
  await page.getByRole('button', { name: '목록 새로고침' }).click()
  await page.getByText(/OpenCode가 실시간 도구 목록을 제공하지 않아/).waitFor()
  await row('catalog_table').getByText('호출 기록', { exact: true }).waitFor()
  await tool('catalog_table').selectOption('document')
  const documentRoute = '자기 자리 → ' + office.world.items['resource-library'].label
  await row('catalog_table').getByText(documentRoute, { exact: true }).waitFor()
  await save()
  assert.equal(mapping(await saved(), 'catalog_table').card, 'document')
  await page.reload()
  await login()
  await open()
  assert.equal(await tool('catalog_table').inputValue(), 'document')
  await row('catalog_table').getByText(documentRoute, { exact: true }).waitFor()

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
