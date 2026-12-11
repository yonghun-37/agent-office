import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { launchBrowser, testDpr } from './browser.mjs'
import { startDemo } from './demo.mjs'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const windows = office => Object.entries(office.world.walls).filter(([, wall]) => wall.kind === 'window')
const alongEdge = (wall, axis, coord) => wall.from[axis] === coord && wall.to[axis] === coord

test('wizard exterior windows follow office growth and retain user edits through regeneration and reload', { timeout: process.env.AGENT_OFFICE_R25_SCREENSHOTS ? 300000 : 180000 }, async t => {
  const demo = await startDemo('windows-browser')
  t.after(() => demo.close())
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: testDpr, reducedMotion: 'reduce' })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const shots = process.env.AGENT_OFFICE_R25_SCREENSHOTS
  if (shots) await mkdir(shots, { recursive: true })
  const shot = async name => {
    if (shots) await page.screenshot({ path: join(shots, 'r25-' + name + '.png'), scale: 'css' })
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
  if (shots) {
    const canvas = page.locator('.site canvas')
    await canvas.waitFor()
    await button(page, '사무실').click()
    await page.getByLabel('현장 시간대').selectOption('day')
    await canvas.press('-')
    await canvas.press('-')
    await canvas.press('q')
    await canvas.press('q')
    await page.locator('.site').screenshot({ path: join(shots, 'r25-default-with-fab.png') })
  }
  await button(page, '관리자 설정').click()
  await page.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
  await button(page, '로그인').click()
  await button(page.getByRole('region', { name: '관리자 투어' }), '건너뛰기').click()
  await page.getByRole('link', { name: '공간 꾸미기', exact: true }).click()
  await button(page, '레이아웃 만들기').click()
  await button(page, '미리보기').click()
  const preview = page.getByRole('img', { name: '사무 공간과 팹 라인 배치 미리보기' })
  await preview.waitFor()
  // The default fab touches the east facade. The office-only recipe exposes that facade again.
  const orientations = async () => new Set(await preview.locator('line[data-window]').evaluateAll(lines =>
    lines.map(line => line.dataset.window.match(/-(north|east|south|west)-/)[1])))
  assert.deepEqual(await orientations(), new Set(['west', 'north']))
  await shot('wizard-with-fab')
  await button(page, '이전').click()
  const lineOptions = page.getByRole('group', { name: '팹 라인' }).locator('input:checked')
  while (await lineOptions.count()) await lineOptions.first().uncheck()
  await button(page, '미리보기').click()
  await preview.waitFor()
  assert.deepEqual(await orientations(), new Set(['west', 'north', 'east']))
  for (const room of ['meeting', 'meeting-2', 'lounge', 'office-analysis']) {
    const glass = preview.locator('line[data-glass-room="' + room + '"]')
    assert.ok(await glass.count() >= 4, room)
    assert.ok(await preview.locator(
      'line[data-glass-room="' + room + '"][stroke-dasharray]').count(), room + ' doorway')
  }
  const previewWindows = await preview.locator('line[data-window]').count()
  await shot('wizard-office')
  await button(page, '배치 적용').click()
  const generated = await save()
  const panels = windows(generated)
  assert.equal(panels.length, previewWindows)
  const [west, north, east, south] = generated.world.rooms.office.bounds
  for (const [axis, edge] of [[0, west], [1, north], [0, east]])
    assert.ok(panels.some(([, wall]) => wall.auto && alongEdge(wall, axis, edge)), 'exterior edge ' + edge)
  assert.ok(panels.every(([, w]) => !alongEdge(w, 1, south)))

  if (shots) {
    const viewer = await context.newPage()
    try {
      viewer.on('pageerror', error => errors.push(error.message))
      viewer.on('console', message => {
        if (message.type() === 'error' && /WebGL|Shader/i.test(message.text())) errors.push(message.text())
      })
      await viewer.setViewportSize({ width: 1920, height: 1000 })
      await viewer.goto(demo.url)
      const scene = viewer.locator('.site canvas')
      await scene.waitFor()
      await button(viewer, '사무실').click()
      await scene.press('-')
      const light = viewer.getByLabel('현장 시간대')
      for (const [angle, turns] of [['front', 0], ['west', -5], ['east', 9]]) {
        // Rotating the long floor onto the horizontal axis needs more room in this viewport.
        if (angle === 'west') await scene.press('-')
        for (let n = 0; n < Math.abs(turns); n++) await scene.press(turns < 0 ? 'q' : 'e')
        for (const phase of ['day', 'sunset', 'night', 'dawn']) {
          await light.selectOption(phase)
          await viewer.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
          await viewer.locator('.site').screenshot({ path: join(shots, 'r25-' + phase + '-' + angle + '.png') })
        }
      }
    } finally {
      await viewer.close()
    }
  }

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
  // Slide the panel inward before dragging it sideways past adjoining curtain glass.
  await marker(movedId).press('ArrowDown')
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
  assert.equal(edited.world.walls[movedId].from[0], original.from[0] + 0.5)
  assert.equal(edited.world.walls[movedId].from[1], original.from[1] + 0.25)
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
  assert.ok(await button(page, '창문·유리 파티션 보정').isDisabled())
  assert.deepEqual(errors, [])
})
