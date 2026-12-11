import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { catalogOffice } from '@agent-office/world/layout'
import { placeItems } from '@agent-office/world/decor'
import { launchBrowser, testDpr } from './browser.mjs'
import { startDemo } from './demo.mjs'

const chartName = '검사-수량.csv'
const imageName = '검사-수량.png'
const documentName = '검사-결과.md'
const reportName = '20261211-1700-yield.html'
const reportPath = 'reports/' + reportName
const reportTitle = '공정 수율 리포트'
const html = '<!doctype html><html lang="ko"><meta charset="utf-8"><title>' + reportTitle + '</title><h1>' +
  reportTitle + '</h1><script>document.querySelector("h1").textContent = "Script ran"</script></html>'
const csv = '공정,검사 수량\n절단,18\n접합,43\n실장,61\n검사,74\n'
const markdown = '# 공정별 검사 결과\n\n네 공정의 검사 수량을 표와 그래프로 정리했습니다.\n'
const first = '공정별 검사 수량을 차트와 문서로 정리해 주세요.'
const followup = '이미지와 수율 판정 기준을 확인하고 조회 결과를 알려주세요.'
const sql = 'SELECT 3701 AS observed'
const resultText = '공정별 검사 결과를 확인했습니다.'

async function shot(page, name) {
  const folder = process.env.AGENT_OFFICE_R23_SCREENSHOTS
  if (!folder) return
  await mkdir(folder, { recursive: true })
  await page.screenshot({ path: join(folder, 'r23-' + name + '.png'), scale: 'css' })
}

async function menu(page, action, keyboard = false) {
  const summary = page.getByText('현장 자료', { exact: true })
  const button = page.getByRole('button', { name: action, exact: true })
  if (keyboard) {
    await summary.focus()
    await summary.press('Enter')
    await button.focus()
    await button.press('Enter')
  } else {
    await summary.click()
    await button.click()
  }
}

async function pickObject(page, id, tooltip) {
  await page.getByRole('button', { name: '사람 또는 장소 선택' }).click()
  const picker = page.getByRole('dialog')
  await picker.getByRole('combobox').selectOption(id)
  await picker.getByRole('button', { name: '위치 보기' }).click()
  const canvas = page.locator('.site canvas').first()
  const box = await canvas.boundingBox()
  assert.ok(box)
  // The location picker centers the camera on the object base. The display is above it.
  const offsets = [0, -0.03, -0.06, -0.09, -0.12, -0.16, 0.03, 0.06]
  for (const dy of offsets) {
    for (const dx of [0, -0.025, 0.025]) {
      const x = box.x + box.width * (0.5 + dx)
      const y = box.y + box.height * (0.5 + dy)
      await page.mouse.move(x, y)
      const hovered = await page.waitForFunction(({ el, title }) => el.title === title, { el: await canvas.elementHandle(), title: tooltip }, { timeout: 500 }).catch(() => undefined)
      if (!hovered) continue
      assert.equal(await canvas.evaluate(el => getComputedStyle(el).cursor), 'pointer')
      await page.mouse.click(x, y)
      return
    }
  }
  assert.fail('3D 현장에서 ' + tooltip + ' 객체를 선택할 수 없습니다.')
}

test('실제 OpenCode 산출물과 근거를 3D 객체·채팅·모바일에서 열고 공개 범위를 적용한다', { timeout: 180000 }, async (t) => {
  const image = await readFile(new URL('fixtures/yield-bars.png', import.meta.url))
  const demo = await startDemo('r23-local-admin', {
    settings: true,
    finalText: resultText,
    selectTool(prompt, names) {
      if (!names.length) return []
      if (prompt.includes(first)) return [
        { name: 'write', args: { path: chartName, content: csv } },
        { name: 'write', args: { path: documentName, content: markdown } },
        { name: 'write', args: { path: reportPath, content: html } },
        { name: 'shell', args: { command: 'node -e "require(\'fs\').writeFileSync(\'' + imageName + '\',Buffer.from(\'' + image.toString('base64') + '\',\'base64\'))"' } },
      ]
      if (prompt.includes(followup)) return [
        { name: 'read', args: { path: imageName } },
        { name: 'read', args: { path: 'yield-guide.md' } },
        { name: 'execute', args: { code: 'return await tools.plant_clickhouse.clickhouse_query({sql:' + JSON.stringify(sql) + '})' } },
      ]
      return []
    },
  })
  t.after(() => demo.close())
  const agent = join(demo.project, '.opencode/agents/office-analyst.md')
  const permissions = ['edit', 'read', 'shell'].map(action => '  - ' + JSON.stringify({ action, resource: '*', effect: 'allow' }))
  await writeFile(agent, (await readFile(agent, 'utf8')).replace('  - {"action":"execute"', permissions.join('\n') + '\n  - {"action":"execute"'))
  assert.equal((await demo.reload()).status, 204)
  async function post(path, data) {
    const res = await fetch(demo.url + '/api/conversations' + path, {
      method: 'POST', headers: { authorization: 'Bearer ' + demo.adminPassword, 'content-type': 'application/json' },
      body: JSON.stringify(data),
    })
    assert.ok(res.ok, path + ' ' + res.status)
    return res.json()
  }
  const empty = await post('', { title: '이전 대화 · 산출물 없음' })
  const session = await post('', { title: '공정별 검사 수량 분석' })
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: testDpr, reducedMotion: 'reduce' })
  page.setDefaultTimeout(25000)
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  const url = demo.url
  const api = (path) => page.request.get(demo.url + '/api/' + path)
  const initialOffice = await api('office')
  const authorization = 'Bearer ' + demo.adminPassword
  const boardTemplate = catalogOffice.world.items['report-board']
  const placement = placeItems(await initialOffice.json(), { ...boardTemplate, room: 'meeting-2' }, -11, -34, true)
  const published = await page.request.put(demo.url + '/api/office', {
    headers: { authorization, 'if-match': initialOffice.headers().etag },
    data: placement.office,
  })
  assert.ok(published.ok(), await published.text())
  const office = await published.json()
  const object = (...types) => Object.entries(office.world.items).find(([, item]) => types.includes(item.type))?.[0]
  const dash = page.getByRole('dialog', { name: '회의실 대시보드' })
  const library = page.getByRole('dialog', { name: '문서 라이브러리' })
  const evidence = page.getByRole('dialog', { name: '근거 보기' })
  const viewer = page.getByRole('dialog', { name: reportName, exact: true })
  const closeReport = () => viewer.getByRole('button', { name: '리포트 닫기' }).click()
  async function checkReport(dialog) {
    await dialog.waitFor()
    const frame = dialog.locator('iframe')
    assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts')
    await dialog.frameLocator('iframe').getByRole('heading', { name: reportTitle }).waitFor()
    assert.match(await dialog.getByRole('link', { name: '새 탭에서 열기' }).getAttribute('href'), /\/view$/)
    assert.match(await dialog.getByRole('link', { name: '다운로드' }).getAttribute('href'), /\/download$/)
  }
  const close = (dialog) => dialog.getByRole('button', { name: '닫기', exact: true }).click()
  await post('/' + session.id + '/prompt', { text: first })
  await page.goto(url + '/c/' + session.id, { waitUntil: 'domcontentloaded' })
  const replies = page.locator('.chat-entry[data-kind="reply"]')
  await replies.filter({ hasText: documentName }).waitFor()
  assert.equal(await readFile(join(demo.project, chartName), 'utf8'), csv)
  assert.equal(await readFile(join(demo.project, documentName), 'utf8'), markdown)
  assert.equal(await readFile(join(demo.project, reportPath), 'utf8'), html)
  assert.deepEqual(await readFile(join(demo.project, imageName)), image)
  await post('/' + session.id + '/prompt', { text: followup })
  const latest = replies.filter({ hasText: imageName }).last()
  await latest.waitFor()
  await latest.getByRole('button', { name: '근거', exact: true }).waitFor()
  await pickObject(page, object('screen', 'chartBoard', 'visualization'), '대시보드 열기')
  const figure = dash.getByRole('figure', { name: chartName })
  await figure.locator('svg').waitFor()
  const png = dash.getByRole('img', { name: imageName, exact: true })
  assert.deepEqual(await png.evaluate(async el => { await el.decode(); return [el.naturalWidth, el.naturalHeight] }), [220, 108])
  await shot(page, 'dashboard')
  await figure.getByText('데이터 표', { exact: true }).click()
  assert.match(await figure.getByRole('row').filter({ hasText: '실장' }).innerText(), /61/)
  const selector = dash.getByLabel('대화 선택')
  await selector.selectOption(empty.id)
  await dash.getByText('이 대화에는 그래프 산출물이 없습니다', { exact: true }).waitFor()
  await selector.selectOption(session.id)
  await figure.locator('svg').waitFor()
  await dash.getByRole('tab', { name: '최신 리포트' }).click()
  await checkReport(viewer)
  await closeReport()
  await close(dash)

  await menu(page, '보고서 보기', true)
  const daily = library.getByRole('link', { name: /일일 리포트/ }).first()
  const conversation = library.getByRole('link', { name: /대화 리포트/ }).first()
  await daily.waitFor()
  await conversation.waitFor()
  const md = library.getByRole('link', { name: documentName })
  await md.waitFor()
  assert.equal(await library.getByRole('heading', { level: 3 }).first().textContent(), 'HTML 리포트')
  const report = library.getByRole('button', { name: reportName })
  await report.click()
  await checkReport(viewer)
  await closeReport()
  await shot(page, 'library')
  const file = await page.request.get(new URL(await md.getAttribute('href'), page.url()).href)
  assert.equal(await file.text(), markdown)
  assert.match(file.headers()['content-disposition'], /^attachment;/)
  await library.getByLabel('보고서 검색').fill(documentName)
  await md.waitFor()
  assert.equal(await daily.count(), 0)
  await library.getByLabel('보고서 검색').fill('')
  const parts = library.getByLabel('파트 필터')
  await parts.selectOption('spkg')
  assert.equal(await md.count(), 0)
  assert.equal(await report.count(), 0)
  await parts.selectOption('cpkg')
  await md.waitFor()
  await report.waitFor()
  await daily.click()
  await page.getByRole('link', { name: 'Markdown 내보내기' }).waitFor()
  await page.getByRole('heading', { name: '조사 결론' }).waitFor()
  await page.getByRole('button', { name: '현장으로 돌아가기', exact: true }).click()
  await pickObject(page, object('libraryShelf'), '보고서 보기')
  await conversation.click()
  await page.getByText('대화 리포트 · ' + first, { exact: true }).waitFor()
  await page.getByRole('button', { name: '현장으로 돌아가기', exact: true }).click()
  await pickObject(page, placement.ids[0], '리포트 보드')
  const reportBoard = page.getByRole('dialog', { name: '리포트 보드' })
  await reportBoard.getByRole('button', { name: reportName }).click()
  await checkReport(viewer)
  await viewer.getByRole('button', { name: '근거 보기' }).click()
  await evidence.waitFor()
  await close(evidence)
  await replies.getByRole('article', { name: reportName }).getByRole('button', { name: '보기', exact: true }).click()
  await checkReport(viewer)
  await closeReport()
  await latest.getByRole('button', { name: '근거', exact: true }).click()
  const rows = evidence.locator('ol')
  await rows.getByText(/clickhouse_query/).first().waitFor()
  for (const summary of await rows.locator('details > summary').all()) await summary.click()
  assert.match(await rows.innerText(), /SELECT 3701 AS observed/)
  assert.match(await rows.innerText(), /"observed"\s*:\s*3701/)
  const read = rows.getByRole('link', { name: /yield-guide\.md/ }).first()
  const source = new URL(await read.getAttribute('href'), page.url()).href
  assert.match(await (await page.request.get(source)).text(), /합성 수율 판정 기준/)
  await shot(page, 'evidence')
  await close(evidence)
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
  await mobile.goto(url + '/c/' + session.id, { waitUntil: 'domcontentloaded' })
  await mobile.getByRole('button', { name: '3D 현장', exact: true }).click()
  await menu(mobile, '대시보드 열기')
  const mobilePanel = mobile.getByRole('dialog', { name: '회의실 대시보드' })
  await mobilePanel.getByRole('img', { name: imageName, exact: true }).waitFor()
  assert.ok(await mobilePanel.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth))
  await mobilePanel.getByRole('tab', { name: '최신 리포트' }).click()
  const mobileViewer = mobile.getByRole('dialog', { name: reportName, exact: true })
  await checkReport(mobileViewer)
  assert.ok(await mobileViewer.evaluate(el => {
    const bounds = el.getBoundingClientRect()
    return el.scrollWidth <= el.clientWidth && bounds.left === 0 && bounds.right === innerWidth &&
      bounds.top === 0 && bounds.bottom === innerHeight && document.documentElement.scrollWidth <= innerWidth
  }))
  await shot(mobile, 'mobile')
  await mobile.close()
  await pickObject(page, object('evidenceBoard'), '근거 보기')
  await evidence.locator('ol').getByText(/clickhouse_query/).first().waitFor()
  const layout = await api('office')
  const privateLayout = await layout.json()
  privateLayout.display.shareText = false
  assert.ok((await page.request.put(demo.url + '/api/office', {
    headers: { authorization, 'if-match': layout.headers().etag },
    data: privateLayout,
  })).ok())
  await evidence.getByText('비공개 모드에서는 이름과 유형만 표시합니다.').waitFor()
  const hidden = await evidence.innerText()
  assert.match(hidden, /clickhouse_query/)
  assert.doesNotMatch(hidden, /SELECT 3701|판정 기준|3701|base64/)
  assert.equal((await page.request.get(source)).status(), 403)
  await shot(page, 'privacy')
  assert.deepEqual(errors, [])
})
