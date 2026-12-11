import test from 'node:test'
import assert from 'node:assert/strict'
import { launchBrowser, testDpr } from './browser.mjs'
import { lineQuery, startDemo } from './demo.mjs'

for (const viewport of [{ width: 1440, height: 900 }, { width: 1920, height: 1080 }]) {
  test(`stop and delete conversations at ${viewport.width}×${viewport.height}`, { timeout: 120000 }, async t => {
    const password = 'chat-controls-test'
    const demo = await startDemo(password, { selectTool: lineQuery, toolDelayMs: 15000 })
    t.after(() => demo.close())
    const headers = { authorization: 'Bearer ' + password, 'content-type': 'application/json' }
    const create = async title => {
      const response = await fetch(demo.url + '/api/conversations', { method: 'POST', headers, body: JSON.stringify({ title }) })
      assert.equal(response.status, 201)
      return (await response.json()).id
    }
    const root = await create('중단할 조사')
    await create('정리 대상 하나')
    await create('정리 대상 둘')
    await create('남겨둘 대화')
    const browser = await launchBrowser()
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport, deviceScaleFactor: testDpr })
    await page.addInitScript(() => sessionStorage.setItem('agent-office:tour:viewer', '1'))
    await page.goto(demo.url + '/c/' + root)
    const record = page.getByRole('complementary', { name: '조사 기록' })
    const editor = record.getByRole('textbox', { name: '후속 질문' })
    const composer = record.locator('form')
    const dialog = page.getByRole('dialog')
    const send = composer.getByRole('button', { name: '보내기', exact: true })
    const stop = composer.getByRole('button', { name: '중단', exact: true })
    await editor.fill('오래 걸리는 조회를 실행해줘')
    await send.click()
    await dialog.getByLabel('관리자 비밀번호').fill(password)
    await dialog.getByRole('button', { name: '로그인', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    const work = record.getByRole('button', { name: /plant_clickhouse.*clickhouse_query/ }).first()
    await work.waitFor({ timeout: 45000 })
    await work.click()
    const activity = page.getByRole('complementary', { name: '에이전트 활동' })
    await activity.getByRole('button', { name: '중단', exact: true }).waitFor()
    await record.getByRole('group', { name: '대화 진행' }).getByRole('button', { name: '중단', exact: true }).waitFor()
    if (viewport.width === 1440) {
      await editor.fill('다음 질문 초안')
      await stop.click()
    } else {
      await editor.fill('')
      await editor.press('Escape')
    }
    await record.getByRole('list', { name: '대화 내역' }).getByText('사용자가 중단함', { exact: true }).first().waitFor()
    await send.waitFor()
    assert.equal(await editor.inputValue(), viewport.width === 1440 ? '다음 질문 초안' : '')
    if (viewport.width === 1440) assert.ok(await send.isEnabled())
    await page.waitForFunction(async session => {
      const { scene } = await (await fetch('/api/snapshot')).json()
      const jobs = scene.assignments.filter(job => job.session === session)
      return jobs.every(job => !['running', 'waiting'].includes(job.status))
    }, root)

    await page.getByRole('button', { name: '대화 메뉴', exact: true }).click()
    await page.locator('header').getByRole('button', { name: '대화 삭제', exact: true }).click()
    await dialog.getByText(/중단할 조사/).waitFor()
    await dialog.getByRole('button', { name: '삭제', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    const sidebar = page.getByRole('navigation', { name: '대화와 설정' })
    await sidebar.getByRole('button', { name: /^중단할 조사/ }).first().waitFor({ state: 'hidden' })
    await page.getByRole('heading', { level: 1, name: /정리 대상|남겨둘 대화/ }).waitFor()
    assert.equal((await fetch(demo.url + '/api/history/' + root)).status, 404)

    await sidebar.getByRole('button', { name: /^정리 대상 하나/ }).first().click({ button: 'right' })
    await sidebar.getByRole('menu', { name: '대화 동작' }).getByRole('menuitem', { name: '이름 변경' }).waitFor()
    await page.keyboard.press('Escape')
    await sidebar.getByRole('button', { name: '대화 선택', exact: true }).click()
    await sidebar.getByRole('checkbox', { name: '정리 대상 하나 선택' }).check()
    await sidebar.getByRole('checkbox', { name: '정리 대상 둘 선택' }).check()
    await sidebar.getByRole('button', { name: /선택 삭제/ }).click()
    await dialog.getByText('정리 대상 하나', { exact: true }).waitFor()
    await dialog.getByText('정리 대상 둘', { exact: true }).waitFor()
    await dialog.getByRole('button', { name: '삭제', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.reload()
    await sidebar.getByRole('button', { name: /^남겨둘 대화/ }).first().waitFor()
    await sidebar.getByRole('button', { name: /^정리 대상/ }).first().waitFor({ state: 'hidden' })
    await sidebar.getByRole('button', { name: /^중단할 조사/ }).first().waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 390, height: 780 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth))
  })
}
