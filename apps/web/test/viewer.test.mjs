import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { launchBrowser, testDpr } from './browser.mjs'
import { lineQuery, startDemo } from './demo.mjs'

const shots = process.env.AGENT_OFFICE_SCREENSHOTS
const chatShots = process.env.AGENT_OFFICE_R12_SCREENSHOTS
async function shot(page, name, folder = shots) {
  if (!folder) return
  await mkdir(folder, { recursive: true })
  await page.screenshot({ path: join(folder, name + '.png'), scale: 'css' })
}
async function locate(page, id) {
  await page.getByRole('button', { name: '사람 또는 장소 선택' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox').selectOption(id)
  await dialog.getByRole('button', { name: '위치 보기' }).click()
}
async function login(page, password) {
  const d = page.getByRole('dialog')
  await d.getByLabel('관리자 비밀번호').fill(password)
  await d.getByRole('button', { name: '로그인', exact: true }).click()
  await d.waitFor({ state: 'hidden' })
}
test('real OpenCode viewer', { timeout: 360000 }, async (t) => {
  const demo = await startDemo('viewer-test-password', { selectTool: lineQuery, toolDelayMs: 2000 })
  t.after(() => demo.close())
  const status = await (await fetch(demo.url + '/api/snapshot')).json()
  assert.match(status.capabilities.version, /^2\./)
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: testDpr,
  })
  const errors = [],
    badAssets = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.url().includes('/assets/') && r.status() >= 400) badAssets.push(r.url())
  })
  await page.goto(demo.url + '/?fullRender', { waitUntil: 'domcontentloaded' })
  const thread = page.getByRole('list', { name: '대화 내역' })
  await thread.waitFor()
  const floor = await (await fetch(demo.url + '/api/office')).json()
  const desks = Object.values(floor.world.items).filter(item => item.deskOwner)
  const roster = ['agent/office-analyst', 'agent/office-researcher']
  assert.deepEqual(desks.map(item => item.deskOwner).sort(), roster)
  assert.deepEqual(floor.parts.flatMap(part => part.memberIds).sort(), roster)
  await t.test('the office opens with staff at their desks and the entrance closed', async () => {
    const desk = Object.entries(floor.world.items).find(([, item]) => item.deskOwner === roster[0])[0]
    for (const [width, height] of [[1440, 900], [1920, 1080]]) {
      if (width !== 1440) {
        await page.setViewportSize({ width, height })
        await page.reload({ waitUntil: 'domcontentloaded' })
      }
      await page.getByText('사무실 ' + desks.length + '명', { exact: true }).waitFor()
      await locate(page, 'entrance')
      await page.locator('.callout[data-phase="닫힘"]').waitFor()
      await locate(page, roster[0])
      await page.locator(`.agent-activity[data-phase="대기"][data-place="${desk}"]`).waitFor()
      await page.getByRole('button', { name: '에이전트 활동 닫기' }).click()
    }
    await page.setViewportSize({ width: 1440, height: 900 })
  })
  const editor = page.getByLabel('후속 질문'),
    question = '몰드 보이드 증가 원인을 조사해줘'
  const queryChips = thread.locator('[data-actor="agent/office-analyst"]').getByRole('button', {
    name: /plant_clickhouse\.clickhouse_query/,
  })
  const row = queryChips.first()
  await t.test(
    'question invokes MCP and moves the assigned person through the air shower to a tool',
    async () => {
      await editor.fill(question)
      await editor.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
      assert.equal(await page.getByRole('dialog').count(), 0)
      await editor.press('Enter')
      await login(page, demo.adminPassword)
      await row.waitFor()
      await row.click()
      await page.getByRole('button', { name: '위치 보기', exact: true }).click()
      await page.waitForFunction(
        () => document.querySelector('.callout')?.textContent.includes('에어샤워 중'),
        {},
        { timeout: 30000 },
      )
      await shot(page, 'airshower')
      await page.waitForFunction(
        () => document.querySelector('.callout')?.textContent.includes('환복'),
        {},
        { timeout: 15000 },
      )
      await page.waitForFunction(
        () => document.querySelector('.callout small')?.textContent.trim().endsWith('작업'),
        {},
        { timeout: 95000 },
      )
      assert.equal(await row.getAttribute('class').then((v) => v.includes('chosen')), true)
      await shot(page, 'equipment')
      const bubble = page.locator('.work-bubble[data-actor="agent/office-analyst"][data-visible="true"]')
      await bubble.waitFor({ timeout: 30000 })
      assert.match(await bubble.textContent(), /조회/)
      await bubble.focus()
      await bubble.press('Enter')
      assert.ok((await row.getAttribute('class')).includes('chosen'))
      await shot(page, 'work-bubble')
      await page.locator('.tool-list').getByText('plant_clickhouse.clickhouse_query', { exact: true }).waitFor()
      const asked = page.locator('.chat-question').getByText(question, { exact: true })
      const reply = page.locator('[data-kind=reply][data-actor="agent/office-analyst"] .chat-reply').first()
      await reply.getByText('조회 결과를 확인했습니다.', { exact: true }).waitFor()
      const qBox = await asked.boundingBox(), aBox = await reply.boundingBox()
      assert.ok(qBox.x > aBox.x && qBox.x + qBox.width > aBox.x + aBox.width)
      const snapshot = await (await fetch(demo.url + '/api/snapshot')).json()
      assert.ok(
        snapshot.scene.assignments.find((a) => a.actor === 'agent/office-analyst' && a.gowning && a.tour.length),
      )
    },
  )
  await t.test('the office renderer changes lighting while keeping its near-black backdrop', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.getByRole('button', { name: '사무실', exact: true }).click()
    const selector = page.getByLabel('현장 시간대')
    const canvas = page.locator('.site canvas')
    const renders = []
    for (const phase of ['day', 'sunset', 'night', 'dawn']) {
      await selector.selectOption(phase)
      const rgb = await canvas.evaluate(async (canvas) => {
        await new Promise(requestAnimationFrame)
        await new Promise(requestAnimationFrame)
        const gl = canvas.getContext('webgl2')
        return Array.from(gl.getParameter(gl.COLOR_CLEAR_VALUE)).slice(0, 3).map(c => Math.round(c * 255))
      })
      assert.deepEqual(rgb, [11, 13, 16])
      renders.push(await canvas.screenshot())
      await shot(page, phase)
    }
    assert.equal(new Set(renders.map(image => image.toString('base64'))).size, 4)
    await selector.selectOption('')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
  })
  await t.test('same session follow-up, history, search, rename, themes and navigation', async () => {
    const list = async () => (await (await fetch(demo.url + '/api/conversations')).json()).data
    const [before] = await list()
    assert.ok(before)
    await editor.fill('측정값도 확인해줘')
    await editor.press('Enter')
    await page.locator('.chat-question').getByText('측정값도 확인해줘', { exact: true }).waitFor()
    await page.locator('.chat-reply').nth(1).waitFor()
    assert.deepEqual(await page.locator('.chat-question').allTextContents(), [question, '측정값도 확인해줘'])
    await shot(page, 'r12-chat-light', chatShots)
    assert.deepEqual(
      (await list()).map((c) => c.id),
      [before.id],
    )
    await page.getByLabel('대화 이름 변경').click()
    await page.getByRole('textbox', { name: '대화 이름', exact: true }).fill('몰드 조사 기록')
    await page.getByRole('button', { name: '저장', exact: true }).click()
    await page.getByRole('heading', { name: '몰드 조사 기록' }).waitFor()
    const search = page.getByRole('textbox', { name: '대화 검색' })
    await search.fill('일치하지 않는 이름')
    assert.equal(await page.locator('.session-name').count(), 0)
    await search.fill('몰드')
    assert.equal(await page.locator('.session-name').count(), 1)
    await page.getByRole('button', { name: '어두운 화면' }).click()
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
    await shot(page, 'r12-chat-dark', chatShots)
    await page.getByRole('button', { name: '밝은 화면' }).click()
    // Keep the reader's current rows while another prompt appends native steps.
    await page.setViewportSize({ width: 1440, height: 480 })
    await thread.evaluate((el) => {
      el.scrollTop = 0
      el.dispatchEvent(new Event('scroll'))
    })
    const entries = thread.locator(':scope > li')
    const count = await entries.count()
    const followUp = '공정 이력을 이어서 확인해줘'
    await editor.fill(followUp)
    await editor.press('Enter')
    const pending = page.getByRole('button', { name: /새 기록 [0-9]+건/ })
    await pending.waitFor()
    assert.equal(await entries.count(), count)
    await pending.click()
    await thread.locator('.chat-question').getByText(followUp, { exact: true }).waitFor()
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByLabel('사이드바 접기').click()
    await page.getByLabel('사이드바 열기').click()
    await page.getByRole('button', { name: '사무실', exact: true }).click()
    await shot(page, 'office')
    for (const [id, name] of [
      [floor.lines.find(line => line.id === 'cpkg').bayIds[0], 'pkg'],
      ['oht-1', 'oht'],
      ['agent/office-researcher', 'avatar'],
    ]) {
      await locate(page, id)
      if (name === 'oht') {
        await page.getByRole('button', { name: '확대', exact: true }).click({ clickCount: 3 })
      }
      await page.locator('.callout b').waitFor()
      await shot(page, name)
    }
    // Keep the engineer's moving work bubble out of the terminal pick.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const { scene } = await (await fetch(demo.url + '/api/snapshot')).json()
    const place = scene.assignments.find(a => a.actor === 'agent/office-analyst' && a.place).place
    await locate(page, place)
    await row.click()
    const callout = page.locator('.callout')
    await callout.getByText(floor.avatars['agent/office-analyst']?.displayName || 'office-analyst', { exact: true }).waitFor()
    const canvas = page.locator('.site canvas')
    await canvas.click()
    await callout.getByText(floor.world.items[place].label, { exact: true }).waitFor()
    await queryChips.and(page.locator('.work-chip.chosen')).waitFor()
    const response = await fetch(demo.url + '/api/office'),
      layout = await response.json()
    layout.avatars['agent/office-researcher'] ??= {}
    layout.avatars['agent/office-researcher'].parts = { hair: 'mohawk', facialHair: 'goatee' }
    const assets = Promise.all(
      ['hair/mohawk', 'facialHair/goatee'].map((part) =>
        page.waitForResponse((r) => r.url().endsWith('/' + part + '.glb') && r.ok()),
      ),
    )
    const edited = await fetch(demo.url + '/api/office', {
      method: 'PUT',
      headers: {
        authorization: 'Bearer ' + demo.adminPassword,
        'content-type': 'application/json',
        'if-match': response.headers.get('etag'),
      },
      body: JSON.stringify(layout),
    })
    assert.equal(edited.status, 200)
    await Promise.all((await assets).map(response => response.finished()))
    await page.locator('.chat-reply').nth(2).waitFor()
    await locate(page, 'agent/office-researcher')
    await shot(page, 'avatar-custom')
    let still = await canvas.screenshot()
    await t.waitFor(async () => {
      const next = await canvas.screenshot()
      const settled = still.equals(next)
      still = next
      return settled
    }, { timeout: 10000 })
    assert.ok(still.equals(await canvas.screenshot()), 'reduced motion holds the rendered scene still')
    await canvas.hover()
    await page.mouse.wheel(0, -200)
    await t.waitFor(async () => !still.equals(await canvas.screenshot()), { timeout: 10000 })
    await page.getByRole('button', { name: '관리자 설정' }).click()
    await page.getByRole('heading', { name: '에이전트', level: 1, exact: true }).waitFor()
    assert.equal(await page.getByRole('link', { name: '외형', exact: true }).count(), 0)
    await page.goto(demo.url + '/settings/avatars?actor=agent%2Foffice-researcher')
    await page.getByRole('dialog').getByRole('button', { name: '취소' }).click()
    await page.getByLabel('머리', { exact: true }).waitFor()
    assert.equal(new URL(page.url()).pathname, '/p/default/settings/agents')
    assert.equal(new URL(page.url()).hash, '#appearance')
    assert.equal(await page.getByLabel('머리', { exact: true }).inputValue(), 'mohawk')
    await page.reload()
    await page.getByRole('dialog').getByRole('button', { name: '취소' }).click()
    await page.getByLabel('수염', { exact: true }).waitFor()
    assert.equal(await page.getByLabel('수염', { exact: true }).inputValue(), 'goatee')
    assert.equal(await page.getByLabel('수염', { exact: true }).isDisabled(), true)
  })
  await page.close()
  await t.test('WebGL disabled, mobile, reduced motion, keyboard focus and delete', async () => {
    const plain = await browser.newContext({
      viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', colorScheme: 'dark',
    })
    try {
      await plain.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext
        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
          return type.startsWith('webgl') ? null : getContext.call(this, type, ...args)
        }
      })
      const p = await plain.newPage()
      await p.goto(demo.url)
      await p.getByRole('heading', { name: '몰드 조사 기록' }).waitFor()
      await p.keyboard.press('Tab')
      assert.ok(await p.locator(':focus-visible').count())
      assert.equal(await p.locator('html').getAttribute('data-theme'), 'dark')
      assert.ok(await p.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches))
      await p.getByRole('button', { name: '3D 현장', exact: true }).click()
      await p.getByText(/3D 현장을 표시할 수 없습니다/).waitFor()
      await p.getByRole('button', { name: '조사 기록', exact: true }).click()
      const input = p.getByLabel('후속 질문')
      await input.fill('후속 조회')
      await input.press('Enter')
      await login(p, demo.adminPassword)
      await p.locator('.chat-question').getByText('후속 조회', { exact: true }).waitFor()
      await shot(p, 'r12-chat-mobile', chatShots)
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await shot(p, 'mobile-dark')
      await p.getByRole('button', { name: '대화 요약' }).click()
      await p.getByText('대화 요약을 요청했습니다.').waitFor()
      await p.getByLabel('사이드바 열기').click()
      await p.getByLabel('대화 삭제').click()
      await p.getByRole('dialog').getByRole('button', { name: '삭제', exact: true }).click()
      await p.waitForFunction(() => document.querySelector('h1')?.textContent === '새 대화')
      assert.deepEqual((await (await fetch(demo.url + '/api/conversations')).json()).data, [])
    } finally {
      await plain.close()
    }
  })
  assert.deepEqual(errors, [])
  assert.deepEqual(badAssets, [])
})
