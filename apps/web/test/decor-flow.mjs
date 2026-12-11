import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { testDpr } from './browser.mjs'

// Use the editor's visible wall handles to locate a floor point in its top view.
// Reading the persisted document verifies the native save independently of the UI.
export async function runDecorFlow(page, viewer) {
  // Observe the live place picker from the record tab while this browser edits the map.
  await viewer.setViewportSize({ width: 720, height: 640 })
  const sidebar = viewer.getByRole('button', { name: '사이드바 접기' })
  if (await sidebar.isVisible()) await sidebar.click()
  await viewer.getByRole('button', { name: '조사 기록', exact: true }).click()
  await page.getByRole('link', { name: '공간 꾸미기' }).click()
  const native = async () => (await page.request.get(new URL('/api/office', page.url()).href)).json()
  const before = await native()
  const canvas = page.getByRole('group', { name: '배치 지도' })
  const cat = page.getByLabel('카탈로그 분류')
  for (const [group, type] of [
    ['HBM', 'hbm-tc-bonder'],
    ['테스트·신뢰성', 'rt-memory-ate'],
    ['계측', 'met-shadow-moire'],
  ]) {
    if (group === 'HBM') assert.ok(Object.values(before.world.items).some(item => item.type === type))
    else assert.ok(!Object.values(before.world.items).some(item => item.type === type))
    await cat.selectOption(group)
    await page.locator('[data-type="' + type + '"] img').waitFor()
  }
  await cat.selectOption('PKG')
  await page.getByRole('button', { name: '평면', exact: true }).click()
  await page.getByRole('button', { name: '벽·모서리', exact: true }).click()
  async function pixel(name) {
    const el = page.getByRole('button', { name, exact: true })
    const b = await el.boundingBox()
    assert.ok(b, name)
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }
  const nw = await pixel(before.world.rooms.cleanroom.label + ' 북서 모서리')
  const se = await pixel(before.world.rooms.cleanroom.label + ' 남동 모서리')
  const [l, n, r, s] = before.world.rooms.cleanroom.bounds
  const rect = await canvas.boundingBox()
  const drop = {
    x: nw.x + ((42 - l) * (se.x - nw.x)) / (r - l) - rect.x,
    y: nw.y + ((1 - n) * (se.y - nw.y)) / (s - n) - rect.y,
  }
  await page.getByRole('button', { name: '가구·설비', exact: true }).click()
  await page.locator('[data-type="pkg-wire-bonder"]').dragTo(canvas, { targetPosition: drop })
  const itemSelect = page.getByRole('combobox', { name: '배치 항목 선택' })
  await page.waitForFunction(() =>
    document.querySelector('[aria-label="배치 항목 선택"]').value.startsWith('pkg-wire-bonder-'),
  )
  const id = await itemSelect.inputValue()
  assert.ok(!before.world.items[id])
  await page.locator('.meters').filter({ hasText: /X 42 · Z (0\.75|1|1\.25) m · 0°/ }).waitFor()
  await canvas.focus()
  await page.keyboard.press('r')
  await page.locator('.meters').filter({ hasText: '90°' }).waitFor()
  await page.keyboard.press('Delete')
  assert.equal(await itemSelect.locator('option[value="' + id + '"]').count(), 0)
  await page.keyboard.press('Control+z')
  await itemSelect.selectOption(id)
  const tag = page.locator('.nametag')
  await tag.dblclick()
  await page.getByLabel('지도 이름').fill('R3 와이어 본더')
  await page.getByRole('button', { name: '적용', exact: true }).click()
  await page.getByLabel('편집 구역').selectOption('meeting')
  await page.getByRole('button', { name: '벽·모서리', exact: true }).click()
  const north = await pixel(before.world.rooms.meeting.label + ' 북쪽 벽')
  const south = await pixel(before.world.rooms.meeting.label + ' 남쪽 벽')
  const depth = before.world.rooms.meeting.bounds[3] - before.world.rooms.meeting.bounds[1]
  await page.mouse.move(north.x, north.y)
  await page.mouse.down()
  await page.mouse.move(north.x, north.y - ((south.y - north.y) / depth) * 0.5, { steps: 4 })
  await page.mouse.up()
  await page.getByRole('button', { name: '배치 저장' }).click()
  await page.getByText('배치를 저장했습니다.', { exact: true }).waitFor()
  const saved = await native()
  const pose = saved.world.items[id].pose
  assert.ok(Math.abs(pose[0] - 42) <= 0.25 && pose[1] === 0 && Math.abs(pose[2] - 1) <= 0.25 && pose[3] === 90, String(pose))
  assert.equal(saved.world.items[id].label, 'R3 와이어 본더')
  assert.ok(saved.world.rooms.meeting.bounds[1] < before.world.rooms.meeting.bounds[1])
  assert.equal(saved.world.walls['meeting-entry'].from[1], saved.world.rooms.meeting.bounds[1])
  await viewer.getByRole('button', { name: '사람 또는 장소 선택' }).click()
  const dialog = viewer.getByRole('dialog')
  await dialog.getByRole('combobox').selectOption(id)
  assert.equal(await dialog.locator('option:checked').innerText(), 'R3 와이어 본더')
  await dialog.getByRole('button', { name: '취소' }).click()
  const reloaded = await page.context().browser().newPage({
    viewport: page.viewportSize(), deviceScaleFactor: testDpr, reducedMotion: 'reduce',
  })
  try {
    await reloaded.goto(page.url())
    await reloaded.getByRole('dialog').waitFor()
    await reloaded.reload()
    await reloaded.getByRole('dialog').getByRole('button', { name: '취소' }).click()
    await reloaded.getByRole('combobox', { name: '배치 항목 선택' }).selectOption(id)
    assert.equal(await reloaded.locator('.nametag').textContent(), 'R3 와이어 본더')
  } finally {
    await reloaded.close()
  }
  await cat.selectOption('사무 가구')
  await page.getByLabel('편집 구역').selectOption('lounge')
  await page.getByRole('button', { name: '벽·모서리', exact: true }).click()
  const loungeWest = page.getByRole('button', {
    name: before.world.rooms.lounge.label + ' 서쪽 벽',
    exact: true,
  })
  await loungeWest.press('Shift+ArrowLeft')
  await loungeWest.press('Shift+ArrowLeft')
  await page.getByRole('button', { name: '배치 저장' }).click()
  await page.getByText('배치를 저장했습니다.', { exact: true }).waitFor()
  const expanded = await native()
  assert.ok(expanded.world.rooms.lounge.bounds[0] < before.world.rooms.office.bounds[0])
  assert.ok(expanded.world.rooms.office.bounds[0] <= expanded.world.rooms.lounge.bounds[0])
  await page.getByLabel('추가할 공간 종류').selectOption('meeting')
  await page.getByRole('button', { name: '공간 추가', exact: true }).click()
  const added = await page.getByLabel('편집 구역').inputValue()
  assert.ok(!expanded.world.rooms[added])
  const roomLabel = await page.getByLabel('편집 구역').locator('option:checked').innerText()
  const topLeft = await pixel(roomLabel + ' 북서 모서리')
  const bottomRight = await pixel(roomLabel + ' 남동 모서리')
  const stage = await canvas.boundingBox()
  await page.getByRole('button', { name: '가구·설비', exact: true }).click()
  const panel = page.locator('[data-type="deskScreen"]')
  await panel.dragTo(canvas, {
    targetPosition: {
      x: topLeft.x + (bottomRight.x - topLeft.x) * 0.3 - stage.x,
      y: topLeft.y + (bottomRight.y - topLeft.y) * 0.16 - stage.y,
    },
  })
  await page.waitForFunction(() =>
    document.querySelector('[aria-label="배치 항목 선택"]').value.startsWith('deskScreen-'),
  )
  const panelId = await itemSelect.inputValue()
  await page.getByRole('button', { name: '배치 저장' }).click()
  await page.getByText('배치를 저장했습니다.', { exact: true }).waitFor()
  const withRoom = await native()
  assert.equal(withRoom.world.rooms[added].kind, 'meeting')
  assert.ok(Object.values(withRoom.world.items).some((i) => i.room === added && i.type === 'meetingTable'))
  assert.equal(withRoom.world.items[panelId].room, added)
  assert.ok(withRoom.world.items[panelId].tags.includes('partition'))
  const shots = process.env.AGENT_OFFICE_SCREENSHOTS
  if (shots) {
    await mkdir(shots, { recursive: true })
    await page.screenshot({ path: join(shots, 'space-editor.png') })
  }
}
