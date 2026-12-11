import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { launchBrowser, testDpr } from './browser.mjs'
import { startDemo } from './demo.mjs'

const button = (view, name) => view.getByRole('button', { name, exact: true })
async function screenshot(page, name) {
  const dir = process.env.AGENT_OFFICE_R19_SCREENSHOTS
  if (!dir) return
  await mkdir(dir, { recursive: true })
  await page.screenshot({ path: join(dir, 'r19-' + name + '.png'), scale: 'css' })
}

test('first visit, contextual help and dropping an air shower in the space editor', { timeout: 180000 }, async t => {
  const demo = await startDemo('onboarding-test')
  t.after(() => demo.close())
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: testDpr, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(25000)
  await page.goto(demo.url)
  const tour = page.getByRole('region', { name: '첫 방문 투어' })
  const adminTour = page.getByRole('region', { name: '관리자 투어' })
  const help = page.getByRole('dialog', { name: '도움말' })

  await tour.getByRole('heading', { name: '새 대화에서 질문하기' }).waitFor()
  await page.keyboard.press('ArrowRight')
  await tour.getByRole('heading', { name: '담당 파트 확인하기' }).waitFor()
  await screenshot(page, 'tour')
  await page.keyboard.press('ArrowLeft')
  await tour.getByRole('heading', { name: '새 대화에서 질문하기' }).waitFor()
  await button(tour, '건너뛰기').click()
  await tour.waitFor({ state: 'hidden' })
  await button(page, '도움말').click()
  assert.equal(await help.locator('article h3').first().innerText(), '질문하기')
  await help.getByRole('searchbox', { name: '도움말 검색' }).fill('OHT')
  assert.deepEqual(await help.locator('article h3').allTextContents(), ['OHT 라인 최적화'])
  await button(help, '첫 방문 투어 다시 시작').click()
  for (const title of ['새 대화에서 질문하기', '담당 파트 확인하기', '3D 현장 둘러보기', '채팅과 산출물 보기', '리포트 확인하기']) {
    await tour.getByRole('heading', { name: title }).waitFor()
    await button(tour, '다음').click()
  }
  await tour.getByRole('heading', { name: '관리자 설정 열기' }).waitFor()
  await button(tour, '다시 보지 않기').click()
  await page.reload()
  await page.getByLabel('후속 질문').waitFor()
  assert.equal(await tour.count(), 0)
  await button(page, '관리자 설정').click()
  await page.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
  await button(page, '로그인').click()
  await adminTour.getByRole('heading', { name: '에이전트 관리하기' }).waitFor()
  await screenshot(page, 'admin-tour')
  await page.keyboard.press('Escape')
  await adminTour.waitFor({ state: 'hidden' })
  await page.getByRole('link', { name: '공간 꾸미기', exact: true }).click()
  await button(page, '도움말').click()
  assert.equal(await help.locator('article h3').first().innerText(), '공간 꾸미기')
  await screenshot(page, 'space-help')
  await page.keyboard.press('Escape')

  const canvas = page.getByRole('group', { name: '배치 지도' })
  await page.locator('[data-type="airlock"]').dragTo(canvas)
  const selection = page.getByLabel('배치 항목 선택')
  await page.waitForFunction(() => document.querySelector('[aria-label="배치 항목 선택"]').value.startsWith('airlock-'))
  const shower = await selection.inputValue()
  await button(page, '배치 저장').click()
  await page.getByText('배치를 저장했습니다.', { exact: true }).waitFor()
  const response = await page.request.get(demo.url + '/api/office')
  const { world } = await response.json()
  assert.equal(world.items[shower].pose[0], world.rooms.office.bounds[2])
  assert.ok(Object.values(world.rooms).some(room => room.kind === 'cleanroom' &&
    room.bounds[0] === world.items[shower].pose[0] &&
    world.items[shower].pose[2] > room.bounds[1] && world.items[shower].pose[2] < room.bounds[3]))
  const gates = Object.values(world.items).filter(item => item.gateFor === shower)
  assert.deepEqual(gates.map(item => item.gateSide).sort(), ['entry', 'exit'])
  await screenshot(page, 'gate-pair')
  if (process.env.AGENT_OFFICE_R19_SCREENSHOTS) {
    await page.getByLabel('편집 구역').selectOption(shower)
    await button(page, '입체').click()
    await page.getByLabel('현장 배치 편집', { exact: true }).waitFor()
    await page.waitForFunction(() => performance.getEntriesByType('resource')
      .some(r => r.name.endsWith('/assets/furniture/speedGate.glb') && r.responseEnd > 0))
    await button(page, '지도 축소').click()
    await screenshot(page, 'gates-3d')
  }

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, reducedMotion: 'reduce' })
  await mobile.goto(demo.url)
  const mobileTour = mobile.getByRole('region', { name: '첫 방문 투어' })
  await button(mobileTour, '다음').click()
  await mobileTour.getByRole('heading', { name: '담당 파트 확인하기' }).waitFor()
  for (const title of ['3D 현장 둘러보기', '채팅과 산출물 보기', '리포트 확인하기', '관리자 설정 열기']) {
    await button(mobileTour, '다음').click()
    await mobileTour.getByRole('heading', { name: title }).waitFor()
  }
  await button(mobileTour, '다시 보지 않기').click()
  await button(mobile, '도움말').click()
  const mobileHelp = mobile.getByRole('dialog', { name: '도움말' })
  await mobileHelp.getByRole('searchbox').fill('라우팅')
  await mobileHelp.getByRole('heading', { name: '파트 칩과 질문 라우팅' }).waitFor()
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await screenshot(mobile, 'mobile-help')
  await mobile.reload()
  await button(mobile, '도움말').waitFor()
  assert.equal(await mobileTour.count(), 0)
  assert.deepEqual(errors, [])
})
