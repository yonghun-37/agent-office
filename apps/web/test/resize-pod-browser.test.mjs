import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { launchBrowser } from './browser.mjs'
import { startDemo } from './demo.mjs'

test('resize C.PKG in the decorator and seat a new agent by the automatic pod rule', { timeout: 120000 }, async t => {
  const demo = await startDemo('resize-pod-browser', { partTeams: true })
  t.after(() => demo.close())
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(15000)
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const office = async () => (await page.request.get(demo.url + '/api/office')).json()
  const area = 'part-cpkg'
  const label = 'C.PKG 파트'
  const before = await office()
  const part = before.parts.find(p => p.areaId === area)
  const [l, , r] = before.world.rooms[area].bounds
  const desks = Object.entries(before.world.items).filter(([, i]) => i.room === area && i.deskOwner)
  assert.equal(desks.length, 5)

  await page.addInitScript(label => {
    const paint = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, ...args) {
      if (text === label && this.canvas.getAttribute('aria-label') === '현장 평면 배치 편집') {
        window.partSignX = new DOMPoint(x, y).matrixTransform(this.getTransform()).x / this.canvas.width
      }
      return paint.call(this, text, x, y, ...args)
    }
  }, label)
  await page.goto(demo.url)
  await button('건너뛰기', page.getByRole('region', { name: '첫 방문 투어' })).click()
  await button('관리자 설정').click()
  await page.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
  await button('로그인').click()
  await button('건너뛰기', page.getByRole('region', { name: '관리자 투어' })).click()
  await page.getByRole('link', { name: '공간 꾸미기', exact: true }).click()
  await page.getByLabel('편집 구역').selectOption(area)
  await button('벽·모서리').click()
  const map = page.getByRole('group', { name: '배치 지도' })
  await map.scrollIntoViewIfNeeded()
  const west = button(label + ' 서쪽 벽', map), east = button(label + ' 동쪽 벽', map)
  await east.waitFor()
  await page.waitForFunction(() => Number.isFinite(window.partSignX))
  const shotDir = process.env.AGENT_OFFICE_R35_SHOT_DIR
  if (shotDir) await mkdir(shotDir, { recursive: true })
  const shot = name => shotDir && page.screenshot({ path: join(shotDir, 'r35-' + name + '.png') })
  await shot('before')

  const eastEdge = await east.boundingBox(), westEdge = await west.boundingBox()
  const pitch = (eastEdge.x - westEdge.x) / (r - l)
  const x = eastEdge.x + eastEdge.width / 2, y = eastEdge.y + eastEdge.height / 2
  const canvas = await map.getByLabel('현장 평면 배치 편집').boundingBox()
  const signX = await page.evaluate(() => window.partSignX)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 1.5 * pitch, y, { steps: 5 })
  await map.getByText('파트 영역은 최소 9×11.45 m 이상이어야 합니다', { exact: true }).waitFor()
  await shot('minimum')
  await page.mouse.move(x + 2 * pitch, y, { steps: 8 })
  await page.waitForFunction(expected => Math.abs(window.partSignX - expected) < 0.004, signX + pitch / canvas.width)
  await page.mouse.up()
  await shot('resized')

  await button('배치 저장').click()
  await page.getByText('배치를 저장했습니다.', { exact: true }).waitFor()
  const resized = await office()
  assert.equal(resized.world.rooms[area].bounds[2], r + 2)
  assert.equal(resized.world.rooms[area].podSeats, 5)
  for (const [id, item] of desks) {
    assert.equal(resized.world.items[id].deskOwner, item.deskOwner)
    assert.equal(resized.world.items[id].pose[0], item.pose[0] + 1)
  }

  await page.getByRole('link', { name: '에이전트', exact: true }).click()
  await button('새 에이전트').click()
  await button('빈 에이전트').click()
  await page.getByLabel('에이전트 ID', { exact: true }).fill('resize-pod-worker')
  await page.getByLabel('소속 파트').selectOption(part.id)
  await button('에이전트 저장').click()
  await page.getByText('에이전트를 저장했습니다.', { exact: true }).waitFor()
  const staffed = await office()
  const [left, , right] = staffed.world.rooms[area].bounds
  assert.deepEqual([left, right], [l, r + 2])
  assert.equal(staffed.world.rooms[area].podSeats, 6)
  const newDesk = staffed.world.items['pod-' + area + '-seat-5']
  assert.equal(newDesk.deskOwner, 'agent/resize-pod-worker')
  assert.equal(newDesk.pose[0], (left + right) / 2 - 0.84)
  assert.equal(newDesk.pose[3], -90)
  await page.getByRole('link', { name: '공간 꾸미기', exact: true }).click()
  await page.getByLabel('편집 구역').selectOption(area)
  await button('벽·모서리').click()
  await page.getByText('자동 배치', { exact: true }).waitFor()
  await shot('new-seat')

  const northEdge = await button(label + ' 북쪽 벽', map).boundingBox()
  const staffedPitch = ((await east.boundingBox()).x - (await west.boundingBox()).x) / (right - left)
  const lead = staffed.world.items[desks[0][0]]
  const leadX = northEdge.x + northEdge.width / 2
  const leadY = northEdge.y + northEdge.height / 2 + (lead.pose[2] - staffed.world.rooms[area].bounds[1]) * staffedPitch
  await button('가구·설비').click()
  await page.mouse.move(leadX, leadY)
  await page.mouse.down()
  await page.mouse.move(leadX - staffedPitch, leadY, { steps: 5 })
  await page.mouse.up()
  await button('벽·모서리').click()
  await page.getByText('수동 배치', { exact: true }).waitFor()
  await button('자동 배치로 되돌리기').click()
  await page.getByText('자동 배치', { exact: true }).waitFor()
  await button('배치 저장').click()
  await page.getByText('배치를 저장했습니다.', { exact: true }).waitFor()
  assert.deepEqual((await office()).world.items[desks[0][0]].pose, staffed.world.items[desks[0][0]].pose)
})
