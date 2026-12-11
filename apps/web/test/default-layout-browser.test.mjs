import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { launchBrowser, testDpr } from './browser.mjs'
import { startDemo } from './demo.mjs'

test('a fresh project shows both production lines and a keyword shortcut sends HBM work directly to the S.PKG lead', { timeout: 120000 }, async t => {
  const demo = await startDemo('default-layout-browser', { partTeams: true, routingMode: 'rules-first', finalText: '조회 결과를 확인했습니다.' })
  t.after(() => demo.close())
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: testDpr, reducedMotion: 'reduce' })
  await page.goto(demo.url)
  const part = page.getByLabel('질문 담당 파트')
  await part.waitFor()
  assert.deepEqual(await part.locator('option:not([value=""])').allTextContents(), ['C.PKG 파트', 'S.PKG 파트'])
  await page.keyboard.press('Escape')
  await page.getByText('파트 범례', { exact: true }).click()
  const legend = page.getByRole('list', { name: '파트별 담당 라인' })
  assert.equal(await legend.getByRole('listitem').count(), 2)
  const rows = await legend.getByRole('listitem').allTextContents()
  assert.match(rows[0], /C\.PKG 파트.*C\.PKG/s)
  assert.match(rows[1], /S\.PKG 파트.*S\.PKG \(HBM\)/s)
  await page.getByRole('button', { name: '팹', exact: true }).click()
  const question = page.getByLabel('후속 질문')
  await question.fill('오늘 HBM 제품의 불량 현황을 알려줘')
  assert.equal(await part.inputValue(), 'spkg')
  await question.press('Enter')
  const password = page.getByLabel('관리자 비밀번호')
  const reply = page.getByText('조회 결과를 확인했습니다.', { exact: true }).first()
  await password.or(reply).first().waitFor()
  if (await password.isVisible()) {
    await password.fill(demo.adminPassword)
    await page.getByRole('button', { name: '로그인', exact: true }).click()
  }
  await reply.waitFor({ timeout: 60000 })
  const [session] = (await (await page.request.get(demo.url + '/api/conversations')).json()).data
  assert.deepEqual([session.routing.partId, session.routing.source, session.routing.pattern], ['spkg', 'rule', 'HBM'])
  assert.equal((await demo.client.session(session.id)).agent, 'spkg-lead')
  const children = await demo.client.sessions({ parentID: session.id })
  assert.deepEqual(children.data.map(child => child.agent).sort(), ['spkg-data', 'spkg-equipment', 'spkg-process', 'spkg-quality'])
  const snapshot = await (await page.request.get(demo.url + '/api/snapshot')).json()
  for (const { id, agent } of children.data) {
    assert.ok(snapshot.scene.timeline.some(step => step.sessionID === id && step.agent === agent &&
      step.rootSessionID === session.id && step.partId === 'spkg' && step.kind === 'tool.end' && step.status === 'succeeded'))
  }
  if (process.env.AGENT_OFFICE_R19_SCREENSHOTS) {
    const folder = process.env.AGENT_OFFICE_R19_SCREENSHOTS
    await mkdir(folder, { recursive: true })
    await page.locator('.site .canvas canvas').waitFor({ state: 'visible' })
    await page.screenshot({ path: join(folder, 'r19-default-fab.png') })
  }
})
