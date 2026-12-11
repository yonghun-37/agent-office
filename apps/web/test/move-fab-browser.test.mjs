import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { launchBrowser, testDpr } from './browser.mjs'
import { startDemo } from './demo.mjs'

const button = (root, name) => root.getByRole('button', { name, exact: true })
const skip = (page, name) => button(page.getByRole('region', { name }), '건너뛰기').click()

test('drag C.PKG onto the office, snap to its shared wall, save and walk through the relocated gate',
  { timeout: 165000 }, async t => {
    const password = 'move-fab-browser'
    const layoutShots = process.env.AGENT_OFFICE_R53_SCREENSHOTS
    const demo = await startDemo(password, {
      ...(layoutShots && { ephemeral: false, testPorts: { bridge: 9430, upstream: 9431, model: 9432, mcp: 9433 } }),
      selectTool: () => ({ name: 'execute', args: { code:
        'const results = []; for (let i = 0; i < 4; i++) results.push(await tools.plant_clickhouse.clickhouse_query({sql:"SELECT 1 AS verified"})); return results' } }),
    })
    t.after(() => demo.close())
    const browser = await launchBrowser()
    t.after(() => browser.close())
    const shotDir = process.env.AGENT_OFFICE_R36_SHOT_DIR || process.env.AGENT_OFFICE_R36_SCREENSHOTS
    const options = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: shotDir || layoutShots ? 1 : testDpr }
    const editor = await browser.newPage({ ...options, reducedMotion: 'reduce' })
    const viewer = await browser.newPage(options)
    const office = async () => (await editor.request.get(demo.url + '/api/office')).json()
    const before = await office()
    const headers = { authorization: 'Bearer ' + password, 'content-type': 'application/json' }
    const detached = structuredClone(before)
    detached.world.rooms.cleanroom.bounds[0] += 2
    const revision = await fetch(demo.url + '/api/office')
    const blocked = await fetch(demo.url + '/api/office', {
      method: 'PUT', headers: { ...headers, 'if-match': revision.headers.get('etag') }, body: JSON.stringify(detached),
    })
    assert.equal(blocked.status, 422)
    assert.match(await blocked.text(), /사무실과 맞닿는 면이 없습니다/)
    const conversation = await fetch(demo.url + '/api/conversations', {
      method: 'POST', headers, body: JSON.stringify({ title: 'C.PKG 조회 동선' }),
    })
    assert.equal(conversation.status, 201)
    const session = await conversation.json()
    await viewer.goto(demo.url + '/c/' + session.id)
    await editor.goto(demo.url)
    await skip(editor, '첫 방문 투어')
    await button(editor, '관리자 설정').click()
    await editor.getByLabel('관리자 비밀번호').fill(password)
    await button(editor, '로그인').click()
    await skip(editor, '관리자 투어')
    await editor.getByRole('link', { name: '공간 꾸미기', exact: true }).click()
    const select = editor.getByLabel('편집 구역')
    const group = select.locator('option').filter({ hasText: 'FAB 전체' })
    await select.selectOption(await group.getAttribute('value'))
    await button(editor, '영역 이동').waitFor()
    await select.selectOption('bay-line-1')
    await button(editor, '영역 이동').waitFor()
    await select.selectOption('cleanroom')
    await button(editor, '벽·모서리').click()
    const map = editor.getByRole('group', { name: '배치 지도' })
    await map.scrollIntoViewIfNeeded()
    const stage = await map.boundingBox()
    const area = button(map, '영역 이동')
    const north = button(map, 'C.PKG 북쪽 벽')
    const [top, bottom] = await Promise.all([north.boundingBox(), button(map, 'C.PKG 남쪽 벽').boundingBox()])
    const [l, n, r, s] = before.world.rooms.cleanroom.bounds
    const pixels = (bottom.y - top.y) / (s - n)
    const handle = await area.boundingBox()
    const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2
    const shot = async name => {
      if (!shotDir) return
      await mkdir(shotDir, { recursive: true })
      await editor.screenshot({ path: join(shotDir, 'r36-' + name + '.png') })
    }
    await shot('before')
    const expectTop = dy => editor.waitForFunction(({ x, y }) => {
      const map = document.querySelector('[aria-label="배치 지도"]')
      const wall = map?.querySelector('[aria-label="C.PKG 북쪽 벽"]')
      if (!wall) return false
      const stage = map.getBoundingClientRect(), box = wall.getBoundingClientRect()
      return Math.abs(box.x - stage.x - x) < 0.2 && Math.abs(box.y - stage.y - y) < 0.2
    }, { x: top.x - stage.x, y: top.y - stage.y + dy * pixels })
    await editor.mouse.move(x, y)
    await editor.mouse.down()
    // The requested floor overlaps the office by two metres. Its closest connected
    // pose slides down the original facade, carrying the shower and its gates.
    await editor.mouse.move(x - 2 * pixels, y + 4 * pixels, { steps: 6 })
    await expectTop(4)
    const outline = map.locator('.guides.resolved polygon')
    await outline.waitFor()
    assert.equal(await outline.evaluate(el => getComputedStyle(el).stroke), 'rgb(22, 128, 95)')
    assert.equal(await map.locator('.cursor small').count(), 0)
    assert.deepEqual((await office()).world.rooms.cleanroom, before.world.rooms.cleanroom)
    if (layoutShots) {
      await mkdir(layoutShots, { recursive: true })
      await editor.screenshot({ path: join(layoutShots, 'fab-drag-1440x900.png') })
    }
    await editor.mouse.up()
    await editor.locator('.decor').getByText(/에어샤워.*옮겼습니다/).waitFor()
    assert.equal(await editor.getByRole('dialog').count(), 0)
    await button(editor, '실행 취소').click()
    await expectTop(0)
    assert.ok(await button(editor, '실행 취소').isDisabled())
    await button(editor, '다시 실행').click()
    await expectTop(4)
    await area.press('ArrowDown')
    await expectTop(4.25)
    await area.press('Shift+ArrowUp')
    await expectTop(3.25)
    await button(editor, '실행 취소').click()
    await button(editor, '실행 취소').click()
    await expectTop(4)
    await shot('after')
    await editor.setViewportSize({ width: 1920, height: 1080 })
    await map.scrollIntoViewIfNeeded()
    assert.ok((await area.boundingBox()).width > 0)
    if (layoutShots)
      await editor.screenshot({ path: join(layoutShots, 'fab-resolved-1920x1080.png') })
    await editor.setViewportSize({ width: 390, height: 844 })
    await map.scrollIntoViewIfNeeded()
    const mobile = await map.boundingBox()
    assert.ok(mobile.width > 0 && mobile.x >= -1 && mobile.x + mobile.width <= 391)
    await editor.setViewportSize(options.viewport)
    const live = viewer.waitForResponse(r => new URL(r.url()).pathname.endsWith('/office') && r.ok())
    await button(editor, '배치 저장').click()
    await editor.getByText('배치를 저장했습니다.', { exact: true }).waitFor()
    const saved = await office()
    assert.deepEqual(saved.world.rooms.cleanroom.bounds, [l, n + 4, r, s + 4])
    assert.deepEqual((await (await live).json()).world.rooms.cleanroom, saved.world.rooms.cleanroom)
    assert.deepEqual(saved.world.rooms.office.bounds, before.world.rooms.office.bounds)
    assert.deepEqual(saved.world.rooms['cleanroom-2'].bounds, before.world.rooms['cleanroom-2'].bounds)
    const [showerX, , showerZ] = saved.world.items.airlock.pose
    assert.equal(showerX, saved.world.rooms.office.bounds[2])
    assert.equal(showerX, saved.world.rooms.cleanroom.bounds[0])
    assert.ok(showerZ > Math.max(n + 4, saved.world.rooms.office.bounds[1]))
    assert.ok(showerZ < Math.min(s + 4, saved.world.rooms.office.bounds[3]))
    assert.notDeepEqual(saved.world.items.airlock.pose, before.world.items.airlock.pose)
    assert.equal(Object.values(saved.world.items).filter(i => i.gateFor === 'airlock').length, 2)

    await viewer.reload()
    const actor = 'agent/office-analyst'
    const desk = Object.keys(saved.world.items).find(id => saved.world.items[id].deskOwner === actor)
    await button(viewer, '사람 또는 장소 선택').click()
    const dialog = viewer.getByRole('dialog')
    await dialog.getByRole('combobox').selectOption(actor)
    await button(dialog, '위치 보기').click()
    const callout = viewer.locator('.callout')
    await viewer.locator('.callout[data-phase="대기"][data-place="' + desk + '"]').waitFor({ timeout: 50000 })
    await viewer.clock.setFixedTime(new Date())
    await viewer.evaluate(() => {
      const el = document.querySelector('.callout')
      const record = () => {
        const { phase, place, motion, suited } = el.dataset
        window.r36Motion.push({ phase, place, motion, suited })
      }
      window.r36Motion = []
      new MutationObserver(record).observe(el, { attributes: true })
      record()
    })
    assert.ok((await fetch(demo.url + '/api/conversations/' + session.id + '/prompt', {
      method: 'POST', headers, body: JSON.stringify({ text: 'C.PKG 연속 조회' }),
    })).ok)
    await callout.and(viewer.locator('[data-phase="환복"][data-place="airlock"]')).waitFor({ timeout: 60000 })
    const jobs = (await (await fetch(demo.url + '/api/snapshot')).json()).scene.assignments
      .filter(job => job.session === session.id && job.tool?.includes('clickhouse_query'))
    const machines = jobs.filter(job => saved.world.items[job.place]?.bay === 'bay-line-1')
    assert.equal(jobs.length, 4)
    assert.ok(jobs.every(job => job.status === 'succeeded'))
    assert.ok(machines.length >= 1)
    await viewer.locator('.callout[data-phase="작업"][data-suited="true"][data-place="' + machines[0].place + '"]')
      .waitFor({ timeout: 90000 })
    const motion = await viewer.evaluate(() => window.r36Motion)
    const badge = motion.findIndex(row => row.place === 'airlock' && row.motion === 'scan_badge')
    const gown = motion.findIndex(row => row.place === 'airlock' && row.phase === '환복')
    const work = motion.findIndex(row => row.place === machines[0].place && row.phase === '작업' && row.suited === 'true')
    assert.ok(badge > 0 && badge < gown && gown < work, JSON.stringify(motion))
  })
