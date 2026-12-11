import assert from 'node:assert/strict'
import test from 'node:test'
import { launchBrowser, testDpr } from './browser.mjs'
import { startDemo } from './demo.mjs'

const named = (page, role, name) => page.getByRole(role, { name, exact: true })

test('desktop admin edits a part and the team leader hands off to a real OpenCode child session', { timeout: 120000 }, async t => {
  const question = '오늘 HBM 적층 공정의 불량 현황을 알려줘'
  let releasePartLead
  const partLeadGate = new Promise(resolve => { releasePartLead = resolve })
  const demo = await startDemo('r51-team-leader', {
    partTeams: true,
    ephemeral: false,
    testPorts: { upstream: 9434, model: 9435, mcp: 9436, bridge: 9437 },
    finalText: 'S.PKG 파트의 조사 결과를 정리했습니다.',
    async selectTool(prompt, tools) {
      if (tools.includes('subagent') && prompt.includes(question) && prompt.includes('You are a subagent spawned by another session.'))
        await partLeadGate
    },
  })
  t.after(() => { releasePartLead(); return demo.close() })
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: testDpr, reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    for (const kind of ['viewer', 'admin']) localStorage.setItem('agent-office:tour:' + kind, 'done')
  })
  await page.goto(demo.url)
  const api = async path => {
    const response = await page.request.get(demo.url + '/api/' + path)
    assert.ok(response.ok(), path + ': ' + response.status())
    return response.json()
  }
  const link = title => named(page, 'link', title)
  const button = title => named(page, 'button', title)
  const save = async () => {
    const saved = page.waitForResponse(response => response.request().method() === 'PUT' &&
      new URL(response.url()).pathname.endsWith('/office'))
    await button('변경 저장').click()
    assert.ok((await saved).ok())
    await page.getByText('저장했습니다.', { exact: true }).waitFor()
  }

  await button('관리자 설정').click()
  await page.getByLabel('관리자 비밀번호').fill(demo.adminPassword)
  await button('로그인').click()
  await link('조직 · 파트').click()
  await page.getByLabel('편집할 파트').selectOption('spkg')
  const description = 'HBM 적층 불량과 검사 수율을 담당합니다.'
  await page.getByLabel('파트 설명').fill(description)
  await save()
  assert.equal((await api('office')).parts.find(part => part.id === 'spkg').description, description)

  await link('라우팅').click()
  const mode = title => page.getByRole('radio', { name: title, exact: true })
  assert.equal(await mode('팀 리더 배분').isChecked(), true)
  assert.equal(await page.getByLabel('파트 설명').count(), 0)
  await mode('규칙 우선 후 팀 리더').check()
  await save()
  assert.equal((await api('office')).routing.mode, 'rules-first')
  await mode('팀 리더 배분').check()
  await save()
  const office = await api('office')
  assert.equal(office.routing.mode, 'leader')
  assert.equal(office.routing.leaderAgent, 'agent/team-lead')
  assert.ok(Object.values(office.world.items).some(item => item.deskOwner === office.routing.leaderAgent))

  await link('현장으로 돌아가기').click()
  await button('사람 또는 장소 선택').click()
  const places = page.getByRole('dialog')
  await places.getByLabel('사람 또는 장소').selectOption(office.routing.leaderAgent)
  await named(places, 'button', '위치 보기').click()
  const activity = page.getByRole('complementary', { name: '에이전트 활동' })
  await named(activity, 'heading', '팀 리더').waitFor()

  const composer = page.getByLabel('후속 질문')
  await composer.fill(question)
  await composer.press('Enter')
  await activity.getByText('S.PKG 파트에 배분 중', { exact: true }).waitFor({ timeout: 45000 })
  const [{ id }] = (await api('conversations')).data
  const parent = await demo.client.session(id)
  assert.equal(parent.agent, 'team-lead')
  const children = await demo.client.sessions({ parentID: id })
  assert.deepEqual(children.data.map(child => [child.parentID, child.agent]), [[id, 'spkg-lead']])
  await page.waitForFunction(async root => {
    const response = await fetch('/api/conversations/' + encodeURIComponent(root))
    if (!response.ok) return false
    const { routing } = await response.json()
    return routing?.source === 'leader' && routing.partId === 'spkg'
  }, id)
  const recorded = await demo.client.session(id)
  assert.deepEqual(recorded.metadata['agent-office-routing'].map(({ source, partId }) => [source, partId]), [['leader', 'spkg']])
  releasePartLead()
  await page.waitForFunction(async root => {
    const response = await fetch('/api/conversations/' + encodeURIComponent(root))
    if (!response.ok) return false
    return (await response.json()).messages.some(message => message.type === 'assistant' &&
      message.agent === 'team-lead' && message.text === 'S.PKG 파트의 조사 결과를 정리했습니다.')
  }, id, { polling: 250, timeout: 45000 })
  await t.waitFor(async () => {
    const workers = await demo.client.sessions({ parentID: children.data[0].id })
    assert.deepEqual(workers.data.map(child => child.agent).sort(), ['spkg-data', 'spkg-equipment', 'spkg-process', 'spkg-quality'])
  }, { timeout: 15000 })
  await page.waitForFunction(() => document.querySelector('[aria-label="질문 담당 파트"]')?.value === 'spkg')

  await page.setViewportSize({ width: 1920, height: 1080 })
  await named(activity, 'heading', '팀 리더').waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1920)
})
