import assert from 'node:assert/strict'

// Use the editor's visible wall handles to locate a floor point in its top view.
// Reading the persisted document verifies the native save independently of the UI.
export async function runDecorFlow(page, viewer) {
  await page.getByRole('link', { name: '공간 꾸미기' }).click()
  const native = async () => (await page.request.get(new URL('/api/office', page.url()).href)).json()
  const before = await native()
  const canvas = page.getByRole('group', { name: '배치 지도' })
  const cat = page.getByLabel('카탈로그 분류')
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
    x: nw.x + ((45 - l) * (se.x - nw.x)) / (r - l) - rect.x,
    y: nw.y + ((3 - n) * (se.y - nw.y)) / (s - n) - rect.y,
  }
  await page.getByRole('button', { name: '가구·설비', exact: true }).click()
  await page.locator('[data-type="pkg-wire-bonder"]').dragTo(canvas, { targetPosition: drop })
  const itemSelect = page.getByRole('combobox', { name: '배치 항목 선택' })
  await page.waitForFunction(() =>
    document.querySelector('[aria-label="배치 항목 선택"]').value.startsWith('pkg-wire-bonder-'),
  )
  const id = await itemSelect.inputValue()
  assert.ok(!before.world.items[id])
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
  const east = await pixel(before.world.rooms.meeting.label + ' 동쪽 벽')
  const west = await pixel(before.world.rooms.meeting.label + ' 서쪽 벽')
  const width = before.world.rooms.meeting.bounds[2] - before.world.rooms.meeting.bounds[0]
  await page.mouse.move(east.x, east.y)
  await page.mouse.down()
  await page.mouse.move(east.x + ((east.x - west.x) / width) * 0.5, east.y, { steps: 4 })
  await page.mouse.up()
  await page.getByRole('button', { name: '배치 저장' }).click()
  await page.getByText('배치를 저장했습니다.', { exact: true }).waitFor()
  const saved = await native()
  assert.equal(saved.world.items[id].pose[3], 90)
  assert.equal(saved.world.items[id].label, 'R3 와이어 본더')
  assert.ok(saved.world.rooms.meeting.bounds[2] > before.world.rooms.meeting.bounds[2])
  assert.equal(saved.world.walls['meeting-east-north'].from[0], saved.world.rooms.meeting.bounds[2])
  await viewer.getByRole('button', { name: '사람 또는 장소 선택' }).click()
  const dialog = viewer.getByRole('dialog')
  await dialog.getByRole('combobox').selectOption(id)
  assert.equal(await dialog.locator('option:checked').innerText(), 'R3 와이어 본더')
  await dialog.getByRole('button', { name: '취소' }).click()
  const reloaded = await page.context().browser().newPage({ viewport: page.viewportSize() })
  try {
    await reloaded.goto(page.url())
    await reloaded.reload()
    await reloaded.getByRole('combobox', { name: '배치 항목 선택' }).selectOption(id)
    assert.equal(await reloaded.locator('.nametag').textContent(), 'R3 와이어 본더')
  } finally {
    await reloaded.close()
  }
}
