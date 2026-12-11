import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { launchBrowser } from './browser.mjs'
import { startDemo } from './demo.mjs'

const button = (root, name) => root.getByRole('button', { name, exact: true })
const signText = 'C.PKG 파트'
const area = 'part-cpkg'

test('drag a C.PKG pod, save it live, and reload its five agents at their desks', { timeout: 120000 }, async t => {
  const demo = await startDemo('move-room-browser', { partTeams: true })
  t.after(() => demo.close())
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const opts = { viewport: { width: 1440, height: 980 }, reducedMotion: 'reduce' }
  const editor = await browser.newPage(opts)
  const viewer = await browser.newPage(opts)
  const native = async () => (await editor.request.get(demo.url + '/api/office')).json()
  const before = await native()
  const part = before.parts.find(p => p.areaId === area)
  const furniture = Object.entries(before.world.items).filter(([, item]) => item.room === area)
  const desks = furniture.filter(([, item]) => item.deskOwner)
  assert.equal(desks.length, 5)
  assert.deepEqual(desks.map(([, item]) => item.deskOwner).sort(), [...part.memberIds].sort())
  assert.ok(furniture.some(([, item]) => item.tags.includes('pod-front')))

  // The plan paints the part sign and desk geometry to canvas. Record the actual
  // projected sign so the test can click it and follow it during the drag.
  await editor.addInitScript(label => {
    const fill = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (value, x, y, ...rest) {
      if (value === label && this.canvas.getAttribute('aria-label') === '현장 평면 배치 편집') {
        const pixel = new DOMPoint(x, y).matrixTransform(this.getTransform())
        window.r34Sign = [pixel.x / this.canvas.width, pixel.y / this.canvas.height]
      }
      return fill.call(this, value, x, y, ...rest)
    }
  }, signText)
  const skip = (page, name) => button(page.getByRole('region', { name }), '건너뛰기').click()
  await viewer.goto(demo.url)
  await skip(viewer, '첫 방문 투어')
  await editor.goto(demo.url)
  await skip(editor, '첫 방문 투어')
  await button(editor, '관리자 설정').click()
  await editor.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
  await button(editor, '로그인').click()
  await skip(editor, '관리자 투어')
  await editor.getByRole('link', { name: '공간 꾸미기', exact: true }).click()
  const map = editor.getByRole('group', { name: '배치 지도' })
  await map.scrollIntoViewIfNeeded()
  const chooseArea = editor.getByLabel('편집 구역')
  const sign = () => editor.evaluate(() => window.r34Sign)

  await editor.waitForFunction(() => window.r34Sign)
  const canvas = map.getByLabel('현장 평면 배치 편집')
  const rect = await canvas.boundingBox()
  const [tx, ty] = await sign()
  await editor.mouse.click(rect.x + tx * rect.width + 5, rect.y + ty * rect.height - 4)
  assert.equal(await chooseArea.inputValue(), area)
  await chooseArea.selectOption('office')
  await chooseArea.selectOption(area)
  await button(editor, '벽·모서리').click()

  const handle = button(editor, '영역 이동')
  const shotDir = process.env.AGENT_OFFICE_R34_SHOT_DIR
  if (shotDir) await mkdir(shotDir, { recursive: true })
  const shot = name => shotDir && editor.screenshot({ path: join(shotDir, 'r34-' + name + '.png') })
  await shot('before')
  const [x, , right] = before.world.rooms[area].bounds
  const leftEdge = await button(map, signText + ' 서쪽 벽').boundingBox()
  const rightEdge = await button(map, signText + ' 동쪽 벽').boundingBox()
  const pxPerMetre = (rightEdge.x - leftEdge.x) / (right - x)
  const start = await handle.boundingBox()
  const mx = start.x + start.width / 2, my = start.y + start.height / 2
  const initialSign = await sign()

  await editor.mouse.move(mx, my)
  await editor.mouse.down()
  await editor.mouse.move(mx + 1.5 * pxPerMetre, my, { steps: 6 })
  const signMoved = ([old, px]) => Math.abs(window.r34Sign[0] - old - px) < 0.004
  await editor.waitForFunction(signMoved, [initialSign[0], 1.5 * pxPerMetre / rect.width])
  assert.deepEqual((await native()).world.rooms[area], before.world.rooms[area])
  await editor.mouse.up()
  await button(editor, '실행 취소').click()
  await editor.waitForFunction(signMoved, [initialSign[0], 0])
  assert.equal(await button(editor, '실행 취소').isDisabled(), true)
  await button(editor, '다시 실행').click()
  await editor.waitForFunction(signMoved, [initialSign[0], 1.5 * pxPerMetre / rect.width])

  await handle.press('ArrowRight')
  await editor.waitForFunction(signMoved, [initialSign[0], 1.75 * pxPerMetre / rect.width])
  await handle.press('Shift+ArrowRight')
  await editor.waitForFunction(signMoved, [initialSign[0], 2.75 * pxPerMetre / rect.width])
  const nudge = await handle.boundingBox()
  const nx = nudge.x + nudge.width / 2, ny = nudge.y + nudge.height / 2
  await editor.mouse.move(nx, ny)
  await editor.mouse.down()
  await editor.mouse.move(nx + 2 * pxPerMetre, ny, { steps: 4 })
  // The neighbouring pod starts four metres east of the original pod's edge.
  // A request for +4.75 m must show and commit the free, touching position.
  const snapDistance = before.world.rooms['part-spkg'].bounds[0] - right
  await editor.waitForFunction(signMoved, [initialSign[0], snapDistance * pxPerMetre / rect.width])
  assert.equal(await map.locator('.cursor small').count(), 0)
  await editor.mouse.up()
  await editor.waitForFunction(signMoved, [initialSign[0], snapDistance * pxPerMetre / rect.width])
  await button(editor, '실행 취소').click()
  await editor.waitForFunction(signMoved, [initialSign[0], 2.75 * pxPerMetre / rect.width])
  await button(editor, '실행 취소').click()
  await button(editor, '실행 취소').click()
  await editor.waitForFunction(signMoved, [initialSign[0], 1.5 * pxPerMetre / rect.width])
  await shot('after')

  const liveOffice = viewer.waitForResponse(response => new URL(response.url()).pathname.endsWith('/office') && response.ok())
  await button(editor, '배치 저장').click()
  await editor.getByText('배치를 저장했습니다.', { exact: true }).waitFor()
  const saved = await native()
  assert.deepEqual((await (await liveOffice).json()).world.rooms[area], saved.world.rooms[area])
  assert.deepEqual(saved.world.rooms[area].bounds, before.world.rooms[area].bounds.map((v, i) => v + (i % 2 ? 0 : 1.5)))
  assert.equal(saved.world.rooms[area].podSeats, 5)
  for (const [id, item] of furniture) {
    assert.deepEqual(saved.world.items[id].pose, [item.pose[0] + 1.5, ...item.pose.slice(1)])
    assert.equal(saved.world.items[id].deskOwner, item.deskOwner)
  }

  await viewer.reload()
  for (const [id, item] of desks) {
    await button(viewer, '사람 또는 장소 선택').click()
    const dialog = viewer.getByRole('dialog')
    await dialog.getByRole('combobox').selectOption(item.deskOwner)
    await button(dialog, '위치 보기').click()
    await viewer.locator('.callout[data-place="' + id + '"][data-phase="대기"]').waitFor()
  }
})
