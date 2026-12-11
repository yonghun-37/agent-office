import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test, { after, before } from 'node:test'
import { launchBrowser, testDpr } from './browser.mjs'
import { startDemo } from './demo.mjs'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const api = async (demo, path) => {
  const response = await fetch(demo.url + '/api/' + path)
  assert.ok(response.ok, path + ' ' + response.status)
  return response.json()
}
async function capture(page, name) {
  const dir = process.env.AGENT_OFFICE_R24_SCREENSHOTS
  if (!dir) return
  await mkdir(dir, { recursive: true })
  await page.screenshot({ path: join(dir, 'r24-' + name + '.png'), scale: 'css' })
}
let browser
before(async () => { browser = await launchBrowser() })
after(() => browser?.close())

async function openPage(t, demo, reducedMotion = 'no-preference') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: testDpr, reducedMotion })
  t.after(() => page.close())
  await page.addInitScript(() => {
    for (const kind of ['viewer', 'admin']) localStorage.setItem('agent-office:tour:' + kind, 'done')
  })
  await page.goto(demo.url)
  return page
}
async function login(page, demo) {
  await page.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
  await button(page, '로그인').click()
}

test('demo part agents prepare, delegate, replay, and respect the display setting', { timeout: 180000 }, async t => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const demo = await startDemo('team-activity-test', { partTeams: true, routingMode: 'rules-only',
    async selectTool(prompt, tools) {
      if (tools.includes('subagent') && prompt.includes('R24-HBM')) await gate
    },
  })
  t.after(() => { release(); return demo.close() })
  const page = await openPage(t, demo)
  await page.getByText('사무실 11명', { exact: true }).waitFor()
  const office = await api(demo, 'office')
  assert.deepEqual(office.parts.map(p => p.memberIds.length), [5, 5])
  assert.equal((await api(demo, 'native/agents')).ids.length, 11)
  await capture(page, 'office')
  await page.getByLabel('파트 필터').selectOption('spkg')
  await page.getByText('파트 범례', { exact: true }).click()
  const question = page.getByLabel('후속 질문')
  await question.fill('R24-HBM 적층 불량과 수율을 조사해줘')
  assert.equal(await page.getByLabel('질문 담당 파트').inputValue(), 'spkg')
  await page.evaluate(() => {
    window.firstTeamWalk = new Map()
    const watcher = new MutationObserver(() => {
      for (const n of document.querySelectorAll('.part-legend [data-kind="ambient"][data-motion="walk"]')) {
        if (!window.firstTeamWalk.has(n.dataset.actor)) window.firstTeamWalk.set(n.dataset.actor, Date.now())
      }
      if (window.firstTeamWalk.size === 5) watcher.disconnect()
    })
    watcher.observe(document.querySelector('.part-legend'), { childList: true, subtree: true, attributes: true })
  })
  await question.press('Enter')
  await login(page, demo)
  const team = '.part-legend [data-actor^="agent/spkg-"]'
  const members = page.locator(team)
  await page.waitForFunction(sel => document.querySelectorAll(sel).length === 5, team)
  const view = () => members.evaluateAll(nodes => nodes.map(n => [n.dataset.actor, n.dataset.place, n.dataset.kind]).sort())
  const prepared = await view()
  assert.ok(prepared.every(([, , kind]) => kind === 'ambient'))
  await page.waitForFunction(() => window.firstTeamWalk.size === 5)
  const start = (await api(demo, 'snapshot')).scene.timeline.find(s => s.timelineKind === 'prompt').created
  const lag = await page.evaluate(t0 => Math.max(...window.firstTeamWalk.values()) - t0, start)
  assert.ok(lag <= 2000, 'Last S.PKG member started walking at ' + lag + ' ms')
  t.diagnostic('All five S.PKG members walking by ' + lag + ' ms from native prompt')
  await capture(page, 'hbm-preparation')
  // Record a seekable native step after the entire team has left its desks.
  await page.waitForFunction(t0 => Date.now() >= t0 + 2100, start)
  release()
  await page.waitForFunction(sel => [...document.querySelectorAll(sel)].some(n => n.dataset.kind === 'work'), team)
  await capture(page, 'delegated-work')
  const [session] = (await api(demo, 'conversations')).data.filter(s => s.routing?.partId === 'spkg')
  const historyPath = 'history/' + encodeURIComponent(session.id)
  await page.waitForFunction(async path => {
    const { steps } = await (await fetch('/api/' + path)).json()
    const final = steps.filter(s => s.kind === 'text' && s.sessionID === s.rootSessionID).at(-1)
    return final && new Set(steps.filter(s => s.parentSessionID && s.kind === 'tool.end').map(s => s.agent)).size === 4 &&
      steps.some(s => s.sessionID === s.rootSessionID && s.timelineKind === 'execution' && s.status === 'succeeded' && s.created >= final.created)
  }, historyPath, { polling: 300, timeout: 60000 })
  const history = (await api(demo, historyPath)).steps
  const questionStep = history.find(s => s.timelineKind === 'prompt' && s.partId === 'spkg')
  const delegated = history.filter(s => s.timelineKind === 'delegation' && s.childAgent)
  assert.equal(new Set(delegated.map(s => s.childAgent)).size, 4)
  assert.ok(!JSON.stringify(history).includes('준비 중'))
  await page.waitForFunction(() => !document.querySelector('.part-legend [data-kind="ambient"]'))
  await capture(page, 'answer')
  const index = history.findIndex(s => s.created >= questionStep.created + 2000)
  assert.ok(index > 0)
  const replayUrl = demo.url + '/p/default/replay/' + encodeURIComponent(session.id)
  await page.goto(replayUrl)
  const slider = page.getByRole('slider', { name: '재생 단계' })
  async function seek(step) {
    await slider.evaluate((input, value) => {
      input.value = String(value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }, step)
    await page.waitForSelector('[data-replay-step="' + step + '"]')
  }
  await seek(index + 1)
  await page.waitForFunction(sel => document.querySelectorAll(sel + '[data-kind="ambient"]').length >= 3, team)
  const replayed = await view()
  for (const [actor, place, kind] of replayed)
    if (kind === 'ambient') assert.equal(place, prepared.find(row => row[0] === actor)?.[1])
  await seek(0)
  await page.waitForFunction(sel => !document.querySelector(sel), team)
  await seek(index + 1)
  await page.waitForFunction(sel => document.querySelectorAll(sel + '[data-kind="ambient"]').length >= 3, team)
  assert.deepEqual(await view(), replayed)
  await page.getByText('파트 범례', { exact: true }).click()
  await capture(page, 'replay')

  await button(page, '관리자 설정').click()
  await login(page, demo)
  await page.getByRole('link', { name: '화면 · 제목' }).click()
  const setting = page.getByRole('switch', { name: /질문 중 팀 활동 표시/ })
  assert.equal(await setting.isChecked(), true)
  await setting.uncheck()
  await button(page, '변경 저장').click()
  await page.getByText('저장했습니다.', { exact: true }).waitFor()
  await capture(page, 'display')
  await page.goto(replayUrl)
  const workIndex = history.findIndex(s => s.kind === 'tool.start' && s.parentSessionID)
  assert.ok(workIndex > index)
  await seek(workIndex + 1)
  await page.waitForFunction(sel => !!document.querySelector(sel + '[data-kind="work"]'), team)
  assert.equal(await page.locator('[data-kind="ambient"]').count(), 0)

  await button(page, '실시간으로 돌아가기').click()
  await button(page, '새 대화').click()
  await question.fill('HBM 공정의 최근 수율을 조회해줘')
  await question.press('Enter')
  await login(page, demo)
  await page.waitForFunction(sel => !!document.querySelector(sel + '[data-kind="work"]'), team)
  assert.equal(await page.locator('[data-kind="ambient"]').count(), 0)
})

test('wizard preview, undo, and new part save require confirmation before writing native files', { timeout: 180000 }, async t => {
  const demo = await startDemo('team-creation-test', { partTeams: true })
  const initial = await api(demo, 'office')
  t.after(() => demo.close())
  const page = await openPage(t, demo, 'reduce')
  await button(page, '관리자 설정').click()
  await login(page, demo)
  await page.getByRole('link', { name: '공간 꾸미기', exact: true }).click()
  await button(page, '레이아웃 만들기').click()
  const wizard = page.getByRole('dialog', { name: '레이아웃 만들기' })
  await wizard.getByLabel('사무 공간 수').fill('3')
  assert.ok(await wizard.getByLabel('기본 팀 구성 (5명)').isChecked())
  await button(wizard, '미리보기').click()
  await wizard.getByText('배치 미리보기', { exact: true }).waitFor()
  await capture(page, 'wizard')
  await button(wizard, '배치 적용').click()
  await button(page, '실행 취소').click()
  assert.ok(await button(page, '배치 저장').isDisabled())
  await button(page, '다시 실행').click()
  const ids = async () => (await api(demo, 'native/agents')).ids
  page.once('dialog', d => d.dismiss())
  await button(page, '배치 저장').click()
  assert.equal((await ids()).length, 11)
  page.once('dialog', d => d.accept())
  await button(page, '배치 저장').click()
  await page.getByText('배치를 저장했습니다.', { exact: true }).waitFor()
  assert.equal((await ids()).length, 16)
  await page.getByLabel('추가할 공간 종류').selectOption('work')
  assert.ok(await page.getByLabel('기본 팀 구성 (5명)').isChecked())
  await button(page, '새 파트 추가').click()
  const seatMode = page.getByLabel('파트 좌석 배치')
  assert.equal(await seatMode.textContent(), '자동 배치')
  const roomName = await page.getByLabel('편집 구역').locator('option:checked').innerText()
  await button(page, roomName + ' 동쪽 벽').press('ArrowRight')
  assert.equal(await seatMode.textContent(), '자동 배치')
  await button(page, '실행 취소').click()
  assert.equal(await seatMode.textContent(), '자동 배치')
  page.once('dialog', d => d.accept())
  await button(page, '배치 저장').click()
  await page.getByText('배치를 저장했습니다.', { exact: true }).waitFor()
  assert.equal((await ids()).length, 21)
  const office = await api(demo, 'office')
  assert.deepEqual(office.parts.map(p => p.memberIds.length), [5, 5, 5, 5])
  for (const part of initial.parts) {
    const saved = office.parts.find(p => p.id === part.id)
    assert.deepEqual([...saved.memberIds].sort(), [...part.memberIds].sort())
    assert.equal(saved.leadAgent, part.leadAgent)
  }
})
