import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import { startDemo } from './demo.mjs'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const windows = office => Object.entries(office.world.walls).filter(([, wall]) => wall.kind === 'window')
const alongEdge = (wall, axis, coord) => wall.from[axis] === coord && wall.to[axis] === coord

test('wizard exterior windows follow office growth and retain user edits through regeneration and reload', { timeout: 180000 }, async t => {
  const demo = await startDemo('windows-browser')
  t.after(() => demo.close())
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const shots = process.env.AGENT_OFFICE_R21_SCREENSHOTS
  if (shots) await mkdir(shots, { recursive: true })
  const shot = async name => {
    if (shots) await page.screenshot({ path: join(shots, 'r21-' + name + '.png'), scale: 'css' })
  }
  const save = async () => {
    await button(page, '배치 저장').click()
    await page.getByText('배치를 저장했습니다.', { exact: true }).waitFor()
    const response = await page.request.get(demo.url + '/api/office')
    assert.equal(response.status(), 200)
    return response.json()
  }

  await page.goto(demo.url)
  await button(page.getByRole('region', { name: '첫 방문 투어' }), '건너뛰기').click()
  await button(page, '관리자 설정').click()
  await page.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
  await button(page, '로그인').click()
  await button(page.getByRole('region', { name: '관리자 투어' }), '건너뛰기').click()
  await page.getByRole('link', { name: '공간 꾸미기', exact: true }).click()
  await button(page, '레이아웃 만들기').click()
  await button(page, '미리보기').click()
  const preview = page.getByRole('img', { name: '사무 공간과 팹 라인 배치 미리보기' })
  await preview.waitFor()
  const previewWindows = await preview.locator('line[data-window]').count()
  assert.ok(previewWindows > 0)
  await shot('wizard-windows')
  await button(page, '배치 적용').click()
  const generated = await save()
  const panels = windows(generated)
  assert.equal(panels.length, previewWindows)
  const [west, north, east, south] = generated.world.rooms.office.bounds
  for (const [axis, edge] of [[0, west], [1, north], [0, east], [1, south]])
    assert.ok(panels.some(([, wall]) => wall.auto && alongEdge(wall, axis, edge)), 'exterior edge ' + edge)
  const fab = generated.world.rooms.cleanroom.bounds
  assert.ok(panels.every(([, w]) => !alongEdge(w, 0, east) || w.to[1] < fab[1] || w.from[1] > fab[3]))

  // Expand an exterior lounge past the building perimeter using the real resize handles.
  const area = page.getByLabel('편집 구역')
  await area.selectOption('lounge')
  await button(page, '벽·모서리').click()
  const edge = button(page, generated.world.rooms.lounge.label + ' 서쪽 벽')
  await edge.press('Shift+ArrowLeft')
  await edge.press('Shift+ArrowLeft')
  const expanded = await save()
  const newWest = expanded.world.rooms.office.bounds[0]
  assert.ok(newWest < west)
  assert.ok(windows(expanded).some(([, w]) => w.auto && alongEdge(w, 0, newWest)))
  assert.ok(windows(expanded).every(([, w]) => !alongEdge(w, 0, west)))
  await area.selectOption('office')
  await button(page, '창문').click()
  await shot('window-editor')

  const northPanels = windows(expanded).filter(([, w]) => w.auto && alongEdge(w, 1, north))
  assert.ok(northPanels.length >= 2)
  const [[movedId, original], [deletedId]] = northPanels
  const marker = id => page.locator('[data-window="' + id + '"]')
  await marker(movedId).click()
  await marker(movedId).press('ArrowRight')
  await page.getByText('사용자 창문', { exact: true }).waitFor()
  const pane = await marker(movedId).boundingBox()
  assert.ok(pane)
  const x = pane.x + pane.width / 2, y = pane.y + pane.height / 2
  const pixelsPerMetre = pane.width / (original.to[0] - original.from[0])
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + pixelsPerMetre * 0.5, y, { steps: 4 })
  await page.mouse.up()
  await marker(deletedId).click()
  await button(page, '창문 삭제').click()
  const edited = await save()
  assert.equal(edited.world.walls[movedId].auto, undefined)
  assert.equal(edited.world.walls[movedId].from[0], original.from[0] + 0.75)
  assert.ok(!edited.world.walls[deletedId])
  assert.ok(edited.world.omittedWindowSlots.includes(deletedId))
  assert.ok(edited.world.omittedWindowSlots.includes(movedId))

  await button(page, '벽·모서리').click()
  await button(page, generated.world.rooms.office.label + ' 남쪽 벽').press('Shift+ArrowDown')
  const regenerated = await save()
  assert.ok(regenerated.world.rooms.office.bounds[3] > south)
  assert.ok(!regenerated.world.walls[deletedId])
  assert.deepEqual(regenerated.world.walls[movedId], edited.world.walls[movedId])
  await page.reload()
  await page.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
  await button(page, '로그인').click()
  await button(page, '창문').click()
  await marker(movedId).waitFor()
  assert.equal(await marker(deletedId).count(), 0)
  assert.ok(await button(page, '외벽 창문 보정').isDisabled())
  if (shots) {
    await page.goto(demo.url)
    await button(page, '사무실').click()
    const light = page.getByLabel('현장 시간대')
    const scene = page.locator('.site .canvas canvas')
    await scene.press('-')
    await scene.press('q')
    await scene.press('q')
    for (const phase of ['day', 'sunset', 'night', 'dawn']) {
      await light.selectOption(phase)
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      await shot('windows-' + phase)
    }
  }
  assert.deepEqual(errors, [])
})
