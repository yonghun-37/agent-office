import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startDemo } from '../../../scripts/viewer-demo.mjs'
import { runDecorFlow } from './decor-flow.mjs'
import { chromium } from 'playwright'
const pages = {
  connections: '연결 · 모델',
  mcp: 'MCP 서버',
  agents: '에이전트',
  permissions: '권한',
  activities: '활동 · 장소',
  space: '공간 꾸미기',
  avatars: '외형',
  display: '화면 · 제목',
  privacy: '공개 범위',
}
async function visit(page, id) {
  await page.getByRole('link', { name: pages[id], exact: true }).click()
  await page.getByRole('heading', { name: pages[id], exact: true, level: 1 }).waitFor()
}
async function login(page, password) {
  await page.getByRole('button', { name: '관리자 로그인' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('관리자 비밀번호').fill(password)
  await dialog.getByRole('button', { name: '로그인', exact: true }).click()
  await page.getByRole('button', { name: '로그아웃' }).waitFor()
}
test('R3 settings on real opencode, stub provider and demo MCP', { timeout: 330000 }, async (t) => {
  const demo = await startDemo('settings-browser-test', { settings: true })
  let browser
  t.after(async () => {
    try {
      await browser?.close()
    } finally {
      await demo.close()
    }
  })
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage(),
    viewer = await context.newPage(),
    errs = []
  page.on('pageerror', (e) => {
    errs.push(e.message)
    t.diagnostic(e.message)
  })
  context.setDefaultTimeout(15000)
  await viewer.setViewportSize({ width: 1024, height: 640 })
  const office = async () => await (await fetch(demo.url + '/api/office')).json()
  const save = async () => {
    await page.getByRole('button', { name: '변경 저장' }).click()
    await page.getByText('저장했습니다.', { exact: true }).waitFor()
  }
  await page.goto(demo.url + '/settings/display')
  await viewer.goto(demo.url)
  await page
    .getByText('읽기 전용', { exact: true })
    .waitFor()
    .catch(async (e) => {
      throw new Error((await page.locator('body').innerText()).slice(0, 500), { cause: e })
    })
  assert.equal(await page.getByLabel('제품명').isDisabled(), true)
  await login(page, demo.adminPassword)
  await t.test(
    'create provider, default model, MCP and worker via forms; reload native configuration',
    async () => {
      const { runRuntimeFlow } = await import('./runtime-flow.mjs')
      await runRuntimeFlow(page, demo)
      assert.match(await readFile(join(demo.project, 'opencode.jsonc'), 'utf8'), /hand-edited fixture/)
      assert.equal((await demo.reload()).status, 204)
      await page.waitForFunction(async () => {
        const s = await (await fetch('/api/settings/runtime')).json()
        return (
          s.registry &&
          s.models.some((m) => m.providerID === 'r3-stub' && m.id === 'fixture') &&
          !s.models.some((m) => m.providerID === 'r3-stub' && m.id === 'paused-model') &&
          s.agents.some((a) => a.id === 'r3-worker' && a.model?.providerID === 'r3-stub') &&
          s.tools.some((t) => t.server === 'r3_catalog')
        )
      })
    },
  )
  await t.test(
    'display and avatar edits persist and a second viewer receives the new product name',
    async () => {
      await visit(page, 'display')
      const cutaway = page.getByLabel('설비 내부 보기')
      assert.equal(await cutaway.inputValue(), 'working')
      await cutaway.selectOption('off')
      await page.getByLabel('제품명').fill('공정 조사실')
      await save()
      await viewer.locator('.brand strong').filter({ hasText: '공정 조사실' }).waitFor()
      await visit(page, 'avatars')
      await page.getByLabel('머리', { exact: true }).selectOption('mohawk')
      await page.getByLabel('수염', { exact: true }).selectOption('goatee')
      await page.getByRole('button', { name: '착용 미리보기' }).click()
      await save()
      await visit(page, 'display')
      assert.equal(await cutaway.inputValue(), 'off')
      assert.equal((await office()).display.housingCutaway, 'off')
      await visit(page, 'avatars')
      assert.equal(await page.getByLabel('머리', { exact: true }).inputValue(), 'mohawk')
      assert.equal((await office()).avatars['cast/leader'].parts.facialHair, 'goatee')
    },
  )
  await t.test(
    'drag/rotate/delete/undo a machine, resize meeting room, reload and inspect second viewer',
    async () => {
      try {
        await runDecorFlow(page, viewer)
      } finally {
        await viewer.close()
      }
    },
  )
  await t.test(
    'a question delegates to the edited worker and the mapped equipment receives the worker',
    async () => {
      await visit(page, 'activities')
      await page.getByRole('textbox', { name: '규칙 1', exact: true }).fill('r3_catalog:*')
      await page.locator('.mapping-row select').first().selectOption('terminal')
      await page.getByLabel('편집할 활동').selectOption('terminal')
      await page.getByLabel('담당자', { exact: true }).selectOption('agent/r3-worker')
      await page.getByLabel('주 작업 장소').fill('instrument-terminal')
      await page.getByLabel('장소 1', { exact: true }).fill('instrument-terminal')
      await page.getByLabel('도구', { exact: true }).fill('r3_catalog:catalog_search')
      await save()
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.getByRole('link', { name: '현장으로 돌아가기' }).click()
      await page
        .getByText('사무실 5명', { exact: true })
        .waitFor()
        .catch(() => {})
      await page.getByLabel('후속 질문').fill('R3-DELEGATE 수율 자료를 조사해 주세요.')
      await page.getByLabel('후속 질문').press('Enter')
      await page.waitForFunction(
        async () => {
          const { scene } = await (await fetch('/api/snapshot')).json()
          return (
            scene.timeline.some((s) => s.kind === 'delegation') &&
            scene.assignments.some(
              (a) =>
                a.actor === 'agent/r3-worker' &&
                a.place === 'instrument-terminal' &&
                a.spot &&
                a.status === 'succeeded',
            )
          )
        },
        null,
        { timeout: 45000 },
      )
      const row = page.locator('.row').filter({ hasText: 'r3_catalog.catalog_search' }).last()
      await row.click()
      await page.getByRole('button', { name: '위치 보기', exact: true }).click()
      await page.waitForFunction(
        () =>
          document.querySelector('.callout small')?.textContent.includes('조회 장비') &&
          document.querySelector('.callout small')?.textContent.trim().endsWith('작업'),
        null,
        { timeout: 100000 },
      )
    },
  )
  if (!new URL(page.url()).pathname.startsWith('/settings'))
    await page.getByRole('button', { name: '관리자 설정' }).click()
  const shots = process.env.AGENT_OFFICE_SETTINGS_SCREENSHOTS
  if (shots)
    await t.test('all nine settings screens in both color schemes', async () => {
      await mkdir(shots, { recursive: true })
      for (const theme of ['light', 'dark']) {
        if ((await page.locator('html').getAttribute('data-theme')) !== theme)
          await page.getByRole('button', { name: theme === 'dark' ? '어두운 화면' : '밝은 화면' }).click()
        for (const slug of Object.keys(pages)) {
          await visit(page, slug)
          if (slug === 'agents') await page.locator('.r-row').filter({ hasText: 'r3-worker' }).first().click()
          if (slug === 'avatars') await page.getByLabel('머리', { exact: true }).waitFor()
          if (slug === 'space') await page.getByRole('group', { name: '배치 지도' }).waitFor()
          await page.evaluate(() => document.fonts.ready)
          await page.waitForTimeout(slug === 'avatars' || slug === 'space' ? 750 : 100)
          await page.screenshot({ path: join(shots, slug + '-' + theme + '.png') })
        }
      }
    })
  await t.test('stale office edit preserves the draft and privacy hides history', async () => {
    await visit(page, 'display')
    await page.getByLabel('제품명').fill('충돌 초안')
    const response = await fetch(demo.url + '/api/office')
    const edited = await response.json()
    edited.display.titles.teamName = '다른 편집자'
    const write = await fetch(demo.url + '/api/office', {
      method: 'PUT',
      headers: {
        authorization: 'Bearer ' + demo.adminPassword,
        'if-match': response.headers.get('etag'),
        'content-type': 'application/json',
      },
      body: JSON.stringify(edited),
    })
    assert.equal(write.status, 200)
    await page.getByRole('button', { name: '변경 저장' }).click()
    await page.getByRole('button', { name: '초안 버리고 원본 다시 불러오기' }).waitFor()
    assert.equal(await page.getByLabel('제품명').inputValue(), '충돌 초안')
    await visit(page, 'privacy')
    await page.getByRole('switch').uncheck()
    await save()
    assert.equal((await fetch(demo.url + '/api/conversations')).status, 403)
  })
  for (const local of [true, false]) {
    await t.test(
      local ? 'unset password makes settings read-only' : 'URL-only settings remain read-only after login',
      async () => {
        const bridge = await demo.readOnlyBridge(local)
        const ro = await context.newPage()
        try {
          await ro.goto(bridge.url + '/settings/display')
          if (!local) await login(ro, demo.adminPassword)
          await ro
            .locator('.read-only')
            .filter({ hasText: local ? 'AGENT_OFFICE_ADMIN_PASSWORD' : '외부 URL' })
            .waitFor()
          assert.ok(await ro.getByLabel('제품명').isDisabled())
        } finally {
          await ro.close()
          const closing = bridge.close()
          bridge.server.closeAllConnections()
          await closing
        }
      },
    )
  }
  assert.deepEqual(errs, [])
})
