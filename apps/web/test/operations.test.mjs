import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { launchBrowser, testDpr } from './browser.mjs'
import { startDemo } from './demo.mjs'
import { listen } from '../../../scripts/test-network.mjs'

test(
  'two real projects isolate questions, replay, tool statistics and webhook delivery',
  { timeout: 540000 },
  async (t) => {
    const admin = 'operations-test'
    const a = await startDemo(admin, {
      settings: true,
    })
    t.after(() => a.close())
    const b = await startDemo(admin, {
      settings: true,
      upstreamOnly: true,
    })
    t.after(() => b.close())
    const received = []
    const receiver = createServer(async (req, res) => {
      let payload = ''
      for await (const chunk of req) payload += chunk
      received.push(JSON.parse(payload))
      res.writeHead(204).end()
    })
    const receiverUrl = await listen(receiver)
    t.after(() => new Promise((ok) => receiver.close(ok)))
    const browser = await launchBrowser()
    t.after(() => browser.close())
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: testDpr,
      reducedMotion: 'reduce',
      colorScheme: 'light',
    })
    page.setDefaultTimeout(45000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const get = async (path) => (await fetch(a.url + '/api/' + path)).json()
    async function login() {
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('관리자 비밀번호').fill(admin)
      await dialog.getByRole('button', { name: '로그인', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
    }
    async function question(text, needsLogin) {
      const input = page.getByLabel('후속 질문')
      await input.fill(text)
      await input.press('Enter')
      if (needsLogin) await login()
      await page.locator('.record').getByText('조회 결과를 확인했습니다.', { exact: true }).waitFor()
    }
    async function shots(name) {
      const folder = process.env.AGENT_OFFICE_R9_SCREENSHOTS
      if (!folder) return
      await mkdir(folder, { recursive: true })
      for (const theme of ['light', 'dark']) {
        if ((await page.locator('html').getAttribute('data-theme')) !== theme)
          await page.getByRole('button', { name: theme === 'light' ? '밝은 화면' : '어두운 화면' }).click()
        await page.locator('html[data-theme=' + theme + ']').waitFor()
        if (
          name === 'projects' &&
          (await page.getByLabel('프로젝트 전환').getAttribute('aria-expanded')) !== 'true'
        )
          await page.getByLabel('프로젝트 전환').click()
        await page.screenshot({ path: join(folder, name + '-' + theme + '.png') })
      }
    }
    assert.equal((await get('snapshot')).capabilities.version, '2.3.2')
    await page.goto(a.url)
    await question('A 라인 수율을 확인해 주세요', true)
    await page.getByRole('button', { name: '관리자 설정' }).click()
    await page.getByRole('link', { name: '프로젝트', exact: true }).click()
    await page.getByText('이미 실행 중인 opencode에 연결', { exact: true }).click()
    await page.getByLabel('연결 이름').fill('B 생산 현장')
    await page.getByLabel('opencode URL').fill(b.connection.url)
    await page.getByLabel('로컬 프로젝트 경로').fill(b.project)
    await page.getByLabel('서버 비밀번호').fill(b.connection.password)
    await page.getByRole('button', { name: '연결', exact: true }).click()
    await page.getByText('프로젝트를 추가했습니다.').waitFor()
    await page.getByRole('link', { name: '화면 · 제목', exact: true }).click()
    const bubbles = page.getByLabel('표시 방식')
    const cutaway = page.getByLabel('설비 내부 보기')
    const themeLink = page.getByRole('link', { name: '사무실 테마는 왼쪽 메뉴에서 바꿀 수 있습니다' })
    const lighting = page.getByRole('group', { name: '시간대' })
    await bubbles.selectOption('compact')
    await cutaway.selectOption('always')
    await page.getByRole('button', { name: '변경 저장' }).click()
    await page.getByText('저장했습니다.', { exact: true }).waitFor()
    await themeLink.click()
    await lighting.getByRole('button', { name: '밤', exact: true }).click()
    await lighting.getByRole('button', { name: '밤', pressed: true }).waitFor()
    await page.getByRole('button', { name: '관리자 설정' }).click()
    await page.getByRole('link', { name: '알림', exact: true }).click()
    await page.getByLabel('채널 사용').check()
    await page.getByLabel('웹훅 URL').fill(receiverUrl + '/receiver')
    await page.getByLabel('답변 완료', { exact: true }).check()
    await page.getByLabel('알림 링크 주소').fill(a.url)
    await page.getByRole('button', { name: '알림 설정 저장' }).click()
    await page.getByText('알림 설정을 저장했습니다.').waitFor()
    await shots('notifications')
    const darkTheme = page.getByRole('button', { name: '어두운 화면', exact: true })
    if (await darkTheme.isVisible()) await darkTheme.click()
    await page.getByRole('link', { name: '현장으로 돌아가기' }).click()
    await page.getByLabel('프로젝트 전환').click()
    await shots('projects')
    const second = (await get('projects')).projects.find((p) => p.name === 'B 생산 현장')
    assert.equal((await get('projects/' + second.id + '/snapshot')).capabilities.version, '2.3.2')
    await page.getByRole('link', { name: 'B 생산 현장', exact: true }).click()
    await page.getByRole('heading', { name: '새 대화' }).waitFor()
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
    await page.goto(a.url + '/p/' + second.id + '/settings/avatars/?actor=agent%2Foffice-researcher')
    await page.getByRole('dialog').getByRole('button', { name: '취소' }).click()
    await page.getByLabel('머리', { exact: true }).waitFor()
    const appearance = new URL(page.url())
    assert.equal(appearance.pathname, '/p/' + second.id + '/settings/agents')
    assert.equal(appearance.searchParams.get('actor'), 'agent/office-researcher')
    assert.equal(appearance.hash, '#appearance')
    await page.getByRole('link', { name: '화면 · 제목', exact: true }).click()
    assert.equal(await bubbles.inputValue(), 'full')
    assert.equal(await cutaway.inputValue(), 'working')
    const secondOffice = await get('projects/' + second.id + '/office')
    await themeLink.click()
    assert.equal(await lighting.getByRole('button', { pressed: true }).getAttribute('value'), secondOffice.display.lighting.mode)
    await page.getByRole('button', { name: '현장으로 돌아가기' }).click()
    await question('B 라인 출하 이력을 확인해 주세요', true)
    await page.getByLabel('최근 알림 · 읽지 않은 알림 1건', { exact: true }).click()
    const projectLink = page.getByRole('region', { name: '최근 알림' }).getByRole('link', { name: '대화 열기' })
    const scopedURL = new URL(await projectLink.getAttribute('href'), a.url)
    assert.ok(scopedURL.pathname.startsWith('/p/' + second.id + '/c/'))
    await projectLink.click()
    await page.waitForURL(scopedURL.href)
    await page.reload()
    await page.getByRole('heading', { name: 'B 라인 출하 이력을 확인해 주세요' }).waitFor()
    await page.locator('.chat-reply').getByText('조회 결과를 확인했습니다.', { exact: true }).waitFor()
    await page.getByRole('link', { name: '리포트', exact: true }).click()
    await page
      .locator('.ops-page')
      .getByText('B 라인 출하 이력을 확인해 주세요', { exact: true })
      .first()
      .waitFor()
    assert.ok(!(await page.locator('.ops-page').innerText()).includes('A 라인 수율'))
    await page.getByLabel('프로젝트 전환').click()
    await page.getByRole('link', { name: 'hbm-analysis', exact: true }).click()
    await page
      .locator('.ops-page')
      .getByText('A 라인 수율을 확인해 주세요', { exact: true })
      .first()
      .waitFor()
    assert.ok(!(await page.locator('.ops-page').innerText()).includes('B 라인 출하'))
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
    await page.getByRole('button', { name: '현장으로 돌아가기' }).click()
    await page.getByRole('button', { name: '관리자 설정' }).click()
    await login()
    await page.getByRole('link', { name: '화면 · 제목', exact: true }).click()
    assert.equal(await bubbles.inputValue(), 'compact')
    assert.equal(await cutaway.inputValue(), 'always')
    await themeLink.click()
    await lighting.getByRole('button', { name: '밤', pressed: true }).waitFor()
    await page.getByRole('button', { name: '현장으로 돌아가기' }).click()
    await page.getByRole('button', { name: '새 대화', exact: true }).click()
    await question('R9-FAIL 없는 테이블을 조회해 주세요', false)
    await t.waitFor(async () => {
      const { rows } = await get('projects/default/stats')
      return rows.some(row => row.tool.includes('clickhouse_query') && row.equipment && row.failures > 0)
    })
    const scene = page.getByRole('region', { name: '3D 현장' })
    await scene.locator('canvas').waitFor()
    assert.equal(await scene.getByText('!', { exact: true }).count(), 0)
    await t.waitFor(() => received.length > 0, { timeout: 10000 })
    const result = received.find(n => n.question === 'R9-FAIL 없는 테이블을 조회해 주세요')
    assert.equal(result?.title, '답변 완료')
    assert.equal(result.link, a.url + '/c/' + result.sessionID)
    assert.deepEqual(received.map(n => n.kind), ['finished'])
    await page.getByRole('link', { name: '리포트', exact: true }).click()
    await page
      .locator('.ops-page')
      .getByText('R9-FAIL 없는 테이블을 조회해 주세요', { exact: true })
      .first()
      .waitFor()
    await shots('report')
    const markdown = await page.getByRole('link', { name: 'Markdown 내보내기' }).getAttribute('href')
    const exported = await page.request.get(new URL(markdown, page.url()).href)
    assert.match(await exported.text(), /A 라인 수율을 확인해 주세요/)
    assert.match(await exported.text(), /\/p\/default\/replay\//)
    await page.emulateMedia({ media: 'print' })
    assert.equal(await page.locator('.print-period').isVisible(), true)
    assert.equal(await page.locator('.sidebar').isVisible(), false)
    await page.emulateMedia({ media: 'screen' })
    await page.locator('.report-line').filter({ hasText: 'A 라인 수율을 확인해 주세요' }).first().click()
    const slider = page.getByRole('slider', { name: '재생 단계' })
    await slider.waitFor()
    const max = Number(await slider.getAttribute('max'))
    assert.ok(max > 3)
    const seek = async (n) => {
      await slider.evaluate((input, value) => {
        input.value = String(value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }, n)
      await page.locator('[data-replay-step="' + n + '"]').waitFor()
    }
    await seek(0)
    assert.equal(await page.locator('.record li').count(), 0)
    await scene.locator('canvas').waitFor()
    await seek(max)
    await page.locator('.record').getByText('조회 결과를 확인했습니다.', { exact: true }).waitFor()
    const session = page.url().split('/replay/')[1].split('?')[0]
    const params = new URL(page.url()).search
    const { steps } = await get('projects/default/history/' + session + params)
    const work = steps.findIndex((s) => s.kind === 'tool.start' && s.tool.includes('clickhouse_query'))
    assert.ok(work >= 0)
    await seek(work + 1)
    // This single context-free SELECT now runs on the caller's own workstation.
    await scene.getByText(/장비 0대 가동/).waitFor()
    const desk = await scene.locator('.part-legend [data-kind="work"][data-motion="typing"]').first().getAttribute('data-place')
    assert.ok(desk && (await get('office')).world.items[desk].deskOwner)
    await shots('replay')
    const headers = { authorization: 'Bearer ' + admin, 'content-type': 'application/json' }
    const create = await fetch(a.url + '/api/conversations', {
      method: 'POST',
      headers,
      body: JSON.stringify({ title: '재생 중 새 조사' }),
    })
    assert.equal(create.status, 201)
    const liveSession = await create.json()
    assert.ok(
      (
        await fetch(a.url + '/api/conversations/' + liveSession.id + '/prompt', {
          method: 'POST',
          headers,
          body: JSON.stringify({ text: '재생 중 새 조사' }),
        })
      ).ok,
    )
    await page.locator('.session-name').filter({ hasText: '재생 중 새 조사' }).waitFor()
    assert.equal(await slider.inputValue(), String(work + 1))
    await seek(0)
    await scene.getByText(/장비 0대 가동/).waitFor()
    await page.getByLabel('재생 속도').selectOption({ label: '16×' })
    await page.getByRole('button', { name: '재생', exact: true }).click()
    await page.locator('[data-replay-step="' + max + '"]').waitFor()
    await page.getByRole('button', { name: '실시간으로 돌아가기' }).click()
    await scene.locator('canvas').waitFor()
    assert.equal(await scene.getByText('!', { exact: true }).count(), 0)
    await page.getByRole('link', { name: '도구 통계', exact: true }).click()
    await page.locator('tbody tr').filter({ hasText: 'clickhouse_query' }).first().waitFor()
    assert.ok((await get('projects/' + second.id + '/stats')).rows.every((row) => row.failures === 0))
    const friendlyCause = /^(실행 실패|MCP 서버 또는 도구 사용 불가) ↗$/
    const failedQuery = page
      .locator('tbody tr')
      .filter({ hasText: 'clickhouse_query' })
      .filter({ has: page.getByRole('link', { name: friendlyCause }) })
    await failedQuery.getByRole('link', { name: friendlyCause }).waitFor()
    assert.equal(await failedQuery.getByText(/no such table/).count(), 0)
    await failedQuery.locator('summary').filter({ hasText: '오류 원문' }).click()
    await failedQuery.locator('details[open] pre').filter({ hasText: 'no such table' }).waitFor()
    await shots('stats')
    await page.getByLabel('집계 기준').selectOption('agent')
    await page.locator('tbody tr').filter({ hasText: 'analyst' }).first().waitFor()
    assert.deepEqual(errors, [])
  },
)
