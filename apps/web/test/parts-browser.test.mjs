import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { launchBrowser, testDpr } from './browser.mjs'
import { lineQuery, startDemo } from './demo.mjs'

const partNames = ['C.PKG 파트', 'S.PKG 파트', 'TEST 파트', '신뢰성/평가 파트']
const question = '오늘 HBM OO 제품 불량 현황 요약해줘'

test(
  'four-part layout and native question routing on a real OpenCode project',
  { timeout: 420000 },
  async (t) => {
    const demo = await startDemo('parts-browser-password', { selectTool: lineQuery })
    let browser, page
    t.after(async () => {
      try {
        await browser?.close()
      } finally {
        await demo.close()
      }
    })
    const agents = join(demo.project, '.opencode', 'agents')
    for (const name of ['c-pkg-lead', 'hbm-lead', 'measurement-lead']) {
      await copyFile(join(agents, 'office-analyst.md'), join(agents, name + '.md'))
    }
    assert.equal((await demo.reload()).status, 204)
    browser = await launchBrowser()
    const folder = process.env.AGENT_OFFICE_PARTS_SCREENSHOTS
    page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: testDpr,
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(30000)
    const errors = []
    page.on('pageerror', (e) => {
      errors.push(e.message)
      t.diagnostic(e.message)
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const link = (name) => page.getByRole('link', { name, exact: true })
    const json = async (path) => {
      const r = await fetch(demo.url + '/api/' + path)
      assert.ok(r.ok, path + ' returned ' + r.status)
      return r.json()
    }
    async function shot(name) {
      if (!folder) return
      await mkdir(folder, { recursive: true })
      await page.screenshot({ path: join(folder, 'r13-' + name + '.png'), scale: 'css' })
    }
    async function locate(id) {
      await button('사람 또는 장소 선택').click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('combobox').selectOption(id)
      await dialog.getByRole('button', { name: '위치 보기' }).click()
    }
    async function save() {
      await button('변경 저장').click()
      await page.getByText('저장했습니다.', { exact: true }).waitFor()
    }
    // Observe the strings actually painted on the editor canvas and live sign textures.
    await page.addInitScript(() => {
      const paint = CanvasRenderingContext2D.prototype.fillText
      window.planLabels = new Set()
      window.sceneLabels = new Set()
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
        const label = this.canvas.getAttribute?.('aria-label')
        if (label === '현장 평면 배치 편집') window.planLabels.add(text)
        else if (!this.canvas.isConnected) window.sceneLabels.add(text)
        return paint.call(this, text, ...args)
      }
    })
    try {
      await page.goto(demo.url)
      await button('레이아웃 만들기').click()
      await page.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
      await button('로그인').click()
      const wizard = page.getByRole('dialog', { name: '레이아웃 만들기' })
      // Exercise redistribution of the five existing agents across four parts.
      await wizard.getByLabel('기본 팀 구성 (5명)').uncheck()
      await wizard.getByLabel('회의실 수').fill('2')
      await wizard.getByLabel('휴게실 수').fill('1')
      await wizard.getByLabel('사무 공간 수').fill('4')
      for (const [i, name] of partNames.entries())
        await wizard.getByLabel('파트 ' + (i + 1) + ' 이름').fill(name)
      for (const id of ['hbm', 'test', 'reliability'])
        await wizard
          .locator('input[type=checkbox][value="' + id + '"]')
          .first()
          .check()
      await wizard.getByRole('button', { name: '미리보기' }).click()
      const preview = wizard.getByRole('heading', { name: '배치 미리보기' })
      const error = wizard.getByRole('alert')
      await preview.or(error).first().waitFor({ timeout: 90000 })
      assert.ok(await preview.isVisible(), (await error.allTextContents()).join(' '))
      await shot('wizard')
      await wizard.getByRole('button', { name: '배치 적용' }).click()
      await page.waitForFunction((names) => names.every((s) => window.planLabels.has(s)), partNames)
      await button('실행 취소').click()
      assert.ok(await button('배치 저장').isDisabled())
      await button('다시 실행').click()
      await shot('office-plan')
      await button('배치 저장').click()
      await page.getByText('배치를 저장했습니다.', { exact: true }).waitFor({ timeout: 60000 })
      const office = await json('office')
      const [pkg, spkg, testPart] = office.parts
      assert.deepEqual(
        office.parts.map((p) => p.name),
        partNames,
      )
      assert.deepEqual(
        office.parts.map((p) => p.lineIds),
        [['cpkg'], ['spkg'], ['test'], ['reliability']],
      )
      assert.ok(office.parts.every((p) => p.leadAgent?.startsWith('agent/') && p.memberIds.length >= 1))
      assert.deepEqual(office.parts.flatMap(p => p.memberIds).sort(), [
        'agent/c-pkg-lead', 'agent/hbm-lead', 'agent/measurement-lead', 'agent/office-analyst', 'agent/office-researcher',
      ])
      assert.equal(Object.values(office.world.rooms).filter((r) => r.kind === 'meeting').length, 2)
      assert.equal(Object.values(office.world.rooms).filter((r) => r.kind === 'lounge').length, 1)
      assert.deepEqual(
        JSON.parse(await readFile(join(demo.project, '.agent-office', 'office.json'))).parts,
        office.parts,
      )

      await link('에이전트').click()
      await button('새 에이전트').click()
      await button('빈 에이전트').click()
      await page.getByLabel('에이전트 ID', { exact: true }).fill('part-worker')
      await page.getByLabel('소속 파트').selectOption(spkg.id)
      await page.getByText('외형 · 자리', { exact: true }).click()
      await page.getByLabel('아바타 프리셋').selectOption('query')
      await button('에이전트 저장').click()
      await page.getByText('에이전트를 저장했습니다.', { exact: true }).waitFor()
      const withWorker = await json('office')
      const worker = 'agent/part-worker'
      const desk = Object.keys(withWorker.world.items).find(id => withWorker.world.items[id].deskOwner === worker)
      assert.equal(withWorker.world.items[desk].room, spkg.areaId)
      assert.equal(withWorker.parts.find(p => p.memberIds.includes(worker)).id, spkg.id)
      assert.equal(withWorker.avatars[worker].preset, 'query')
      page.once('dialog', dialog => dialog.accept())
      await button('에이전트 삭제').click()
      await page.getByText('에이전트를 삭제했습니다.', { exact: true }).waitFor()
      const restored = await json('office')
      assert.deepEqual(Object.values(restored.world.items).filter(item => item.room === spkg.areaId && item.type === 'workstation').map(item => item.deskOwner).sort(), [...spkg.memberIds].sort())
      assert.ok(!restored.parts.some(p => p.memberIds.includes(worker)))

      await link('조직 · 파트').click()
      await page.getByLabel('편집할 파트').selectOption(pkg.id)
      await page.getByRole('checkbox', {name:'TEST',exact:true}).check()
      await page.getByLabel('편집할 파트').selectOption(spkg.id)
      assert.equal(await page.getByRole('checkbox', {name:'TEST',exact:true}).isChecked(), false)
      await save()
      await shot('organization-settings')
      await link('라우팅').click()
      await page.getByRole('heading', { name: '배분 방식' }).waitFor()
      assert.equal(await page.getByLabel('편집할 파트').count(), 0)
      assert.ok(await page.getByRole('radio', { name: '규칙만', exact: true }).isChecked())
      assert.equal(await button('팀 리더 만들기').count(), 0)
      assert.ok(await link('새 에이전트의 팀 리더 템플릿').isVisible())
      await button('규칙 추가').click()
      const addedRule = office.routing.rules.length + 1
      await page.getByLabel('패턴 ' + addedRule, { exact: true }).fill('적층 메모리')
      await page.getByLabel('대상 파트 ' + addedRule).selectOption(spkg.id)
      await page.getByLabel('예시 질문').fill(question)
      await page.locator('output').filter({ hasText: 'S.PKG 파트 · 규칙: HBM' }).waitFor()
      await save()
      const configured = await json('office')
      assert.deepEqual(configured.parts.find(p => p.id === pkg.id).lineIds, ['cpkg','test'])
      assert.deepEqual(configured.parts.find(p => p.id === spkg.id).lineIds, ['spkg'])
      await page.locator('output').scrollIntoViewIfNeeded()
      await shot('routing-settings')
      await link('현장으로 돌아가기').click()
      await page.locator('.company-brand').getByText('삼성전자', { exact: true }).waitFor()
      await page.waitForFunction((names) => names.every((s) => window.sceneLabels.has(s)), partNames, {
        timeout: 60000,
      })
      await locate('entrance')
      await shot('lobby')
      await locate(office.lines.find((line) => line.id === 'spkg').bayIds[0])
      await page.getByText('파트 범례', { exact: true }).click()
      const legend = page.getByRole('list', { name: '파트별 담당 라인' })
      const mapping = legend.getByRole('listitem').filter({ hasText: 'S.PKG 파트' })
      assert.match(await mapping.innerText(), /S\.PKG.*HBM/)
      await shot('fab-lines')
      await page.getByText('파트 범례', { exact: true }).click()
      await page.getByLabel('파트 필터').selectOption(spkg.id)
      await page.getByText('사무실 ' + spkg.memberIds.length + '명', { exact: true }).waitFor()
      const editor = page.getByLabel('후속 질문')
      const chip = page.getByLabel('질문 담당 파트')
      await editor.fill(question)
      assert.equal(await chip.inputValue(), spkg.id)
      await chip.selectOption(pkg.id)
      assert.equal(await chip.inputValue(), pkg.id)
      await button('자동 선택').click()
      assert.equal(await chip.inputValue(), spkg.id)
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await editor.press('Enter')
      await page
        .locator('.chat-reply')
        .getByText('조회 결과를 확인했습니다.', { exact: true })
        .first()
        .waitFor({ timeout: 60000 })
      const [session] = (await json('conversations')).data
      assert.deepEqual(
        [session.routing.partId, session.routing.source, session.routing.pattern],
        [spkg.id, 'rule', 'HBM'],
      )
      const turns = async () =>
        (await demo.client.messages(session.id)).data.filter(
          (m) => m.type === 'assistant' && m.content?.some((block) => block.type === 'text'),
        )
      assert.equal((await turns()).at(-1).agent, spkg.leadAgent.slice(6))
      const assignments = (await json('snapshot')).scene.assignments.filter(
        (a) => a.session === session.id && a.spot,
      )
      assert.ok(assignments.length, 'the real MCP query received a work spot')
      const bayIds = office.lines.find((l) => l.id === 'spkg').bayIds
      for (const a of assignments) {
        assert.equal(a.partId, spkg.id)
        assert.ok(spkg.memberIds.includes(a.actor), a.actor)
        if (office.activities[a.activity].zone === 'cleanroom') {
          for (const id of [a.place, ...a.tour]) assert.ok(office.world.items[id].type === 'queryTool' || bayIds.includes(office.world.items[id]?.bay), id)
        }
      }
      // Follow the actual assignment. The actor's status names the machine upon arrival.
      const work = assignments.find((a) => office.activities[a.activity].zone === 'cleanroom')
      assert.ok(work, 'the nested clickhouse_query received a cleanroom assignment')
      await page
        .locator('[data-actor="' + work.actor + '"] .work-chip')
        .first()
        .click()
      await button('위치 보기').click()
      const mappedNames = new Set([work.place, ...work.tour].map((id) => office.world.items[id].label))
      await page.waitForFunction(
        (names) => {
          const phase = document.querySelector('.callout small')?.textContent.trim()
          return phase && names.some((name) => phase.includes(name)) && phase.includes('작업')
        },
        [...mappedNames],
        { timeout: 120000 },
      )
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await chip.selectOption(testPart.id)
      await page
        .locator('.route-chip')
        .getByText(/직접 선택$/)
        .waitFor()
      await editor.fill('HBM 측정값도 다시 확인해줘')
      await editor.press('Enter')
      await page
        .locator('.chat-reply')
        .getByText('조회 결과를 확인했습니다.', { exact: true })
        .nth(1)
        .waitFor({ timeout: 60000 })
      const detail = await json('conversations/' + session.id)
      assert.deepEqual(
        detail.routingHistory.map((r) => [r.partId, r.source]),
        [
          [spkg.id, 'rule'],
          [testPart.id, 'override'],
        ],
      )
      assert.ok((await turns()).some((m) => m.agent === testPart.leadAgent.slice(6)))
      await button('새 대화').click()
      await editor.fill(question)
      await chip.selectOption(pkg.id)
      await editor.press('Enter')
      await page
        .locator('.chat-reply')
        .getByText('조회 결과를 확인했습니다.', { exact: true })
        .first()
        .waitFor({ timeout: 60000 })
      const manual = (await json('conversations')).data.find((other) => other.id !== session.id)
      assert.deepEqual([manual.routing.partId, manual.routing.source], [pkg.id, 'override'])
      assert.equal((await demo.client.session(manual.id)).agent, pkg.leadAgent.slice(6))
      await button('관리자 설정').click()
      await link('화면 · 제목').click()
      await page.getByLabel('회사 이름').fill('패키징연구소')
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect x="2" y="2" width="20" height="20" rx="3" fill="#436980"/></svg>'
      await page
        .getByLabel('로고 이미지')
        .setInputFiles({ name: 'test-mark.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) })
      await page.getByAltText('회사 로고 미리보기').waitFor()
      await save()
      assert.match((await json('office')).brand.logo, /^data:image\/png;base64,/)
      await link('라우팅').click()
      await link('새 에이전트의 팀 리더 템플릿').click()
      await button('팀 리더').click()
      await page.getByText('팀 리더를 만들었습니다.', { exact: true }).waitFor()
      assert.equal((await json('office')).routing.leaderAgent, 'agent/team-lead')
      await link('라우팅').click()
      assert.ok(await page.getByRole('radio', { name: '팀 리더 배분', exact: true }).isChecked())
      await link('에이전트 편집 →').click()
      await page.getByRole('region', { name: '에이전트 편집' }).getByRole('heading', { name: '팀 리더', exact: true }).waitFor()
      await link('현장으로 돌아가기').click()
      await page.getByRole('img', { name: '패키징연구소' }).waitFor()
      assert.deepEqual(errors, [])
    } catch (error) {
      t.diagnostic((await page.locator('body').innerText()).slice(-1800))
      throw error
    }
  },
)
