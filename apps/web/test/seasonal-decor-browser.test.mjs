import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { defaultLayoutRecipe, generateOfficeLayout } from '@agent-office/world/layout'
import { launchBrowser, testDpr } from './browser.mjs'
import { startDemo } from './demo.mjs'

test('라운지 트리와 벽 리스를 배치하고 계절과 조명에 따라 표시한다', { timeout: 160000 }, async t => {
  const demo = await startDemo('seasonal-decor-test', { settings: true })
  t.after(() => demo.close())
  // Exercise an office-only layout so the WebGL check does not load unrelated production lines.
  const endpoint = demo.url + '/api/office'
  const response = await fetch(endpoint)
  const initial = await response.json()
  const recipe = defaultLayoutRecipe(initial.parts.flatMap(part => part.memberIds))
  recipe.lines = []
  for (const part of recipe.parts) part.lineIds = []
  recipe.meetingRooms = 1
  recipe.analysis = false
  const seeded = await fetch(endpoint, {
    method: 'PUT', headers: { authorization: 'Bearer ' + demo.adminPassword, 'content-type': 'application/json',
      'if-match': response.headers.get('etag') }, body: JSON.stringify(generateOfficeLayout(initial, recipe)),
  })
  assert.equal(seeded.status, 200)
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: testDpr, reducedMotion: 'reduce' })
  const shotDir = process.env.AGENT_OFFICE_R37_SCREENSHOTS
  const shot = (tab, name) => shotDir && tab.screenshot({ path: join(shotDir, 'r37-' + name + '.png'), scale: 'css' })
  page.setDefaultTimeout(60000)
  // Three's DevTools observer exposes the actual scene, including asynchronously attached meshes.
  await page.addInitScript(() => {
    localStorage.setItem('agent-office:tour:viewer', 'done')
    localStorage.setItem('agent-office:tour:admin', 'done')
    window.__THREE_DEVTOOLS__ = new EventTarget()
    window.__THREE_DEVTOOLS__.addEventListener('observe', e => {
      if (!e.detail.isWebGLRenderer && !e.detail.domElement) return
      const render = e.detail.render
      e.detail.render = function(scene, camera) {
        if (scene.getObjectByName('Office seasonal decor')) window.renderedSite = scene
        return render.call(this, scene, camera)
      }
    })
  })
  await page.goto(demo.url + '/settings/space')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
  await dialog.getByRole('button', { name: '로그인', exact: true }).click()
  await page.getByLabel('카탈로그 분류').selectOption('시즌 장식')
  await page.getByLabel('편집 구역').selectOption('lounge')
  await page.locator('[data-type="big-tree"] img').evaluate(el => el.decode())
  await shot(page, 'catalog')
  await page.getByRole('button', { name: '벽·모서리', exact: true }).click()
  const before = await (await page.request.get(demo.url + '/api/office')).json()
  const room = before.world.rooms.lounge
  const corner = async name => {
    const b = await page.getByRole('button', { name: room.label + ' ' + name + ' 모서리' }).boundingBox()
    return [b.x + b.width / 2, b.y + b.height / 2]
  }
  const nw = await corner('북서'), se = await corner('남동')
  await page.getByRole('button', { name: '가구·설비', exact: true }).click()
  const stage = page.getByRole('group', { name: '배치 지도' })
  const rect = await stage.boundingBox()
  const [west, north, east, south] = room.bounds
  async function drop(type, x, z) {
    await page.locator('[data-type="' + type + '"]').dragTo(stage, { targetPosition: {
      x: nw[0] + (se[0] - nw[0]) * (x - west) / (east - west) - rect.x,
      y: nw[1] + (se[1] - nw[1]) * (z - north) / (south - north) - rect.y,
    } })
    await page.waitForFunction(type => document.querySelector('[aria-label="배치 항목 선택"]').value.startsWith(type + '-'), type)
    return page.getByLabel('배치 항목 선택').inputValue()
  }
  const tree = await drop('big-tree', west + 3, north + 3)
  assert.equal(await page.getByLabel('표시 시기').inputValue(), 'season')
  const wreath = await drop('wreath', west + .5, north + 4)
  await page.getByLabel('표시 시기').selectOption('always')
  await page.getByRole('button', { name: '배치 저장' }).click()
  await page.getByText('배치를 저장했습니다.', { exact: true }).waitFor()
  const saved = await (await page.request.get(demo.url + '/api/office')).json()
  assert.equal(saved.world.items[tree].room, 'lounge')
  const mounted = saved.world.items[wreath]
  assert.equal(mounted.seasonVisibility, 'always')
  assert.ok(Math.abs(mounted.pose[0] - west) < .2 && mounted.pose[1] > 1.5)
  await page.getByRole('link', { name: '화면 · 제목' }).click()
  await page.getByRole('link', { name: '사무실 테마는 왼쪽 메뉴에서 바꿀 수 있습니다' }).click()
  const themes = page.getByRole('group', { name: '계절 테마' })
  for (const [season, visible] of [['봄', false], ['겨울(크리스마스)', true]]) {
    const button = themes.getByRole('button', { name: season, exact: true })
    await button.press('Enter')
    await themes.getByRole('button', { name: season, pressed: true }).waitFor()
    await page.waitForFunction(([id, tree, visible]) => {
      if (window.renderedSite?.children.some(o => o.userData.entity === tree) !== visible) return false
      const mount = window.renderedSite?.children.find(o => o.userData.entity === id)
      return mount?.children.length > 0
    }, [wreath, tree, visible])
    assert.equal(await page.evaluate(id => window.renderedSite.children.some(o => o.userData.entity === id), tree), visible)
  }
  await page.getByRole('button', { name: '현장으로 돌아가기' }).click()
  await page.getByRole('button', { name: '사람 또는 장소 선택' }).click()
  const picker = page.getByRole('dialog')
  await picker.getByRole('combobox').selectOption(tree)
  await picker.getByRole('button', { name: '위치 보기' }).click()
  if (shotDir) {
    const zoom = page.getByRole('button', { name: '확대', exact: true })
    await zoom.click()
    await zoom.click()
  }
  for (const phase of ['day', 'night']) {
    await page.getByLabel('현장 시간대').selectOption(phase)
    await page.waitForFunction(([id, phase]) => {
      let power
      window.renderedSite.children.find(o => o.userData.entity === id)?.traverse(o => {
        if (o.material?.name === 'Warm bulbs') power = o.material.emissiveIntensity
      })
      return phase === 'night' ? power > 1.95 : power < .25
    }, [tree, phase])
    await shot(page.locator('.site'), 'big-tree-' + phase)
  }
})
